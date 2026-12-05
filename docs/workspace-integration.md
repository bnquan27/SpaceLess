# Workspace dùng phiên Tauri

Tích hợp có chọn lọc từ `origin/codex/backend-current-ui` (`cd6dcb1`) trên nền `main` (`3b3516d`), không merge toàn nhánh.

- `/` vẫn mở Orbit. Cả đăng nhập mật khẩu và Google đi qua luồng xác thực của Tauri; khi thành công, workspace tải `/bootstrap`. `/preview` dùng dữ liệu mẫu; `/design` giữ trình so sánh giao diện.
- Tauri giữ JWT, refresh phiên và gắn xác thực lên REST/WebSocket của cùng API. WebView nhận dữ liệu workspace qua IPC, không nhận JWT hay khóa staging. LiveKit dùng grant riêng do API cấp. Với gateway tệp khác origin, đặt `VITE_SPACELESS_FILE_URL` khi build Tauri; mặc định `http://127.0.0.1:8081` chỉ áp dụng cho API loopback dùng HTTP. CSP hiện cho phép kết nối LiveKit Cloud; triển khai media tự host cần thêm origin tương ứng.
- Native Rust là đích tích hợp. Migration `0007_google_identity.sql` không đổi; `0008_message_context.sql` thêm hai trường ngữ cảnh cho trả lời/chuyển tiếp. Kiểm tra `_sqlx_migrations` trước khi dùng một DB có lịch sử: nếu bản `0007` đã áp dụng là migration ngữ cảnh của nhánh UI, không chạy bằng cách ghi đè hoặc sửa checksum. Chưa áp dụng lên staging.

## Kiểm chứng local

- `npm run build` và `npm run tauri -- build --no-bundle` thành công. Rust phía Tauri: 11 test đạt.
- PostgreSQL 17 riêng: `_sqlx_migrations` ghi nhận `7 | google identity | true` và `8 | message context | true`. Hồi quy API native: 26/26 ca, 376 request; có gửi/nhận, trả lời/chuyển tiếp, tải bù sau reconnect, reaction, mốc đọc, DM chỉ đọc, làm mới phiên và đăng xuất. Kết quả: `docs/qa/live-workspace-api-verified/result.json`.
- WebView2 bản release: đăng nhập mật khẩu, tham gia kênh, gửi tin và kiểm chứng tin đã lưu bằng tài khoản thứ hai, nhận phản hồi qua WebSocket rồi đăng xuất về Orbit. Ảnh và biên bản: `docs/qa/desktop-live-2026-11-27T05-47-13.248Z/`.
- `/preview` đạt hành trình kiểm tra ở 1280 px và 390 px: thông báo, phân quyền mẫu, chat kênh/DM, điều khiển thoại mẫu và hộp chọn nguồn chia sẻ. `/design` và Orbit ở 390 px cũng đạt. Artifacts nằm trong `docs/qa/` và không được đưa vào Git.

Chưa kiểm chứng đăng nhập với Google thật, truyền media bằng LiveKit Cloud, hoặc tải tệp qua WebView2 (API/gateway tệp đã qua fixture). Không hỗ trợ chuyển tiếp tệp. Đăng ký trên desktop gọi API thật sau khi xác nhận mật khẩu; đăng ký trên web và khôi phục trên Orbit vẫn chỉ là bản xem thử.