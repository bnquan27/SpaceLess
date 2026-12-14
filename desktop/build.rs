fn main() {
    println!("cargo:rerun-if-changed=native/screen_nvenc.cpp");
    println!("cargo:rerun-if-changed=native/nvEncodeAPI.h");
    cc::Build::new()
        .cpp(true)
        .file("native/screen_nvenc.cpp")
        .compile("spaceless_nvenc");
    println!("cargo:rerun-if-changed=icon.ico");
    winresource::WindowsResource::new()
        .set_icon("icon.ico")
        .compile()
        .expect("icon");
}
