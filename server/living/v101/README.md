# Living Chat V10.1 · Kế hoạch và biên bản kiểm thử

**Quyết định giữ V10 trên staging.** Bản thử nghiệm V10.1 chưa đạt yêu cầu. Worker mặc định vẫn dùng bộ phân loại cũ. Mã mới nằm trên nhánh `bnquan27/living-chat`. Không triển khai production, không hợp nhất vào nhánh chính.

## Năm hướng triển khai

1. **Trạng thái thẻ.** Worker kiểm tra đồng ý và phiên bản trước khi suy luận. `attach` lấy trạng thái thẻ hiện hành, tạo ID theo vị trí và mã hóa loại thẻ, trạng thái khóa, quyền sở hữu, tham gia, số món của người gửi, số tên trùng, sự hiện diện của các trường và quan hệ người gửi. BGE-M3 nhận nội dung và nhãn loại thẻ. ID tài khoản và danh sách món không được nối vào văn bản gửi đi. Đầu vào dùng 1.024 chiều embedding, 9 logit của V8-B có lịch sử và 22 đặc trưng. Các cờ có giờ, tiền hoặc địa điểm chưa biểu diễn giá trị cụ thể. Liên kết reply tới thẻ trong lịch sử chưa được ánh xạ sang mục của thẻ chung.
2. **Data Augmentation và huấn luyện.** Dùng câu gốc, diễn đạt lại thủ công, trạng thái đối lập, lỗi gõ, bỏ dấu, viết tắt, phủ định, câu dễ nhầm và các lỗi phát triển trước đây. Giữ V8-B cố định, huấn luyện lại các lớp dự đoán nhóm, hành động, trường và kiểu tham chiếu. Thử B có tín hiệu từ vựng và hai nhiệm vụ, C có bốn nhiệm vụ, D bỏ 41 đặc trưng từ vựng của V10. Mỗi cấu hình chạy ba seed 2731, 4217, 9103 trong 10 epoch. Chọn trong D theo số đúng cộng điểm chọn đích trừ năm lần số dự đoán ghi nhầm, rồi hiệu chỉnh nhiệt độ theo từng đầu trên validation. Chọn D-2731 vì mục tiêu bỏ đặc trưng regex, dù C-4217 đạt số cặp đúng cao hơn trên validation. [Kết quả từng lần](training.json).
3. **Giảm luật hiểu ý định.** Nhánh thử nghiệm dùng trực tiếp phân bố dự đoán, bỏ bước ghi đè nhãn của router cũ và tắt Llama trích món. Còn dùng mã xử lý lệnh đóng/hủy, đối chiếu tên, thứ tự, định dạng, tiền, số lượng và cập nhật trường. Chưa chứng minh giảm 80% số lần luật ghi đè bằng bộ đếm riêng. Không thể quy toàn bộ chênh lệch điểm cho regex.
4. **Nhiều món và hỏi riêng.** Hỗ trợ thứ tự, hai món đầu, tên và chỉnh số lượng. Kiểm tra cả nhóm trước khi ghi. Xóa toàn bộ phần của người gửi phải xác nhận. GPUI nhận tên, số thứ tự, “cái thứ hai ấy” và nút chọn. Người khác không thể trả lời thay. Chưa hỗ trợ mọi cách diễn đạt tự do. Ngưỡng ghi thông thường 0,95 và chi phí 0,97. Một số thao tác yêu cầu độ tin cậy trường và đích từ 0,85. Nhiều cập nhật dưới ngưỡng bị bỏ qua mà chưa có câu hỏi riêng thích hợp.
5. **Nghiệm thu độc lập.** Đóng băng [bản chạy](frozen.json), tạo bộ mới, gán nhãn rồi khóa [dữ liệu và công cụ chấm](evaluation-lock.json). Kiểm tra bằng Worker cục bộ với API và kho trạng thái mô phỏng, BGE-M3 thật lưu ở FP16 cho mọi cấu hình, cùng năm phản hồi Llama của V10 đã lưu. Kiểm tra nhiều tài khoản cục bộ, đóng gói thử và so sánh nhánh. Chỉ deploy staging và chạy GPUI trực tiếp sau khi đạt yêu cầu. Hoãn vòng người thật cho tới khi có nhóm đồng ý, chỉ giữ thống kê và lỗi cho phép chia sẻ.

## Cách sinh dữ liệu

- Phân chia theo câu nguồn trước khi thêm lỗi gõ và thay trạng thái. Kiểm tra không lặp nguyên câu cuối giữa train, validation và tập khó. Các tập vẫn dùng chung loại tình huống và mẫu lịch sử. Cùng một seed tái hiện cùng lịch lấy mẫu.
- Kho huấn luyện có 34.200 tổ hợp, 1.604 câu cuối. Trong 24.000 lượt mỗi epoch có 7.200 câu gốc gồm 1.600 lượt từ bộ cũ, 4.800 diễn đạt lại, 4.800 thay trạng thái, 2.400 nhiễu, 3.600 câu dễ nhầm gồm 800 lượt từ bộ cũ và 1.200 lượt hồi quy. Phần lấy từ kho cũ trộn cả nhãn hành động và chat thường. Mẫu trạng thái và nhiễu được lấy lại từ kho sinh sẵn theo epoch. Không gọi AI sinh lại mỗi epoch. Chưa có quy trình tự khai thác lỗi trực tuyến.
- Validation 3.000 và tập khó 2.000 chỉ có 28 câu cuối riêng mỗi tập. Không coi các biến thể là quan sát độc lập. Các chỉ số huấn luyện chỉ dùng để chọn cấu hình và kiểm tra chuyển đổi mô hình.
- Bộ mới có 400 câu cuối riêng biệt không trùng tập phát triển sau chuẩn hóa. Có 200 phòng trống và 200 phòng có thẻ. Hai lượt đầu được ghép từ 20 × 20 câu dẫn chung. Người gửi và thẻ được mô phỏng. Bộ này đánh giá câu cuối và ảnh hưởng của trạng thái tốt hơn khả năng theo dõi hội thoại dài. Không suy rộng thành tỷ lệ ở người dùng thật. Không tái sử dụng làm holdout sau khi dùng lỗi để phát triển.
- Hai subagent độc lập `holdout_a101` và `holdout_b101` cùng họ mô hình, không thấy dự đoán. [A](a101.txt) và [B](b101.txt) đồng thuận 400/400, Cohen’s κ = 1. Nhãn gồm nhóm, hành động, trường cập nhật và đích khi liên quan. Giá trị chi tiết lấy từ câu trong kiểm tra bổ sung, không được hai bên gán độc lập.

## Kết quả đã khóa

| Cấu hình | Đúng nhóm | Đúng cả nhóm và hành động | Trống | Có thẻ | Dự đoán ghi hoặc ghi nhầm / 100 | Hỏi đúng / 13 |
|---|---:|---:|---:|---:|---:|---:|
| V8-B thuần | 340 | 259 | 184 | 75 | 4 | 11 |
| Luật thuần | 277 | 277 | 143 | 134 | 16 | 1 |
| Worker V10 | 295 | 295 | 161 | 134 | 19 | 1 |
| A, bộ phân loại V10 có trạng thái | 342 | 204 | 153 | 51 | 10 | 7 |
| V10.1 trước khi kiểm tra hành động | 385 | 383 | 194 | 189 | 11 | 12 |
| Worker V10.1 | 307 | 259 | 149 | 110 | 2 | 7 |

Mạng nền và bộ phân loại chỉ dự đoán. Luật và hai Worker được chấm qua hành động thực hiện trong mô phỏng. V8-B và V10 nhận dữ liệu theo đường chạy cũ. A và V10.1 có thẻ hiện hành. Điểm đúng cặp không yêu cầu trích đúng mọi trường.

- Worker V10.1 đạt 55/100 hẹn ăn, 55/100 gom món, 54/100 chia tiền và 95/100 chat thường. So với V10, giảm 36 ca đúng và giảm 17 lần ghi nhầm trong chat thường.
- Từ mô hình tới Worker mất 131 dự đoán đúng, khôi phục 7. Trong 131 ca mất, 94 có độ tin cậy dưới 0,95. Chưa thể kết luận chỉ cần hạ ngưỡng vì mô hình thuần vẫn dự đoán ghi trên 11 câu thường.
- Worker tạo đúng cặp 104/150, cập nhật 53/137. Kiểm tra trường bổ sung đạt 49/137. Ca 38 thêm dòng thay vì tăng số lượng. Ca 300 và 315 đổi tiêu đề nhưng không đặt địa điểm, ca 301 không rút người tham gia. Ca 42 và 384 tạo hẹn từ hội thoại thông thường. Không thấy sửa dòng của người khác hoặc ghi vào 13 ca cần hỏi. Chỉ 8/17 ca chỉnh món cụ thể đúng đích.
- Kiểm tra trường bổ sung trên cập nhật chỉ đối chiếu trường chính. Chưa kiểm tra hết ngày, phần phụ, tên món, tổng tiền khi tạo và các thay đổi ngoài ý muốn. Xem [dữ liệu từng ca](results.jsonl), [tổng hợp](summary.json) và [điều kiện phát hành](gate.json).

## Tái lập

Dùng Node 24, Python với NumPy và PyTorch CPU 2.12, Rust wasm32-unknown-unknown. Chạy từ thư mục này. Cần tài sản V10 trong `../target` theo [hướng dẫn cũ](../README.md), cache `blind.bin` và `routing-vectors.bin` từ hai vòng đánh giá cũ. Các tệp target do máy phát triển giữ, không đưa vào Git. Chạy lại trong bản sao khi cần giữ bằng chứng gốc.

```sh
node data.mjs
PYTHONPATH=../../../tools/living/target/bench-site python train.py
rustc --edition=2021 --crate-type=cdylib -O -C panic=abort -C strip=symbols --target wasm32-unknown-unknown heads.rs -o ../target/heads101.wasm
node parity.mjs
node freeze.mjs
node --test ../verify.mjs verify.mjs
node --experimental-vm-modules evaluate.mjs
node gate.mjs
```

`gate.mjs` trả mã 1 nếu không đạt. Không tạo lại khóa để bỏ qua sai khác. Dùng commit `538c9c0` khi chạy lại audit400 cũ vì nó kiểm tra mã V10 nguyên bản.

## Kiểm chứng và công việc tiếp theo

- Python và WASM trùng nhãn của bốn đầu trên 2.000/2.000 ca. Worker 58 kiểm thử đạt, gồm ba tài khoản mô phỏng với ca 245 và 186, kiểm tra từ chối trả lời thay, lựa chọn ngoài phạm vi, phát lại và rút đồng ý. Desktop QA 134 đạt, 4 bỏ qua. Wrangler dry-run 2.500,09 KiB, gzip 2.253,81 KiB. Chưa có số CPU và độ trễ staging của bản mới.
- So sánh ba chiều sau chuẩn hóa xuống dòng với thay đổi chưa commit ở checkout chính. `desktop/src/workspace/chat/plan.rs` xung đột giữa xử lý phản hồi và bộ nhớ đệm. Hàm `show` của nhánh hiện tại nhận thêm cờ jumping, cần cập nhật lời gọi QA trong `living.rs` trước khi hợp nhất.
- Vòng sau cần ưu tiên hiệu chỉnh khả năng từ chối theo loại hành động trên tập phát triển đa dạng hơn, xác nhận riêng những cập nhật chưa chắc chắn, kiểm chứng trường thực sự đổi trước khi ghi, sau đó khóa lại và chấm trên hội thoại mới. Không dùng điểm của bộ này làm nghiệm thu lần sau.
