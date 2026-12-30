# 1a. Đo đúng từ cần kiểm tra

Quay lại [[plans/01-mochi-vietnamese-transcription/overview]]

## Mục tiêu

Phân biệt lỗi phát sinh khi nhận diện và lỗi phát sinh khi sửa. Một câu có thể chép sai từ khác dù tên người đã đúng.

## Dữ liệu

- `Case` gồm mã mẫu, mã người nói ẩn danh, mã băm PCM, tập phát triển hoặc tập kiểm tra, nhóm lỗi, câu chuẩn, vị trí cụm đích và các cách viết tương đương đã duyệt.
- `Score` gồm số lỗi từ, lỗi ký tự, số cụm đúng, câu trống, thay sai và số cụm được sửa đúng. Lưu riêng điểm bản gốc và bản hiển thị.

## Thay đổi

Trong `server/cloudflare-api/qa/mochi-asr/`, thêm `paired-score.mjs` và `check-paired-score.mjs`. Tái sử dụng cách chuẩn hóa từ của `score.mjs`, giữ nguyên đầu ra của bộ 150 mẫu.

Chuẩn hóa Unicode NFC, tách dấu câu và khoảng trắng như bộ cũ. Giữ dấu tiếng Việt. Đo lỗi ký tự trên chuỗi đã chuẩn hóa. Chấm cụm đích theo vị trí căn chỉnh trong câu để phân biệt hai tên gần nhau. Ghi riêng lỗi hoa thường của tên thương hiệu. Với từ đồng âm, dùng câu có đủ ngữ cảnh hoặc đánh dấu mơ hồ và chấm khả năng giữ nguyên.

Chia theo người nói và họ câu trước khi chọn ví dụ. Hai bản của một câu và mọi lần đọc lại thuộc cùng tập. Dành tên mới cho tập kiểm tra. Danh sách phòng được phép xuất hiện trong ngữ cảnh nhưng không được lấy đáp án từ câu chuẩn để tạo từ điển.

## Kiểm chứng

- Tĩnh. Chạy nhóm Node trong [[plans/01-mochi-vietnamese-transcription/testing]]. Đảm bảo đầu ra cũ không đổi.
- Tự động. Kiểm tra dấu tổ hợp, hai tên trong cùng câu, câu trống và trường hợp câu đúng bị sửa sai.
- Chạy thử. Đối chiếu bằng tay điểm của một cặp mẫu tự tạo. Chỉ thay từ ngoài cụm đích thì điểm cụm phải giữ nguyên.
