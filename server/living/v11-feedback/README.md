# Living Chat V11 · phản hồi riêng

Khóa mã c52ad7b. Chẩn đoán trên 225 ca đã biết, dùng lại toàn bộ đầu ra trong ../v11-context/answers.json. Không có lượt gọi AI mới. Các số usage trong summary là của lượt chạy cũ. Ba tác giả AI, 75 lịch sử, 3 câu kết mỗi lịch sử. Chỉ 5/75 yêu cầu có số cùng loại ở tin khác theo rà soát của người dùng. Chưa chứng minh chọn đúng nguồn khi có nhiễu.

| Phiên bản | Đúng đầu cuối | Yêu cầu đúng | Hỏi sai trên 150 ca thường |
|---|---:|---:|---:|
| Context | 210/225 | 66/75 | 6 |
| Bộ đọc mới | 217/225 | 73/75 | 6 |
| Mô phỏng chặn phủ định | 221/225 | 73/75 | 2 |

Bộ đọc khôi phục ca 40, 64, 115, 127, 130, 199 và 224. Model trả sai số ở 217, 222 và cả hai bị chặn. Cờ --veto chỉ mô phỏng ẩn câu hỏi ở bước chấm khi có “khoan” hoặc “đừng” trừ “đừng quên”. Chặn ca 8, 51, 96, 162. Còn ca 2 (tự trả phí phà) và 68 (đặt bàn). Quy tắc cũng chặn oan “cộng 30k đi, đừng để sót”. Không bật trên Worker. Không dùng kết quả sau khi đã thấy đáp án để quyết định pilot.

## Tái lập từ thư mục này bằng Node 24

```sh
node --test verify.mjs context.mjs roundtrip.mjs feedback.mjs
node evaluate.mjs --verify
node evaluate.mjs --veto --verify
```

Bộ sinh độc lập kiểm tra 10.000 tiền viết bằng chữ và 999 số người. Đây là kiểm thử ngữ pháp số, không đo cách diễn đạt tự nhiên.

## Shadow

Worker mặc định disabled. GPUI chọn endpoint riêng khi biên dịch với SPACELESS_LIVING_FEEDBACK=1. Chưa triển khai. Với cấu hình shadow, cần cả phòng đồng ý và có sẵn một thẻ chi phí chưa khóa. Bản này không tạo thẻ từ tin nhắn trong shadow. Kiểm thử dùng thẻ dựng sẵn. Người trả tiền chọn Nhận câu hỏi đánh giá trong bảng Living Chat. Đúng và Sai chỉ tăng bộ đếm theo thao tác, phòng và ngày UTC. Bỏ qua không tính phiếu. Đếm đề xuất và phiếu riêng. Không suy ra độ chính xác từ các phiếu tự chọn.

Một yêu cầu chờ mỗi phòng, có hiệu lực 120 giây. Lưu tạm mã tin, băm bằng chứng, mã đăng ký và phiên bản để kiểm tra lại, không sao chép nội dung tin vào thống kê. Hết hạn từ chối phiếu, dữ liệu chờ có thể còn đến khi được thay hoặc dọn. Ngừng đánh giá hủy yêu cầu của người đó. Rút đồng ý phòng xóa thẻ theo cơ chế cũ. Không liên hệ tình nguyện viên hoặc thu thập tin thật.
