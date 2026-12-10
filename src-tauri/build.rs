fn main() {
    #[cfg(feature = "native-screen-share")]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        println!("cargo:rerun-if-changed=native/screen_nvenc.cpp");
        println!("cargo:rerun-if-changed=native/nvEncodeAPI.h");
        println!("cargo:rerun-if-changed=native/screen_audio.cpp");
        println!("cargo:rustc-link-lib=mmdevapi");
        println!("cargo:rustc-link-lib=ole32");
        cc::Build::new()
            .cpp(true)
            .file("native/screen_nvenc.cpp")
            .file("native/screen_audio.cpp")
            .compile("spaceless_screen_nvenc");
    }
    tauri_build::build()
}
