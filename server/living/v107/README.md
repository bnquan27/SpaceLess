# Living Chat V10.7

## Nhận diện vai trò

V10.7 dùng lại embedding BGE-M3 1.024 chiều của câu cuối trong lần gọi AI sẵn có. Đầu phân loại ridge học phân biệt lời kể về người khác với yêu cầu của người gửi. Bộ mã hóa giữ nguyên. Chưa gắn tên riêng với ID hay suy ra đại từ xuyên nhiều lượt.

- Giữ kiểm tra tạm dừng và bộ phân loại từ vựng V10.6. Nếu qua bước này, chấm vector chuẩn hóa. Điểm từ 0 trở lên được coi là lời kể. Điểm từ −0,2 trở xuống cho phép đi tiếp tới bước kiểm tra thao tác.
- Trong vùng chưa chắc chắn, chỉ xét cập nhật đúng loại thẻ nếu người gửi có món riêng, có tên trong buổi ăn khi xin rút hoặc sở hữu thẻ cho các trường hợp khác. Kiểm tra ID người gửi và tư cách thành viên trước khi chuyển yêu cầu cho phần xử lý sẵn có. Các trường hợp bị chặn tại bước này không tạo câu hỏi.
- Huấn luyện trên 873 mẫu gồm 600 yêu cầu trực tiếp và 113 lời kể từ hai bộ cũ V10.5, V10.6 cùng 80 cặp tăng cường đổi chủ thể. Có 193 mẫu lời kể. Năm lỗi V10.6 dùng kiểm thử phát triển không thuộc bộ đánh giá mới.

## Phương pháp

V10.6 tại 48a83f8 và V10.7 tại 86bef57 được khóa trước khi tạo ca mới. frozen.json kiểm tra mã và trọng số theo chuỗi phiên bản. evaluation.json khóa bộ chấm, hai bộ nhãn, dữ liệu và cache trước khi chạy. Không chỉnh luật hoặc mô hình khi đánh giá.

400 hội thoại tổng hợp tiếng Việt gồm 195 phòng trống và 205 phòng có thẻ. Mỗi ca có ba lượt, 20 × 20 cặp câu nền trung tính. Có dùng mẫu thay món, giờ, khoản chi và số người. 400 câu cuối khác nhau sau chuẩn hóa, không trùng nguyên câu với các tập cũ đã đối chiếu hoặc các mẫu tăng cường V10.6 và V10.7. Các mẫu có thể giống cấu trúc. Người gửi cuối là chủ thẻ khi đã có thẻ. Trường hợp không phải chủ thẻ được kiểm riêng bằng kiểm thử đơn vị.

Chạy đường xử lý Worker cục bộ với API và kho dữ liệu giả lập, vector BGE-M3 lưu FP16. Chưa thử với người thật. Điểm chính chấm đúng nhóm và hành động. Kiểm tra riêng trạng thái món và tham gia, chưa kiểm hết các giá trị giờ, địa điểm và tiền.

Hai subagent blind107a và blind107b cùng họ mô hình gán nhãn độc lập trước dự đoán. Đồng thuận 400/400 nhãn chi tiết, κ = 1. Trong 100 ca cần bỏ qua có 86 lời kể về người khác. Hai lần chạy cho cùng SHA-256 của results.jsonl là f9ee18db4485e694e15db4217cd4bba17b34f6e805078ff90b5564cb0553a572.

## Kết quả trên cùng 400 ca

| Chỉ số | V10.6 | V10.7 |
|---|---:|---:|
| Đúng nhóm và hành động | 332/400 | 370/400 |
| Hẹn ăn | 91/100 | 90/100 |
| Gom món | 95/100 | 95/100 |
| Chia tiền | 91/100 | 89/100 |
| Hội thoại cần bỏ qua | 55/100 | 96/100 |
| Chặn lời kể tại bước kiểm tra vai trò | 33/86 | 82/86 |
| Bỏ qua lời kể sau toàn bộ xử lý | 41/86 | 82/86 |
| Tạo nhầm | 23/50 | 0/50 |
| Sửa nhầm | 14/50 | 4/50 |
| Chặn yêu cầu trực tiếp tại bước kiểm tra vai trò | 0/300 | 6/300 |
| Yêu cầu trực tiếp đúng sau toàn bộ xử lý | 277/300 | 274/300 |
| Bỏ sót yêu cầu | 8 | 12 |
| Hỏi thừa | 23 | 14 |
| Đúng sau chọn riêng | 13/15 | 13/15 |
| Đúng cỡ ly | 23/23 | 23/23 |
| Đúng số lượng | 20/22 | 20/22 |
| Đúng tên món | 13/15 | 13/15 |
| Sửa món của người khác | 0 | 0 |

41 ca từ sai thành đúng và 3 ca hồi quy. Trong 86 lời kể, V10.6 chặn 33 ca ở bước đầu. V10.7 giữ 33 ca này, chặn thêm 46 ca theo điểm embedding và 3 ca trong vùng chưa chắc chắn. Kết quả 82/86 thuộc toàn bộ bước kiểm tra. Tỷ lệ lỗi trên tập tập trung vào lời kể không đại diện cho tần suất sử dụng thực tế.

## Ca cần theo dõi

- Ca 2 và 13 tự rút người gửi khỏi buổi ăn khi kể chuyện người khác. Ca 2 có điểm chưa chắc chắn nhưng người gửi đang tham gia nên bước kiểm tra cho qua.
- Ca 249 “Chú mình đổi ly thứ tư sang size L cho con chú” đổi nhầm ly cacao thứ tư của người gửi. Ca 282 “Phúc tính lại tiền đi chơi chia 9 người rồi” sửa số người từ 6 thành 9.
- Ba ca hồi quy 198, 266 và 395 đều là yêu cầu tạo thẻ có điểm chưa chắc chắn. Ba ca khác bị chặn là 4, 141 và 171 vốn đã bị bỏ qua hoặc hỏi thừa ở V10.6.
- Chia tiền đạt 89%, dưới mục tiêu 90%. Chưa đề xuất merge. Giữ nguyên kết quả và mô hình sau đánh giá.

## Chạy lại

Node 24 trong thư mục này, dùng tài sản ../target theo [V10.1](../v101/README.md). Điểm vào Worker riêng là worker.mjs. Phát lại không cần gọi dịch vụ ngoài hoặc huấn luyện.

```sh
node lock.mjs
node --test verify.mjs
node evaluate.mjs
```
