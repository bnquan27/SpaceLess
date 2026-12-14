use super::Capture;
use std::{
    ffi::c_void,
    ptr::{NonNull, null, null_mut},
};
use windows::core::Interface;

pub(super) struct Encoder(NonNull<c_void>);

unsafe extern "C" {
    fn spaceless_nvenc_open(
        device: *mut c_void,
        texture: *mut c_void,
        width: u32,
        height: u32,
        fps: u32,
        bitrate: u32,
        result: *mut *mut c_void,
    ) -> i32;
    fn spaceless_nvenc_rate(handle: *mut c_void, fps: u32, bitrate: u32) -> i32;
    fn spaceless_nvenc_encode(
        handle: *mut c_void,
        timestamp: u64,
        keyframe: bool,
        data: *mut *const u8,
        length: *mut u32,
        is_keyframe: *mut bool,
    ) -> i32;
    fn spaceless_nvenc_release(handle: *mut c_void);
    fn spaceless_nvenc_close(handle: *mut c_void);
}

fn nvenc_result(code: i32) -> Result<(), String> {
    match code {
        0 => Ok(()),
        1 | 2 | 3 | 4 => Err(
            "Không mở được NVENC trên GPU đang ghi màn hình. Hãy kiểm tra GPU NVIDIA và driver."
                .into(),
        ),
        _ => Err(format!("NVENC không thể mã hóa màn hình (mã {code}).")),
    }
}

impl Encoder {
    pub(super) fn new(capture: &Capture, fps: u32, bitrate: u32) -> Result<Self, String> {
        let texture = capture.texture();
        let (width, height) = capture.size();
        let mut result = null_mut();
        nvenc_result(unsafe {
            spaceless_nvenc_open(
                capture.device().as_raw(),
                texture.as_raw(),
                width,
                height,
                fps,
                bitrate,
                &mut result,
            )
        })?;
        NonNull::new(result)
            .map(Self)
            .ok_or_else(|| "NVENC không tạo được phiên mã hóa.".into())
    }

    pub(super) fn set_rate(&mut self, bitrate: u32, fps: u32) -> Result<(), String> {
        nvenc_result(unsafe { spaceless_nvenc_rate(self.0.as_ptr(), fps, bitrate) })
    }

    pub(super) fn encode(
        &mut self,
        timestamp: i64,
        keyframe: bool,
    ) -> Result<(Vec<u8>, bool), String> {
        let (mut data, mut length, mut key) = (null(), 0, false);
        nvenc_result(unsafe {
            spaceless_nvenc_encode(
                self.0.as_ptr(),
                timestamp as u64,
                keyframe,
                &mut data,
                &mut length,
                &mut key,
            )
        })?;
        let bytes = if length > 0 && !data.is_null() {
            unsafe { std::slice::from_raw_parts(data, length as usize) }.to_vec()
        } else {
            Vec::new()
        };
        unsafe { spaceless_nvenc_release(self.0.as_ptr()) };
        if bytes.is_empty() {
            return Err("NVENC không trả về khung H.264.".into());
        }
        Ok((bytes, key))
    }
}

impl Drop for Encoder {
    fn drop(&mut self) {
        unsafe { spaceless_nvenc_close(self.0.as_ptr()) };
    }
}
