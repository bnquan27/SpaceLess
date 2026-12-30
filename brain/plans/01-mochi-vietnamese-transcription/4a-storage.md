# 4a. Lưu các cặp từ theo tài khoản

Quay lại [[plans/01-mochi-vietnamese-transcription/overview]]

## Mục tiêu

Lưu những cặp từ người dùng chủ động chọn ghi nhớ trên máy này. Tách dữ liệu khỏi lịch sử hội thoại.

## Dữ liệu

`CorrectionBook` có phiên bản và danh sách `SavedCorrection`. Mỗi mục gồm cụm gốc, cụm đúng và phạm vi. Dùng mã kênh và đối tượng khi có liên kết rõ ràng. Với thuật ngữ, dùng cụm ngữ cảnh ngắn. Không lưu cả câu, bản ghi âm hay đối số công cụ.

## Thay đổi

- `desktop/src/assistant/memory.rs`. Dùng lại cơ chế bảo vệ dữ liệu theo tài khoản của `Memory`. Tách định dạng dữ liệu sửa khỏi lịch sử. Dữ liệu sai phiên bản hoặc không giải mã được phải để bản chép gốc hoạt động.
- `desktop/src/saved.rs`. Thêm trường riêng trong `Saved` với giá trị rỗng khi đọc tệp cũ. Dùng `writer(user)` và `keep()` hiện có. Không tạo đường ghi thứ hai.
- `desktop/src/workspace/mochi.rs`. Khi mở phiên, chỉ nạp dữ liệu của tài khoản hiện tại. Khi `Action::Forget`, xóa cả trường này trước khi kết thúc phiên. Không để `stop_mochi` ghi khôi phục các cặp vừa xóa.

Đề xuất tối đa 100 cặp, mỗi vế tối đa 64 ký tự. Cùng cụm và phạm vi chỉ có một bản ghi. Khi đầy, cho phép thay hoặc xóa có chủ đích. Nếu không bảo vệ được dữ liệu, không ghi bản rõ. Không báo đã lưu bền vững khi mới đưa vào hàng đợi.

## Kiểm chứng

- Tĩnh. Chạy nhóm Rust trong [[plans/01-mochi-vietnamese-transcription/testing]]. Mở rộng `cache_is_account_bound` cho dữ liệu mới.
- Tự động. Đọc tệp cũ, thử hai tài khoản, dữ liệu hỏng và lưu lặp rồi xóa trước khi đóng phiên.
- Chạy thử. Dùng thư mục thử riêng. Khởi động lại, kiểm tra số mục sau khi lưu và sau khi quên. So lịch sử đưa vào `context()` với bản cũ.
