use super::shared_buffer::FrameBuffer;
use std::mem::ManuallyDrop;
use windows::{
    core::{Interface, Result},
    Win32::{
        Foundation::RECT,
        Graphics::{Direct3D11::*, Dxgi::Common::*},
    },
};

pub(super) struct Nv12Capture {
    input_size: (u32, u32),
    output_size: (u32, u32),
    video_device: ID3D11VideoDevice,
    video_context: ID3D11VideoContext,
    enumerator: ID3D11VideoProcessorEnumerator,
    processor: ID3D11VideoProcessor,
    output: ID3D11Texture2D,
    output_view: ID3D11VideoProcessorOutputView,
    staging: ID3D11Texture2D,
}

impl Nv12Capture {
    pub(super) fn new(
        device: &ID3D11Device,
        context: &ID3D11DeviceContext,
        input: (u32, u32),
        limit: (u32, u32),
        fps: u32,
    ) -> Result<Self> {
        let (width, height) = input;
        let mut out_width = width.min(limit.0);
        let mut out_height = (height as u64 * out_width as u64 / width as u64) as u32;
        if out_height > limit.1 {
            out_height = limit.1;
            out_width = (width as u64 * out_height as u64 / height as u64) as u32;
        }
        let out_width = (out_width & !1).max(2);
        let out_height = (out_height & !1).max(2);
        let video_device: ID3D11VideoDevice = device.cast()?;
        let video_context: ID3D11VideoContext = context.cast()?;
        let frame_rate = DXGI_RATIONAL {
            Numerator: fps,
            Denominator: 1,
        };
        let enumerator = unsafe {
            video_device.CreateVideoProcessorEnumerator(&D3D11_VIDEO_PROCESSOR_CONTENT_DESC {
                InputFrameFormat: D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
                InputFrameRate: frame_rate,
                InputWidth: width,
                InputHeight: height,
                OutputFrameRate: frame_rate,
                OutputWidth: out_width,
                OutputHeight: out_height,
                Usage: D3D11_VIDEO_USAGE_PLAYBACK_NORMAL,
            })?
        };
        let processor = unsafe { video_device.CreateVideoProcessor(&enumerator, 0)? };
        let mut desc = D3D11_TEXTURE2D_DESC {
            Width: out_width,
            Height: out_height,
            MipLevels: 1,
            ArraySize: 1,
            Format: DXGI_FORMAT_NV12,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            Usage: D3D11_USAGE_DEFAULT,
            BindFlags: D3D11_BIND_RENDER_TARGET.0 as u32,
            ..Default::default()
        };
        let mut output = None;
        unsafe { device.CreateTexture2D(&desc, None, Some(&mut output))? };
        let output = output.ok_or_else(windows::core::Error::empty)?;
        let mut output_view = None;
        let view_desc = D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC {
            ViewDimension: D3D11_VPOV_DIMENSION_TEXTURE2D,
            ..Default::default()
        };
        unsafe {
            video_device.CreateVideoProcessorOutputView(
                &output,
                &enumerator,
                &view_desc,
                Some(&mut output_view),
            )?;
        }
        let output_view = output_view.ok_or_else(windows::core::Error::empty)?;
        desc.Usage = D3D11_USAGE_STAGING;
        desc.BindFlags = 0;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
        let mut staging = None;
        unsafe { device.CreateTexture2D(&desc, None, Some(&mut staging))? };
        let staging = staging.ok_or_else(windows::core::Error::empty)?;
        let source = RECT {
            left: 0,
            top: 0,
            right: width as i32,
            bottom: height as i32,
        };
        let target = RECT {
            left: 0,
            top: 0,
            right: out_width as i32,
            bottom: out_height as i32,
        };
        unsafe {
            video_context.VideoProcessorSetStreamFrameFormat(
                &processor,
                0,
                D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
            );
            video_context.VideoProcessorSetStreamAutoProcessingMode(&processor, 0, false);
            video_context.VideoProcessorSetStreamSourceRect(&processor, 0, true, Some(&source));
            video_context.VideoProcessorSetStreamDestRect(&processor, 0, true, Some(&target));
            video_context.VideoProcessorSetOutputTargetRect(&processor, true, Some(&target));
            let colors: ID3D11VideoContext1 = video_context.cast()?;
            colors.VideoProcessorSetStreamColorSpace1(
                &processor,
                0,
                DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709,
            );
            colors.VideoProcessorSetOutputColorSpace1(
                &processor,
                DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709,
            );
        }
        Ok(Self {
            input_size: input,
            output_size: (out_width, out_height),
            video_device,
            video_context,
            enumerator,
            processor,
            output,
            output_view,
            staging,
        })
    }

    pub(super) fn input_size(&self) -> (u32, u32) {
        self.input_size
    }

    pub(super) fn packet(
        &self,
        context: &ID3D11DeviceContext,
        texture: &ID3D11Texture2D,
        timestamp_us: i64,
        buffer: Option<&mut FrameBuffer>,
    ) -> Result<Vec<u8>> {
        self.convert(texture)?;
        let (width, height) = self.output_size;
        let length = 16 + (height + height / 2) as usize * width as usize;
        let mut copied = Ok(());
        let mut fill = |packet: &mut [u8]| {
            packet[..4].copy_from_slice(&width.to_le_bytes());
            packet[4..8].copy_from_slice(&height.to_le_bytes());
            packet[8..16].copy_from_slice(&timestamp_us.to_le_bytes());
            let pixels = &mut packet[16..];
            copied = self.read_rows(context, |row, line| {
                pixels[row * width as usize..][..line.len()].copy_from_slice(line);
            });
        };
        let packet = match buffer {
            Some(buffer) => buffer.write_packet(length, fill)?,
            None => {
                let mut packet = vec![0; length];
                fill(&mut packet);
                packet
            }
        };
        copied?;
        Ok(packet)
    }

    #[cfg(feature = "native-screen-share")]
    pub(super) fn output_size(&self) -> (u32, u32) {
        self.output_size
    }

    /// Copies the last converted picture into separate luma and interleaved chroma planes.
    #[cfg(feature = "native-screen-share")]
    pub(super) fn read_planes(
        &self,
        context: &ID3D11DeviceContext,
        (luma, luma_stride): (&mut [u8], usize),
        (chroma, chroma_stride): (&mut [u8], usize),
    ) -> Result<()> {
        let height = self.output_size.1 as usize;
        self.read_rows(context, |row, line| {
            let (plane, stride, row) = if row < height {
                (&mut *luma, luma_stride, row)
            } else {
                (&mut *chroma, chroma_stride, row - height)
            };
            plane[row * stride..][..line.len()].copy_from_slice(line);
        })
    }

    /// Reads the output back to the CPU and visits every NV12 row: luma first, then chroma.
    fn read_rows(
        &self,
        context: &ID3D11DeviceContext,
        mut visit: impl FnMut(usize, &[u8]),
    ) -> Result<()> {
        let (width, height) = self.output_size;
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        unsafe {
            context.CopyResource(&self.staging, &self.output);
            context.Map(&self.staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
        }
        if mapped.pData.is_null() || mapped.RowPitch < width {
            unsafe { context.Unmap(&self.staging, 0) };
            return Err(windows::core::Error::empty());
        }
        for row in 0..(height + height / 2) as usize {
            let line = unsafe {
                std::slice::from_raw_parts(
                    mapped
                        .pData
                        .cast::<u8>()
                        .add(row * mapped.RowPitch as usize),
                    width as usize,
                )
            };
            visit(row, line);
        }
        unsafe { context.Unmap(&self.staging, 0) };
        Ok(())
    }

    pub(super) fn convert(&self, texture: &ID3D11Texture2D) -> Result<()> {
        let mut view = None;
        let view_desc = D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC {
            ViewDimension: D3D11_VPIV_DIMENSION_TEXTURE2D,
            ..Default::default()
        };
        unsafe {
            self.video_device.CreateVideoProcessorInputView(
                texture,
                &self.enumerator,
                &view_desc,
                Some(&mut view),
            )?;
        }
        let mut stream = D3D11_VIDEO_PROCESSOR_STREAM {
            Enable: true.into(),
            pInputSurface: ManuallyDrop::new(view),
            ..Default::default()
        };
        let blit = unsafe {
            self.video_context.VideoProcessorBlt(
                &self.processor,
                &self.output_view,
                0,
                std::slice::from_ref(&stream),
            )
        };
        unsafe { ManuallyDrop::drop(&mut stream.pInputSurface) };
        blit
    }
}
