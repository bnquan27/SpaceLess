# Living Chat V10.4

V10.4 đạt đúng nhóm và hành động ở 376/400 ca (94%), tăng 52 ca so với V10.3. Có 53 ca chuyển từ sai sang đúng và một ca từ đúng sang sai. Cả bốn nhóm đạt ngưỡng 90% trên bộ tổng hợp này. Vẫn có bốn ca tạo hoặc sửa thẻ khi cần bỏ qua.

## Ba thay đổi

- Bộ phân loại tuyến tính ridge học từ 1.200 ca cũ V10.1 đến V10.3, dùng embedding câu cuối để khôi phục yêu cầu bị bỏ qua. Kết quả phải phù hợp với trạng thái thẻ và vượt ngưỡng điểm cùng độ chênh với lựa chọn thứ hai. Giữ nguyên encoder và các đầu dự đoán V10.1.
- Phân biệt “khỏi đổi” và “rút khỏi danh sách” dựa trên động từ và đối tượng. Kiểm tra tư cách tham gia trước khi rút tên.
- Đếm ly theo số lượng của từng dòng thuộc người gửi. Khi đổi cỡ một phần, tách dòng và giữ thứ tự. Yêu cầu xác nhận khi xóa cả dòng.

## Đánh giá khóa trước

Mốc V10.3 là ba56920, V10.4 là 0e4b239. Không chỉnh luật hoặc mô hình khi đánh giá. frozen.json khóa mã và trọng số. evaluation.json khóa tập kiểm tra, hai bộ nhãn, bộ chấm và cache trước khi dự đoán. Hai lần chạy cho cùng SHA-256 của results.jsonl là 81a7479cba29cf8de7994c3c8b1cc1fe0851f254d777d8c071e78cc01933e408.

400 hội thoại tiếng Việt tổng hợp có ba lượt, ghép 20 × 20 câu nền trung tính với 400 câu cuối khác nhau. Đã đối chiếu câu cuối sau khi bỏ dấu, khoảng trắng và dấu câu với các tập huấn luyện và đánh giá cũ sẵn có, không thấy trùng nguyên câu. Có thể trùng cấu trúc. 200 phòng trống và 200 phòng có thẻ. Người gửi cuối là chủ thẻ. Các ca chỉnh đơn dùng hai dòng Ô long và Cacao, mỗi dòng hai ly M cùng một dòng Matcha của người khác.

Hai subagent blind104a và blind104b cùng họ mô hình đọc riêng cases.jsonl theo cùng hướng dẫn, không xem dự đoán. Khớp 400/400 nhãn chi tiết, κ = 1. Không cần phân xử. Chưa thử với người thật. Chạy đường xử lý Worker cục bộ với API và kho lưu trữ giả lập, vector BGE-M3 lưu FP16. Đây là bộ tập trung vào ba vấn đề, chưa đại diện cho lưu lượng thực.

| Chỉ số | V10.3 | V10.4 |
|---|---:|---:|
| Đúng nhóm | 354/400 | 386/400 |
| Đúng nhóm và hành động | 324/400 | 376/400 |
| Hẹn ăn | 75/100 | 91/100 |
| Gom món | 63/100 | 96/100 |
| Chia tiền | 91/100 | 93/100 |
| Hội thoại thường | 95/100 | 96/100 |
| Phòng trống | 188/200 | 190/200 |
| Có thẻ | 136/200 | 186/200 |
| Yêu cầu bị bỏ qua | 41 | 10 |
| Hỏi thừa | 31 | 10 |
| Hỏi đúng lúc | 10/15 | 14/15 |
| Đúng sau trả lời riêng | 9/15 | 14/15 |
| Rút tên đúng | 4/20 | 19/20 |
| Tham gia đúng | 9/10 | 10/10 |
| Đúng tên món | 14/15 | 15/15 |
| Đúng cỡ từng ly | 7/33 | 32/33 |
| Ghi sai trong nhóm yêu cầu đổi cỡ | 8 | 0 |
| Đúng số lượng | 10/22 | 21/22 |
| Xóa đúng sau xác nhận | 1/5 | 5/5 |
| Ghi nhầm khi cần bỏ qua | 4/100 | 4/100 |
| Sửa món của người khác | 0 | 0 |

Điểm chính chấm nhóm và hành động. Các dòng về trạng thái chấm riêng, có thể giao nhau. Chưa kiểm từng giá trị giờ, địa điểm, tiền và số người. Với yêu cầu mơ hồ, mô phỏng chọn dòng thứ hai. Kiểm tra tài khoản khác không xem hoặc trả lời được câu hỏi và không thể dùng lại câu trả lời đã xử lý.

## Lỗi cần lưu ý

- Ca 97, 172 và 295 có từ “khoan” nhưng Worker vẫn tạo bill, đổi cỡ ly hoặc sửa tổng tiền. Ca 220 kể chuyện nhóm khác đặt bánh nhưng tạo đơn. Ca 172 trước đây hỏi lại, nay tự sửa. Số lần ghi nhầm trên thẻ đang mở tăng từ 1 lên 2 trong 30 ca cần bỏ qua. Ca 318 được sửa đúng nên tổng số lần ghi nhầm không đổi.
- Ca 230 là hồi quy về hành động. “Mai em không tham gia ăn được xin phép vắng nha” bị bỏ qua. Ca 81 và 389 bỏ sót yêu cầu tăng số ly và đổi cỡ. Bảy trong mười lần hỏi thừa liên quan chia tiền.
- Giữ nguyên các lỗi này trong kết quả. Nếu dùng để phát triển tiếp cần đánh giá lại trên tập mới.

## Chạy lại

Dùng Node 24 trong thư mục này và tài sản ở ../target theo [V10.1](../v101/README.md). Điểm vào Worker riêng là worker.mjs. Không cần gọi dịch vụ bên ngoài để phát lại.

```sh
node lock.mjs
node --test verify.mjs
node evaluate.mjs
```
