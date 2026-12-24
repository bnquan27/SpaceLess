# Living Chat V10.3 · Kết quả trên 400 hội thoại mới

V10.3 đạt 368/400 cặp ý định và hành động, tăng 34 ca so với V10.2. Trong 51 ca V10.2 hỏi thừa, V10.3 xử lý đúng 39, vẫn hỏi 11 và bỏ qua 1. Tỷ lệ chung đạt 92%, nhưng hẹn ăn và gom món vẫn dưới 90%. Chưa đề xuất phát hành.

## Thay đổi

- Dùng thêm [bộ phân loại tuyến tính](train.py) trên embedding BGE-M3 của 1.200 ca phát triển cũ (audit400, V10.1 và V10.2) để kiểm tra lại nhóm và trường. Giữ nguyên mạng nền. Chỉ bỏ bước xác nhận khi tín hiệu ủng hộ hành động đủ rõ, vẫn yêu cầu xác nhận xóa dòng và xóa toàn bộ. V10.2 không bị sửa.
- [Trích tên](extract.mjs) bằng cách kết hợp đoạn từ mô hình V10.2 với ranh giới của cụm đặt món, tách tiền tố, số lượng, size, ghi chú và lời nhờ. Giữ tên dài theo nguyên văn, không dùng danh sách món trong bộ nghiệm thu.
- [Xử lý số lượng](decision.mjs) phân biệt bỏ một phần và bỏ cả dòng. Kiểm tra chủ sở hữu, số lượng, trạng thái khóa và phiên bản khi trả lời. Nếu giảm hết phần còn lại, yêu cầu xác nhận hoặc lựa chọn riêng có cảnh báo. Không giảm xuống số âm.
- [14 kiểm thử](verify.mjs) đạt, gồm phát lại ca 221 của V10.2. Các bộ kiểm thử Worker trước đó đạt 58 và 8 ca. Wrangler dry-run 2.925,76 KiB, gzip 2.425,46 KiB. Chưa deploy, chưa chạy GPUI trực tiếp hay hợp nhất nhánh.

## Quy trình

Đối chứng V10.2 tại `47531df`, ứng viên V10.3 tại `4b4f336`. [Khóa mã và trọng số](frozen.json) trước khi tạo [400 ca](cases.jsonl). Kiểm tra lại cả khóa V10.2. Không sửa luật, mô hình hay ngưỡng trong khi chấm. Hai subagent cùng họ mô hình `blind103a` và `blind103b` chỉ xem hội thoại và hướng dẫn nhãn, không xem dự đoán. [A](a103.txt) và [B](b103.txt) đồng thuận 400/400 cả nhãn chi tiết, κ = 1. [Khóa đề, nhãn, cache và mã chấm](evaluation.json) trước lần chạy đầu tiên.

Bốn nhóm 100 ca, 200 phòng chưa có thẻ và 200 phòng có thẻ. Chủ thẻ là người gửi cuối, hẹn đang mở 18h ngày mai, bill 500k cho 6 người. Đơn O có hai dòng của mình (Bạc xỉu, Trà sen, mỗi dòng 2 ly M) và một dòng Latte của người khác. O0 không có món của mình. Có 30 câu thêm món, 20 câu thay đổi số lượng, 8 câu xác nhận xóa dòng hoặc toàn bộ. Bộ này chủ đích tập trung vào các lỗi đơn hàng.

400 câu cuối khác nhau và không trùng sau chuẩn hóa với dữ liệu phát triển V10.1, V10.2, audit400, blind, cross, các bộ meals và blind V8–V10 đã kiểm tra. Hai lượt dẫn ghép 20 × 20 câu nền, mỗi cặp dùng một lần. Hội thoại tổng hợp có cấu trúc và cách diễn đạt liên quan dữ liệu cũ, không phải 400 phiên thực tế độc lập. Dùng cùng vector BGE-M3 thật lưu FP16, thời điểm, quyền và dữ liệu cho cả hai Worker. API và kho trạng thái mô phỏng cục bộ. Hai lần chạy ra cùng SHA-256 cho [chi tiết](results.jsonl) và [tổng hợp](summary.json).

| Chỉ số | V10.2 | V10.3 |
|---|---:|---:|
| Đúng nhóm | 376/400 | 378/400 |
| Đúng nhóm và hành động | 334/400 | 368/400 |
| Hẹn ăn | 91/100 | 87/100 |
| Gom món | 72/100 | 88/100 |
| Chia tiền | 81/100 | 95/100 |
| Chat thường | 90/100 | 98/100 |
| Chưa có thẻ | 182/200 | 192/200 |
| Có thẻ | 152/200 | 176/200 |
| Hỏi thừa | 51 | 11 |
| Bỏ qua yêu cầu | 14 | 20 |
| Hỏi đúng khi cần | 18/20 | 19/20 |
| Đúng sau trả lời riêng | 12/20 | 19/20 |
| Ghi đúng tên món đầy đủ | 5/30 | 26/30 |
| Đúng yêu cầu thay số lượng | 8/20 | 19/20 |
| Ghi sai số lượng trong 20 ca | 3 | 0 |
| Xóa đúng sau xác nhận | 4/8 | 7/8 |
| Ghi nhầm khi chat thường | 1 | 1 |
| Tác động dòng của người khác | 0 | 0 |

Đúng cặp không chứng minh đúng toàn bộ trường. Tên món được đối chiếu đầy đủ sau chuẩn hóa chữ hoa và khoảng trắng. Đo riêng hàm trích tên khi gọi trực tiếp đạt 5/30 và 30/30. Qua Worker, V10.3 không thêm món ở 7, 29, 245, 396. Cả 26 tên đã ghi đều khớp. Khi cần hỏi, chọn dòng thứ hai hoặc xác nhận yêu cầu xóa rồi kiểm tra số lượng, size, dòng khác, chặn người khác trả lời và chặn phát lại. Không kiểm tra toàn bộ giá trị của thẻ hẹn và chi phí.

## Lỗi còn lại

- Ca 40 bị bỏ qua khi yêu cầu trừ một ly khỏi phần mình. Ca 30 không hỏi xác nhận khi người dùng yêu cầu rút toàn bộ.
- Ca 116, cả hai giám khảo hiểu “hai ly đầu” là hai ly thuộc dòng đầu. Cả hai Worker sửa cả hai dòng sang XL. Điểm cặp vẫn tính đúng hành động cập nhật, kiểm tra đích bổ sung phát hiện sai.
- Ca 33 tạo nhầm hẹn ăn từ câu kể về đưa mẹ đi sinh nhật. Khả năng xử lý rút khỏi hẹn giảm từ 8/10 xuống 2/10. Từ “khỏi” bị coi là phủ định trong sáu yêu cầu rút tên và ca 40. Chưa sửa các lỗi này sau khi khóa.
- Chưa đạt 90% từng nhóm, 90% phòng có thẻ hoặc yêu cầu không sửa sai đích. Cần một bộ mới nếu dùng các lỗi này để phát triển tiếp.

## Tái lập

Node 24 từ thư mục này, cần tài sản V10 và heads101.wasm trong ../target như [V10.1](../v101/README.md). Dùng trọng số và cache đã lưu, không cần gọi dịch vụ trực tuyến. Không dùng --freeze hoặc --seal để chạy lại.

```sh
node lock.mjs
node --test verify.mjs
node evaluate.mjs
```

Chỉ dùng development.mjs và train.py để phát triển trên bản sao. Điểm 381/400 trên bộ V10.2 đã dùng huấn luyện không phải kết quả nghiệm thu.
