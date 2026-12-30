# 2a. Thử các cặp ví dụ đúng và sai

Quay lại [[plans/01-mochi-vietnamese-transcription/overview]]

## Mục tiêu

Xác định liệu ví dụ trong `systemInstruction` có giúp chính bản chép đầu vào hay chỉ thay đổi cách Gemini trả lời. Đây là một giả thuyết cần kiểm chứng.

## Dữ liệu

`ExampleSet` là bộ ví dụ tiếng Việt cố định, có mã phiên bản. Mỗi mục gồm câu có ngữ cảnh, cách chép thường gặp và cách viết chuẩn. Có mẫu vốn đúng cần giữ nguyên. Không dùng lời thật của người dùng.

## Thay đổi

- Trong `server/cloudflare-api/qa/mochi-asr/`, tạo `examples.vi.json` và kiểm tra trong `check-paired-run.mjs`. Cho `paired-run.mjs` chọn bộ ví dụ trước khi mở phiên thử.
- Chọn 6 đến 10 ví dụ từ các loại lỗi lặp lại ở tập phát triển. Viết lại bằng tên giả. Ghép cặp "sửa tin nhắn" với "mua sữa". Giữ nguyên "bữa ni" nếu người nói dùng từ này. Có ví dụ tên và thuật ngữ Anh trong câu Việt. Không đưa đáp án kiểm tra hoặc quy tắc gọi công cụ vào ví dụ.
- Trong phiên đo tách biệt, nối một đoạn hướng dẫn văn bản cố định vào cuối chỉ dẫn đối chứng. Không tạo lượt người dùng giả, không gửi kết quả sửa ngược vào phiên đang hoạt động. Giữ nguyên `PROMPT` của desktop.

## Kiểm chứng

- Tĩnh. Chạy nhóm Node trong [[plans/01-mochi-vietnamese-transcription/testing]]. So cấu hình hai biến thể, chỉ phần ví dụ được khác.
- Tự động. Loại ví dụ trùng tập kiểm tra, thiếu câu đối chứng hoặc chứa dữ liệu ngoài danh sách đã duyệt. Kiểm tra tắt thử nghiệm trả về đúng cấu hình cũ.
- Chạy thử. Đọc riêng `inputTranscription` và đánh giá câu có từ cùng âm, câu lẫn tiếng Anh và câu địa phương. Câu trả lời hay hơn không được tính là chép đúng hơn.
