# Living Chat V10.6

V10.6 thay regex nhận diện lời kể của V10.5 bằng hồi quy logistic nhị phân trước bước ghi thẻ. Đầu vào là từ, cặp từ liền nhau và vị trí các từ đầu câu cuối sau chuẩn hóa. Quy tắc tạm dừng và các tầng xử lý V10.4 vẫn còn. Mô hình phân biệt lời kể và yêu cầu của người gửi, chưa liên kết tên với ID thành viên hoặc giải quyết đại từ xuyên nhiều lượt.

## Huấn luyện và khóa phiên bản

- 600 yêu cầu trực tiếp từ V10.4 và V10.5, 27 câu kể được chọn từ V10.5, 1.840 mẫu tăng cường có thay đổi chủ thể, hoạt động và ngữ cảnh, gồm cả mẫu lặp. Tổng 2.467 lượt mẫu mỗi vòng, 6.478 trọng số. train.mjs tạo subject.json. Hai lỗi cũ 41 và 84 là ca phát triển, không tính vào kết quả mới.
- Mốc V10.5 là 8fa27bf. V10.6 được khóa tại fea2128 trước khi tạo dữ liệu mới. frozen.json xác minh mã và trọng số theo chuỗi phiên bản. evaluation.json khóa mã chấm, nhãn, dữ liệu và cache. Không chỉnh luật hoặc mô hình trong đánh giá.
- 400 hội thoại tiếng Việt tổng hợp mới, mỗi ca có ba lượt với 20 × 20 cặp câu nền trung tính. Dùng mẫu thay món, thời gian và khoản chi cho nhiều câu tạo thẻ. Có 195 phòng trống, 205 phòng có thẻ. Người gửi cuối là chủ thẻ nếu đã có thẻ. Không có câu cuối trùng sau chuẩn hóa với các tập cũ đã kiểm tra và các mẫu tăng cường V10.6.
- Hai subagent blind106a và blind106b cùng họ mô hình gán nhãn độc lập trước khi thấy dự đoán, khớp 400/400 nhãn chi tiết, κ = 1. Nhãn NI+R đánh dấu 86 lời kể về người khác, 14 câu còn lại trong nhóm bỏ qua là trò chuyện hoặc yêu cầu giữ nguyên. Chưa thử với người thật.
- Chạy Worker cục bộ với API và kho dữ liệu giả lập, vector BGE-M3 lưu FP16. Hai lần chạy cho cùng SHA-256 của results.jsonl là 830d56cb07e1589b01f53bb8a4f8e4e675846b8ffebec416809897e6986cc985.

## So sánh cùng 400 ca

| Chỉ số | V10.5 | V10.6 |
|---|---:|---:|
| Đúng nhóm và hành động | 302/400 | 336/400 |
| Hẹn ăn | 89/100 | 89/100 |
| Gom món | 93/100 | 93/100 |
| Chia tiền | 90/100 | 90/100 |
| Hội thoại cần bỏ qua | 30/100 | 64/100 |
| Chặn lời kể ở bước kiểm tra chủ thể và tạm dừng | 5/86 | 46/86 |
| Bỏ qua lời kể sau toàn bộ xử lý | 16/86 | 50/86 |
| Chặn nhầm yêu cầu trực tiếp ở bước kiểm tra | 0/300 | 0/300 |
| Yêu cầu trực tiếp đúng sau toàn bộ xử lý | 272/300 | 272/300 |
| Tạo thẻ nhầm | 38/50 | 18/50 |
| Sửa thẻ nhầm | 21/50 | 12/50 |
| Hỏi thừa | 32 | 27 |
| Bỏ sót yêu cầu | 7 | 7 |
| Đúng sau chọn riêng | 14/15 | 14/15 |
| Đúng tên món | 12/15 | 12/15 |
| Đúng cỡ ly | 23/23 | 23/23 |
| Đúng số lượng | 22/22 | 22/22 |
| Sửa món của người khác | 0 | 0 |

35 ca từ sai sang đúng, một ca từ đúng sang sai. Đầu ra đã chuẩn hóa của 300 yêu cầu trực tiếp giống nhau. Điểm chính không kiểm hết từng giá trị thời gian, địa chỉ và tiền. Tập này chủ động tăng tỷ lệ câu kể về người khác, không thể suy rộng tỷ lệ ghi nhầm ra lưu lượng thực.

## Lỗi cần ưu tiên

- Ca 225 “Team của Tuấn đang gom trà sữa giao lúc 2h” là hồi quy. V10.5 bỏ qua, V10.6 tạo đơn.
- Ca 13 “Khoa đang chia hóa đơn 933k cho ba người” tạo hóa đơn. Ca 193 “Tuấn xin rút khỏi kèo ăn của đội cầu lông rồi” sửa thẻ của người gửi.
- V10.6 vẫn ghi nhầm 30 ca và hỏi thừa 6 ca trong 86 lời kể. Hẹn ăn và hội thoại thường chưa đạt mục tiêu 90%. Giữ lại lỗi để phân tích sau khi đánh giá.

## Chạy lại

Node 24 từ thư mục này với tài sản ../target theo [V10.1](../v101/README.md). Điểm vào Worker riêng là worker.mjs. Phát lại từ cache không cần huấn luyện hoặc gọi dịch vụ bên ngoài.

```sh
node lock.mjs
node --test verify.mjs
node evaluate.mjs
```
