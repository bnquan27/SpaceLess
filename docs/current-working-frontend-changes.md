# Thay đổi nhánh frontend so với main

- Mốc `main` dùng để đối chiếu: `d90cc22cea25c3cc127e89a26d299ca67c790e51`.
- Nhánh đích trước tích hợp: `7c53ac6543e075ad7366a0131a85d46a776a1917`; nền tích hợp Windows: `224c360`.
- Nhánh này không nhập lại `main`. Dùng `git diff --stat origin/main...HEAD` cho phần nhánh bổ sung từ tổ tiên chung; dùng `git diff --name-status origin/main HEAD` cho khác biệt giữa hai cây hiện tại.

## Phạm vi của nhánh

| Nhóm | Thay đổi |
| --- | --- |
| Đăng nhập và ứng dụng Windows | Giữ Orbit; kết nối đăng ký, đăng nhập và workspace với phiên Tauri. Bổ sung trạng thái API, độ trễ WebSocket đo được, tiêu đề cửa sổ riêng, menu chỉnh sửa và hành vi WebView2 trên Windows. |
| Workspace và trò chuyện | Kết nối kênh/phòng, danh sách bạn, DM và các hành động tin nhắn với Rust API; bổ sung lịch sử, trạng thái đọc, tải bù khi nối lại, chống trùng, reply/forward, reaction, chuông thông báo và DM chỉ đọc sau khi block. Cập nhật trình soạn DM, preview liên kết và điều hướng workspace. |
| Media | Nối phần giao diện VOICE, phiên LiveKit và chọn nguồn chia sẻ màn hình với workspace. Không suy diễn kết quả kiểm thử cloud từ fixture local. |
| Backend và dữ liệu | Bổ sung migration `0008_message_context.sql`, `0009_message_notifications.sql`, `0010_sync_notification_read_state.sql`; cập nhật thông báo, đồng bộ, API tệp và link preview Rust. Google Web Risk thật chưa được bật hay nghiệm thu ở lượt này. |
| Tệp Desktop | Giới hạn chung DM/TEXT là đúng 25.000.000 byte; từ chối tệp vượt giới hạn mà giữ bản nháp. Lưu qua hộp thoại Windows có loại tệp, chỉ xin URL sau khi chọn đích, ghi tệp tạm và không ghi đè. Luồng byte cho xem trước ảnh giữ nguyên. |
| Release và QA | Tách bản Stable khỏi QA local. Runner xác minh PID, profile và trang WebView2; script dùng chung nằm ở `scripts/qa/`. Thêm ca DM, kiểm foreground, ngắt tải và lỗi đích lưu. Xem [hướng dẫn QA](desktop-qa.md). |
| Vệ sinh Git | Giữ `.agents/`, `.cursor/`, `.impeccable/`, `AGENTS.md`, `DESIGN.md`, `PRODUCT.md`, `CHANGELOG.md` và launcher riêng ở local theo `.gitignore`; gỡ file đã được Git theo dõi khỏi cây nhánh hiện tại. Không sửa lịch sử. |

## Khác biệt chỉ có trên main tại mốc đối chiếu

`main` đã thay entry Vite sang `src/index.html` (`3908fde`, `d90cc22`) và thêm giới hạn gửi nhanh giữa các phòng/DM (`ef40ec8`, gồm migration `0008_message_send_windows.sql`). Các thay đổi này chưa nhập vào nhánh frontend. Nếu tích hợp hai lịch sử sau này, cần xử lý xung đột số migration `0008` trước khi triển khai. `main` cũng đã gỡ một số tài liệu và công cụ theo máy; nhánh này gỡ các đường dẫn đã ignore nhưng chuyển runner cần chia sẻ sang vị trí được theo dõi.

## Bằng chứng và giới hạn

- QA Desktop local: ca foreground Edge → Brave → Edge đạt (`f72f7377`), gồm gửi hai chiều, lưu native khớp SHA-256 và từ chối cổng CDP lạ trước khi attach. DM-01 từng timeout ở thao tác đưa tệp fixture vào input; không tái hiện ở lượt hồi quy `3ef02efa` cùng EXE QA, nơi DM-01/02/03 và cả hai ca lỗi lưu đều đạt.
- Kiểm tra trước khi push: checkout sạch `f1f1d39` không cần `.cursor/` để chạy runner. Web, hai EXE Tauri QA và Rust server build thành công; unit test Tauri đạt 12, server đạt 13 và bỏ qua 1 ca. Hồi quy DM local `2e45ba29` đạt 6/6 (gồm readiness, DM-01/02/03 và hai ca lỗi lưu), không chạy lại ca foreground tương tác. DB tạm đã dọn và không còn listener QA.
- R2 staging: tạm hoãn; binding đang chạy, R2 TEXT, DM và độ bền chưa xác minh. Kho RAM local không chứng minh độ bền. Không deploy hoặc thay đổi billing, và không thay EXE Stable trong lượt QA.
- Log, ảnh, DB thử và binary không đưa vào Git.