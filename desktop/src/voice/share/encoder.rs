use super::Capture;
use std::{
    ffi::c_void,
    ptr::{NonNull, null, null_mut},
};
use windows::core::Interface;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Backend {
    Nvenc,
    MediaFoundation,
}

fn candidates(vendor: u32) -> &'static [Backend] {
    use Backend::*;
    match vendor {
        0x10de => &[Nvenc, MediaFoundation],
        _ => &[MediaFoundation],
    }
}

pub(super) struct Encoder(NonNull<c_void>, Backend);

unsafe extern "C" {
    fn spaceless_vendor(device: *mut c_void) -> u32;
    fn spaceless_mf_open(
        device: *mut c_void,
        texture: *mut c_void,
        width: u32,
        height: u32,
        fps: u32,
        bitrate: u32,
        result: *mut *mut c_void,
    ) -> i32;
    fn spaceless_mf_rate(handle: *mut c_void, fps: u32, bitrate: u32) -> i32;
    fn spaceless_mf_encode(
        handle: *mut c_void,
        timestamp: u64,
        keyframe: bool,
        data: *mut *const u8,
        length: *mut u32,
        is_keyframe: *mut bool,
    ) -> i32;
    fn spaceless_mf_close(handle: *mut c_void);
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

impl Encoder {
    pub(super) fn new(capture: &Capture, fps: u32, bitrate: u32) -> Option<Self> {
        let device = capture.device().as_raw();
        let vendor = unsafe { spaceless_vendor(device) };
        #[cfg(test)]
        let vendor = if std::env::var_os("QA_FORCE_MF").is_some() {
            0
        } else {
            vendor
        };
        let (width, height) = capture.size();
        candidates(vendor).iter().find_map(|&backend| {
            let open = match backend {
                Backend::Nvenc => spaceless_nvenc_open,
                Backend::MediaFoundation => spaceless_mf_open,
            };
            let mut result = null_mut();
            let code = unsafe {
                open(
                    device,
                    capture.texture().as_raw(),
                    width,
                    height,
                    fps,
                    bitrate,
                    &mut result,
                )
            };
            if code != 0 {
                return None;
            }
            NonNull::new(result).map(|handle| Self(handle, backend))
        })
    }

    pub(super) fn set_rate(&mut self, bitrate: u32, fps: u32) -> Result<(), i32> {
        let rate = match self.1 {
            Backend::Nvenc => spaceless_nvenc_rate,
            Backend::MediaFoundation => spaceless_mf_rate,
        };
        match unsafe { rate(self.0.as_ptr(), fps, bitrate) } {
            0 => Ok(()),
            code => Err(code),
        }
    }

    pub(super) fn encode(
        &mut self,
        timestamp: i64,
        keyframe: bool,
    ) -> Result<(Vec<u8>, bool), i32> {
        #[cfg(test)]
        if timestamp >= 12_000_000 && std::env::var_os("QA_FAIL_ENCODER").is_some() {
            return Err(-1);
        }
        let encode = match self.1 {
            Backend::Nvenc => spaceless_nvenc_encode,
            Backend::MediaFoundation => spaceless_mf_encode,
        };
        let (mut data, mut length, mut key) = (null(), 0, false);
        let code = unsafe {
            encode(
                self.0.as_ptr(),
                timestamp as u64,
                keyframe,
                &mut data,
                &mut length,
                &mut key,
            )
        };
        if code != 0 {
            return Err(code);
        }
        let bytes = if length > 0 && !data.is_null() {
            unsafe { std::slice::from_raw_parts(data, length as usize) }.to_vec()
        } else {
            Vec::new()
        };
        if self.1 == Backend::Nvenc {
            unsafe { spaceless_nvenc_release(self.0.as_ptr()) };
        }
        if bytes.is_empty() {
            return Err(-1);
        }
        Ok((bytes, key))
    }
}

impl Drop for Encoder {
    fn drop(&mut self) {
        unsafe {
            match self.1 {
                Backend::Nvenc => spaceless_nvenc_close(self.0.as_ptr()),
                Backend::MediaFoundation => spaceless_mf_close(self.0.as_ptr()),
            }
        }
    }
}

#[test]
fn adapter_order() {
    use Backend::*;
    assert_eq!(candidates(0x10de), &[Nvenc, MediaFoundation]);
    for vendor in [0x1002, 0x8086, 0] {
        assert_eq!(candidates(vendor), &[MediaFoundation]);
    }
}
