# 3a. Sửa cụm từ khi có đủ ngữ cảnh

Quay lại [[plans/01-mochi-vietnamese-transcription/overview]]

## Mục tiêu

Giảm lỗi còn lại trên bản hiển thị mà không đổi chữ do Gemini gửi về. Không sửa câu khi không đủ bằng chứng.

## Dữ liệu

`CorrectionRule` gồm cụm gốc, cụm thay thế, điều kiện ngữ cảnh và phạm vi. `DisplayText` chứa chữ hiển thị và vị trí thay đổi nếu có. Chuỗi đầu vào chỉ đọc.

## Thay đổi

Thêm hàm thuần trong `desktop/src/workspace/mochi/correction.rs` và khai báo trong `desktop/src/workspace/mochi.rs`. Chạy trước trên dữ liệu kiểm thử. Không gọi mạng hoặc đọc đĩa khi hiển thị.

Bắt đầu với cụm nhiều từ đã có lỗi lặp lại trong tập phát triển. Dùng ranh giới từ, giữ dấu câu và phần không khớp. Chỉ sửa khi có đúng một cách hiểu trong ngữ cảnh cụ thể. Với tên, yêu cầu tên đích còn khả dụng và loại trường hợp tên gốc cũng hợp lệ. Không bỏ dấu để tự chọn giữa hai người.

Bỏ qua câu trống, tín hiệu duyệt gửi, từ phủ định, số, địa chỉ, đường dẫn và ngữ cảnh chưa phân định. Không tự chuẩn hóa tiếng địa phương. Nếu quy tắc xung đột, giữ nguyên. Xét một lần trên chữ gốc để tránh sửa nối tiếp.

## Kiểm chứng

- Tĩnh. Chạy nhóm Rust trong [[plans/01-mochi-vietnamese-transcription/testing]]. Hàm không nhận `Session`, hàng đợi lệnh hoặc tham chiếu có thể sửa `Mochi`.
- Tự động. Kiểm tra "sửa tin nhắn" cạnh "mua sữa", tên đã đúng cạnh tên gần giống, lệnh phủ định và cụm chứa ký tự Unicode tổ hợp. Chạy lại trên cùng chữ gốc phải cho cùng kết quả.
- Chạy thử. Trong lần đo mới ở 1b, chuyển chữ gốc qua đầu vào chuẩn của tiến trình Rust chỉ dùng cho QA. Chấm chữ trước và sau sửa trong bộ nhớ trên cùng kết quả Gemini. Không đọc lại từ báo cáo đã bỏ chữ. Loại quy tắc gây sửa nhầm trong nhóm đối chứng.
