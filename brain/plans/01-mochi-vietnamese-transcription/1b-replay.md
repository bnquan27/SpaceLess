# 1b. So sánh các cấu hình trên cùng âm thanh

Quay lại [[plans/01-mochi-vietnamese-transcription/overview]]

## Mục tiêu

Đo riêng Gemini với cùng dữ liệu và cấu hình thực tế. Giữ nguyên bộ so sánh ba mô hình hiện có.

## Dữ liệu

`Run` chứa mã cấu hình, phiên bản ứng dụng, model, mã băm của cấu hình thử, mẫu và âm thanh. `Observation` ghi điểm, trạng thái lượt, thời gian có phần chữ cuối và thời gian hết lượt. Khóa tiếp tục chạy gồm cấu hình, mẫu, lần lặp và mã băm.

## Thay đổi

Trong `server/cloudflare-api/qa/mochi-asr/`, thêm `paired-run.mjs`, `check-paired-run.mjs` và tài liệu sử dụng trong `README.md`. Dùng lại cách tạo và dọn tài khoản thử từ `gemini.mjs`. Tách thư mục kết quả từng cấu hình. Không dùng `summarize.mjs` cho bộ này vì nó yêu cầu đủ ba mô hình.

Phát PCM theo thời gian thực. Mô phỏng cuộc gọi liên tục với khoảng lặng và chỉ gửi `audioStreamEnd` lúc tắt mic. Giữ cùng thứ tự hội thoại, lịch sử và thời gian chờ giữa các biến thể. Ghi riêng kết quả của chế độ cũ vốn kết thúc luồng sau mỗi câu.

Dùng bản ghép của desktop làm chuẩn cho dữ liệu tăng dần, lặp cả câu và lời trợ lý xen giữa. Không gán chữ đến muộn cho mẫu kế tiếp. Nếu không phân định được lượt, ghi nhận riêng và kết thúc phiên thử đó. Cặp chữ chuẩn và chữ nhận được chỉ tồn tại trong bộ nhớ khi chấm. Không đưa chữ gốc vào báo cáo.

Tách phép đo nhận diện với chỉ dẫn ngắn khỏi phép thử mô phỏng hành vi. Phép thử hành vi dùng bản xuất cấu hình từ kiểm thử Rust của `setup` với lịch sử giả. Đối chiếu phiên bản và danh sách công cụ trước khi chạy. Chỉ trả kết quả giả cho yêu cầu công cụ trong tiến trình kiểm thử. Không chuyển yêu cầu đó tới ứng dụng hoặc API thực thi.

## Kiểm chứng

- Tĩnh. Chạy nhóm Node trong [[plans/01-mochi-vietnamese-transcription/testing]]. Kiểm tra tham số và lỗi sai mã băm trước khi gọi dịch vụ.
- Tự động. Mô phỏng chữ đến sau kết thúc lượt, âm thanh khác băm, chạy tiếp sai cấu hình và lỗi kết nối giữa chừng.
- Chạy thử. Dùng cùng câu hai lần với hai mã cấu hình giống nội dung để đo dao động tự nhiên. Kiểm tra thư mục, số lượt, chi phí dự kiến và dọn tài khoản. Xác nhận lại bằng desktop ở 1d.
