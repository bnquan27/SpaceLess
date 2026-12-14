fn main() {
    println!("cargo:rerun-if-changed=native/screen_nvenc.cpp");
    println!("cargo:rerun-if-changed=native/nvEncodeAPI.h");
    println!("cargo:rerun-if-changed=native/screen_mf.cpp");
    for lib in ["mf", "mfplat", "mfuuid", "strmiids", "winmm"] {
        println!("cargo:rustc-link-lib={lib}");
    }
    cc::Build::new()
        .cpp(true)
        .file("native/screen_nvenc.cpp")
        .file("native/screen_mf.cpp")
        .compile("spaceless_nvenc");
    println!("cargo:rerun-if-changed=icon.ico");
    winresource::WindowsResource::new()
        .set_icon("icon.ico")
        .compile()
        .expect("icon");
}
