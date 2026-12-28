# Đối chiếu nhận diện tiếng Việt của Mochi

Đây là thử nghiệm tách biệt với API dùng chung. Chỉ bản desktop có tính năng Cargo `qa` và đủ hai biến `MOCHI_TRIAL_URL`, `MOCHI_TRIAL_TOKEN` mới gửi thêm âm thanh micro tới Worker thử nghiệm. Bật hai biến này đồng nghĩa với việc chia sẻ âm thanh với Cloudflare. Chỉ dùng khi có sự đồng ý của người nói. Worker phải ở tên miền con của `whgaming200.workers.dev`. Desktop đệm một giây trước khi Gemini báo bắt đầu nói, bỏ đoạn dài hơn 10 giây và bỏ qua lượt mới nếu yêu cầu cũ còn đang chạy. Đóng cuộc gọi hoặc tắt mic sẽ hủy yêu cầu đang chờ. Bản thử nghiệm chỉ ghi số từ và thời gian phản hồi. Không dùng kết quả này để ra lệnh.

## Bộ đo độc lập

Chạy từ thư mục gốc bằng Node 24. Dùng một thư mục riêng cho mỗi lần đo. Giải nén bộ âm thanh đã đóng băng vào thư mục đó, bao gồm `manifest.json` và `1.wav` đến `150.wav`. Mỗi tệp là WAV PCM mono 16 bit 16 kHz, đầu tệp 44 byte. Tệp `vi.txt` trong kho chứa câu tham chiếu theo thứ tự. Các chương trình kiểm tra SHA-256 của PCM và chỉ ghi số liệu. Chạy lại các dịch vụ đám mây có thể phát sinh phí.

- **Cloudflare**. Triển khai riêng `whisper.mjs` với binding Workers AI tên `AI`, biến `EXPIRES_MS` là thời điểm hết hạn Unix tính bằng mili giây, `TOKEN_HASH` là SHA-256 dạng hex của chuỗi token. Tạo token ngẫu nhiên 32 byte dạng hex chữ thường. Không lưu token vào kho. Nếu thiếu token, chương trình đo tự tạo token trong RAM, in giá trị băm và chờ tối đa khoảng 7 phút để cấu hình Worker. Chạy `node server/cloudflare-api/qa/mochi-asr/cloudflare.mjs <thư-mục> <URL-Worker>`. Gỡ Worker thử nghiệm khi đo xong.
- **Gemini**. Dùng cấu hình QA staging hiện có và quyền dọn tài khoản thử. Chạy `node server/cloudflare-api/qa/mochi-asr/gemini.mjs <thư-mục>`. Mỗi phiên tối đa 5 câu, một câu từ mỗi nhóm. Câu sau không chia sẻ phiên nếu câu trước chưa kết thúc. Phát âm thanh theo thời gian thực, nối 700 ms im lặng cho bộ phát hiện tiếng nói. Thời gian chờ kết thúc lượt là 6,5 giây và thêm 250 ms để nhận phần văn bản cuối. Có thể tiếp tục các ID chưa đo nếu kết nối gián đoạn.
- **PhoWhisper**. Đặt bản [CTranslate2 Small](https://huggingface.co/vudang449/PhoWhisper-small-ct2) trong `<thư-mục>/ct2` với `tokenizer.json` đa ngôn ngữ từ [Systran](https://huggingface.co/Systran/faster-whisper-small). Python cần faster-whisper 1.2.1, CTranslate2 4.9.5, NumPy và psutil. Chạy `node server/cloudflare-api/qa/mochi-asr/local.mjs <thư-mục>`.
- **Tổng hợp**. Chạy `node server/cloudflare-api/qa/mochi-asr/summarize.mjs <thư-mục>` để kiểm tra đủ 450 phép đo và xuất `summary.json`, `measurements.csv`. Cột `send_phrase` chỉ đánh dấu một số cụm từ gửi ngắn để rà soát. Bộ đo không gọi công cụ gửi tin nhắn.

Kiểm tra Worker cục bộ bằng `node --test server/cloudflare-api/qa/mochi-asr/check-whisper.mjs`.
