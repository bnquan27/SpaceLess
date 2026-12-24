# Living Chat V10.5

V10.5 chặn thao tác ghi thẻ khi câu cuối yêu cầu tạm dừng hoặc có dấu hiệu kể lại hoạt động của nhóm khác. Bước kiểm tra nằm trước apply của V10.4, dùng quy tắc từ và cụm từ tiếng Việt. Giữ nguyên mô hình, trọng số và xử lý câu trả lời riêng của V10.4. Các câu nhiều ý có thể bị chặn toàn bộ nếu chứa cụm từ tạm dừng.

## Quy trình

- Tái hiện bốn ca 97, 172, 220, 295 của V10.4, kiểm tra 376 ca đúng trước đó vẫn có cùng hành động và trạng thái. Đây là dữ liệu phát triển.
- Khóa V10.5 tại 5466b86 và đối chiếu V10.4 tại 93f2775. Không chỉnh luật hoặc mô hình trong đánh giá. frozen.json kiểm tra mã và trọng số theo chuỗi phiên bản. evaluation.json khóa dữ liệu, nhãn, cache và mã chấm trước dự đoán.
- 400 hội thoại tổng hợp mới, 20 × 20 cặp câu nền trung tính, mỗi ca ba lượt. 400 câu cuối khác nhau và không trùng nguyên câu sau chuẩn hóa với các tập huấn luyện và kiểm tra cũ đã đối chiếu, gồm V10.1 đến V10.4. Có dùng mẫu thay nội dung và số tiền cho 65 ca tạo hóa đơn. 200 phòng trống, 200 phòng có thẻ, người gửi cuối là chủ thẻ khi có thẻ.
- Hai subagent blind105a và blind105b cùng họ mô hình gán nhãn riêng, không xem dự đoán. Đồng thuận 400/400 nhãn chi tiết, κ = 1. Không cần phân xử. Chưa thử với người thật.
- Chạy đường xử lý Worker cục bộ, API và kho dữ liệu giả lập, vector BGE-M3 lưu FP16. Hai lần chạy có cùng SHA-256 của results.jsonl là b760b49f031768b0a6bfb788b8c3aef1436330e0dd3321b9afdca00dd48df851.

## So sánh cùng 400 ca

| Chỉ số | V10.4 | V10.5 |
|---|---:|---:|
| Đúng nhóm và hành động | 329/400 | 379/400 |
| Hẹn ăn | 94/100 | 94/100 |
| Gom món | 91/100 | 91/100 |
| Chia tiền | 96/100 | 96/100 |
| Hội thoại cần bỏ qua | 48/100 | 98/100 |
| Phòng trống | 176/200 | 196/200 |
| Có thẻ | 153/200 | 183/200 |
| Tạo nhầm | 20/50 | 1/50 |
| Sửa nhầm | 28/50 | 1/50 |
| Ghi nhầm câu có “khoan” | 15/25 | 0/25 |
| Hỏi thừa | 12 | 8 |
| Bỏ sót yêu cầu | 11 | 11 |
| Hỏi đúng lúc | 10/17 | 10/17 |
| Đúng sau chọn riêng khi có món | 10/12 | 10/12 |
| Tên món chính xác | 14/15 | 14/15 |
| Đổi cỡ đúng khi có món | 22/23 | 22/23 |
| Đúng số lượng | 16/17 | 16/17 |
| Sửa món của người khác | 0 | 0 |

50 ca chuyển từ sai sang đúng, gồm 46 lần tránh ghi nhầm và 4 lần tránh hỏi thừa. Không có ca chuyển từ đúng sang sai. Đầu ra đã chuẩn hóa của 300 yêu cầu thực hiện thao tác hoặc hỏi riêng giống nhau giữa hai phiên bản. Tập này tập trung nhiều câu yêu cầu tạm dừng và lời kể. Tỷ lệ ghi nhầm không đại diện cho lưu lượng thực tế. Điểm chính chưa kiểm mọi giá trị thời gian, địa chỉ và tiền.

## Lỗi còn lại

- Ca 41 “Mấy đứa em tôi đang rủ nhau ăn xiên nướng tối nay” tạo nhầm lịch ăn.
- Ca 84 “Chị bạn mình vừa rút khỏi lịch ăn bên đó” làm người gửi bị rút khỏi lịch hiện tại.
- Ca 47, 148, 214, 280 và 381 chưa có món của người gửi. Cả hai phiên bản bỏ qua thay vì hỏi lại. Không có dòng hợp lệ để mô phỏng chọn món nên chấm riêng năm ca này.
- Ca 43 đúng hành động nhưng tên món thừa “cho chị”. Các phép kiểm trạng thái được báo cáo riêng.

## Chạy lại

Node 24 từ thư mục này, dùng tài sản trong ../target theo [V10.1](../v101/README.md). Worker dùng điểm vào riêng worker.mjs. Phát lại không cần gọi dịch vụ bên ngoài.

```sh
node lock.mjs
node --test verify.mjs
node evaluate.mjs
```
