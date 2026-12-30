# 3b. Chỉ thay chữ tại giao diện Mochi

Quay lại [[plans/01-mochi-vietnamese-transcription/overview]]

## Mục tiêu

Người dùng xem được cách viết đúng và có thể kiểm tra chữ gốc. Lịch sử gửi lại Gemini và mọi trạng thái nghiệp vụ giữ nguyên.

## Dữ liệu

`LineKey` gồm phiên `epoch` và số thứ tự dòng tăng dần trong phiên. Chỉ số trong `messages` không đủ vì `add_line` bỏ dòng đầu khi vượt 100 dòng. Tính số thứ tự từ số dòng đã loại và vị trí hiện tại. Mọi yêu cầu sửa gắn thêm phiên bản chữ gốc.

## Thay đổi

- `desktop/src/workspace/mochi.rs`. Cung cấp thông tin nhận dạng dòng và điều kiện được sửa. Dòng đang là `input_line` luôn hiển thị nguyên văn. Dùng trạng thái đóng dòng sẵn có. Không tự kết thúc lượt bằng bộ đếm thời gian hoặc khi trợ lý bắt đầu nói.
- `desktop/src/workspace/mochi_ui.rs`. Tại `mochi_panel`, lấy chữ hiển thị cho dòng người dùng đã đóng. Đánh dấu dòng đã sửa, cho phép xem bản gốc. Giữ dòng trợ lý, chỉ số ảnh, vị trí cuộn và vùng lựa chọn. Không chèn dòng mới.
- `desktop/src/workspace/mochi/correction.rs`. Tính lại từ bản gốc khi có phần chữ muộn. Bỏ hiệu chỉnh cũ nếu dòng đổi, bị loại hoặc phiên kết thúc. Dòng lịch sử chưa có đủ ngữ cảnh giữ nguyên.

Không thay `append_transcript`, `utterance`, `context()`, `Memory`, `review_voice`, `Request` hoặc `Command`. Nếu bỏ qua bước này, giao diện dùng lại chữ gốc.

## Kiểm chứng

- Tĩnh. Chạy nhóm Rust và kiểm tra bố cục trong [[plans/01-mochi-vietnamese-transcription/testing]]. So sự kiện trước và sau bằng cùng dữ liệu phát lại.
- Tự động. Thử lời xen giữa, bản lặp cả câu, chữ đến muộn và dòng thứ 101 kèm ảnh. So `messages`, `utterance`, lịch sử, bản nháp và mọi lệnh phát ra.
- Chạy thử. Mở và thu gọn chat, xem chữ gốc, đổi giọng, ngắt rồi kết nối lại. Kiểm tra chữ dài, dấu, cuộn và ảnh theo quy trình ảnh chụp trong [[plans/01-mochi-vietnamese-transcription/testing]].
