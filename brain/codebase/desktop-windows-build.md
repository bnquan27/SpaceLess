# Chẩn đoán lỗi biên dịch desktop trên Windows

- Nếu Cargo không tìm thấy `cl.exe`, kiểm tra môi trường MSVC và Windows SDK. Trên máy có sẵn `.tools/mochi-msvc/run.py` cùng bộ công cụ đi kèm, có thể chạy từ `desktop/` bằng `python ../.tools/mochi-msvc/run.py cargo build --offline --locked --features qa --bin spaceless`. Thư mục `.tools/` là dữ liệu cục bộ.
- Nếu `webrtc-sys` báo C1083, kiểm tra tệp header trên đĩa và độ dài đường dẫn đầy đủ trong worktree. Khi header có thật nhưng đường dẫn quá dài, tạo junction ngắn tới đúng thư mục `win-x64-release` đã giải nén của bản đang build. Đặt `LK_CUSTOM_WEBRTC` trỏ vào junction cho lần build đó. Sau khi kiểm tra, gỡ riêng junction và khôi phục biến môi trường.
