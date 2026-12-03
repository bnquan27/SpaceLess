# Changelog — SpaceLessApp

## Chưa phát hành — Tích hợp workspace (2026-11-27)

### Thay đổi

- Form desktop tạo tài khoản qua API hiện có và yêu cầu xác nhận mật khẩu. Màn hình đăng nhập không còn lối tắt vào workspace mẫu.
- Workspace hiển thị độ trễ WebSocket đo thực tế và phiên bản bản cài; bỏ các nhãn kết nối kỹ thuật. Bản Windows dùng thanh tiêu đề riêng.
- Thay workspace dữ liệu mẫu sau đăng nhập bằng workspace kết nối API Rust native. Giữ màn hình Orbit và các luồng đăng nhập mật khẩu/Google. `/preview` vẫn dùng dữ liệu mẫu; `/design` vẫn là trang so sánh thiết kế.
- Dùng lại phiên Tauri cho REST và WebSocket, không yêu cầu đăng nhập lần hai. JWT và khóa staging không được chuyển sang React hoặc lưu trong `localStorage`.
- Kết nối lịch sử tin nhắn, gửi/xóa, trả lời/chuyển tiếp văn bản, reaction và mốc đọc. Khi WebSocket kết nối lại, workspace tải bù lịch sử và loại tin trùng. DM giữ lịch sử ở chế độ chỉ đọc khi không còn là bạn bè.
- Giữ `0007_google_identity.sql`; thêm `0008_message_context.sql` cho ngữ cảnh trả lời/chuyển tiếp. Cả hai migration đã chạy thành công trên PostgreSQL thử; chưa áp dụng lên staging.

### Kiểm chứng

- Web build và Tauri release build thành công; 11 test Rust phía desktop đạt.
- Bản Tauri trên WebView2 đã đăng nhập mật khẩu, tham gia kênh, gửi tin, nhận phản hồi qua WebSocket và đăng xuất về Orbit.
- Bộ hồi quy API native đạt **26/26 ca** (376 yêu cầu), bao gồm trả lời/chuyển tiếp, tải bù không trùng, reaction, mốc đọc và DM chuyển sang chỉ đọc.
- `/preview` đạt ở 1280 px và 390 px; Orbit ở 390 px và `/design` cũng đạt.

### Giới hạn và trạng thái

- Chưa kiểm chứng với Google thật, truyền media qua LiveKit Cloud hoặc tải tệp qua WebView2. API và gateway tệp đã qua kiểm thử với dịch vụ giả lập; chưa hỗ trợ chuyển tiếp tệp.
- Nhánh tích hợp: `codex/integrate-live-workspace`. Chưa merge vào `main` hay triển khai staging.
- Xem [ghi chú tích hợp và đường dẫn bằng chứng](docs/workspace-integration.md).