# Kiến trúc SpaceLess

- **desktop/** chứa ứng dụng Windows Rust và GPUI. Cargo biên dịch giao diện và mã native cho chụp hình, âm thanh và mã hóa video.
- **server/cloudflare-api/** xử lý API, đồng bộ thời gian thực và cấp quyền kết nối LiveKit. Client kết nối LiveKit để truyền âm thanh và video.
- **web/** xử lý liên kết mời và khôi phục mật khẩu. Wrangler phục vụ dist/web với cấu hình trả về index.html cho các đường dẫn của ứng dụng.
- **packaging/** tạo bộ cài Windows bằng Inno Setup.

Xem [tài liệu desktop](gpui-release.md) và [kiểm thử chia sẻ màn hình](gpui-silksong.md).
