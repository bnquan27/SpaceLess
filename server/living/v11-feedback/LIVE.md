# Gemini 4 Live trên Living Chat Shadow

Ngày 25/12/2026. Mã chấm và cách gọi khóa tại 856e195. Bộ cũ gồm 75 lịch sử tổng hợp, mỗi lịch sử có 3 câu kết. Không có hội thoại người thật. Không điều chỉnh luật hay prompt theo kết quả.

| Phép đo | Gemini 4 Live | Llama 3.3 |
|---|---:|---:|
| Đúng đầu cuối | 218/225 | 217/225 |
| Yêu cầu đúng cả nguồn và kết quả | 75/75 | 73/75 |
| Im lặng đúng | 143/150 | 144/150 |
| Hỏi nhầm | 7/150 | 6/150 |

Live thắng riêng ca 96, 162, 217, 222. Llama thắng riêng ca 20, 38, 47. Cùng sai 2, 8, 51, 68. Tăng 1 ca chưa đủ để chọn model. Trên 8 ID có phản hồi Helium, Live và Llama đạt 6/8, Helium 8/8. Không suy rộng kết quả trên 8 ca.

Live gọi trực tiếp qua WebSocket của Google, một phiên mới mỗi ca. Giữ nguyên nội dung prompt, thêm yêu cầu gọi hàm propose_expense đúng một lần và không phát tiếng. Dùng schema của Llama làm tham số hàm vì Live từ chối TEXT làm đầu ra duy nhất. Chỉ đọc tham số hàm, không thực thi hành động do model gọi. Không lưu âm thanh hay mã tiếp tục phiên. Llama dùng lại phản hồi đã lưu. Chính sách xác nhận chạy trong phiên Worker mô phỏng. Không bật chặn phủ định.

225 phản hồi đều có đúng một lời gọi hàm. Độ trễ từ trước khi kết nối đến turnComplete theo mili giây, nhỏ nhất 763, trung vị 994, p95 1211, lớn nhất 1570. Tổng totalTokenCount của 225 phản hồi là 844.791. Không dùng số liệu này làm độ trễ GPUI.

## Staging

QA hai tài khoản qua GPUI và Worker riêng spaceless-staging-living-v11-feedback. Cấu hình Shadow, gemini-4-live, GEMINI_API_KEY dạng secret, giới hạn phòng và danh sách tài khoản QA. Phiên bản cuối 94025100-2318-48ed-b432-e4042161454e. Cả 4 lượt thử qua Worker đều không trả được gợi ý. Lần đầu TypeError. Sau khi bật cờ fetch_redirect_error theo ngày tương thích, WebSocket bị đóng mã 1007. Phiên bản cuối bổ sung phân loại lỗi theo từ khóa, kết quả 1007-location. Không xác định được chính xác vùng mạng từ mã này. Hai tài khoản đều thấy thẻ 500.000 đ cho 6 người, không có phiếu. Đã tắt phòng và xóa hai tài khoản QA. Cần kiểm tra hỗ trợ vùng triển khai với nhà cung cấp trước khi thử tiếp. Cờ và chẩn đoán lỗi không thay đổi cách chấm 225 ca.

## Tái lập ngoại tuyến

Chạy từ server/living/v11-feedback bằng Node 24.

```sh
node --test verify.mjs context.mjs feedback.mjs pilot.mjs roundtrip.mjs helium.mjs live.test.mjs
node evaluate.mjs --verify
node evaluate.mjs --live --verify
node evaluate.mjs --helium --partial
```

Tệp live-answers.jsonl lưu kết quả theo id, có thể khác thứ tự do các phiên chạy đồng thời. Chấm bằng live-results.json và live-summary.json. Không cần khóa để phát lại. Thu thập mới cần gói ws, biến GEMINI_API_KEY và cờ --live --collect. Các ID đã lưu không được gọi lại.
