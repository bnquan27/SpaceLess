# 1c. Chọn từ theo tài khoản và kênh

Quay lại [[plans/01-mochi-vietnamese-transcription/overview]]

## Mục tiêu

Chọn tập nhỏ tên và thuật ngữ liên quan với cuộc gọi. Tránh gợi ý những từ phổ biến dễ chèn nhầm.

## Dữ liệu

`Vocabulary` là danh sách chuỗi có thứ tự ổn định. Nguồn là ảnh chụp `Snapshot` của tài khoản thử, kênh đang mở và danh sách thuật ngữ đã duyệt. Tên giữ nguyên dấu và cách viết.

## Thay đổi

Thêm bộ chọn thuần trong `desktop/src/workspace/mochi/vocabulary.rs`. Khai báo mô đun tại `desktop/src/workspace/mochi.rs`. Bản thử chỉ dùng trong test và tính năng Cargo `qa`.

Ưu tiên tên phòng có quyền xem trong kênh hiện tại theo điều kiện của `listRooms`, tên kênh, tên hoặc biệt danh liên quan trong bộ thử và thuật ngữ như GitHub, LiveKit. Loại người bị chặn, tên ngoài phạm vi, dữ liệu trống, chuỗi điều khiển, câu dài và lệnh gửi hoặc hủy. Không trích nội dung tin nhắn.

Gộp khoảng trắng, loại trùng không phân biệt hoa thường, giữ riêng "Hà" và "Hạ". Dùng thứ tự ổn định khi bằng ưu tiên. Thử trần 32 mục trước, tối đa 100 trong phép đo bổ sung. Không điền thêm cho đủ. Đóng băng danh sách trước khi mở mẫu kiểm tra.

## Kiểm chứng

- Tĩnh. Chạy nhóm Rust trong [[plans/01-mochi-vietnamese-transcription/testing]]. Kiểm tra bộ chọn không phụ thuộc UI hoặc mạng.
- Tự động. Dùng tài khoản khác, phòng riêng, tên chỉ khác dấu và danh sách vượt trần. Kiểm tra đầu ra không đổi khi đảo thứ tự đầu vào cùng mức ưu tiên.
- Chạy thử. Dùng hai tài khoản thử trong cùng kênh có quyền khác nhau. Đối chiếu số mục đủ điều kiện ở từng tài khoản, không ghi tên vào nhật ký.
