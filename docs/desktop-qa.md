# Kiểm thử desktop Windows

Chạy từ gốc repo trong PowerShell.

    cd desktop
    cargo test --locked --features qa --bin spaceless -- --test-threads=1
    cargo build --locked --features qa --bin spaceless
    cd ..
    npm run build
    node desktop/verify-web.mjs

Đặt SPACELESS_TEST_TOOLS trỏ tới thư mục node_modules chứa Playwright. Nếu cần, đặt SPACELESS_CHROMIUM trỏ tới Chromium. Bài thử dùng API cục bộ để kiểm tra mã mời, clipboard, liên kết sai và callback khôi phục mật khẩu ở hai kích thước cửa sổ.

Xem [ma trận nghiệm thu](gpui-parity.md) và [cách kiểm thử video qua LiveKit](gpui-silksong.md).
