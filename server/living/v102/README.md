# Living Chat V10.2 · Báo cáo so sánh trên 400 ca mới

**Chưa đạt điều kiện phát hành.** V10.2 thực hiện đúng nhóm và hành động trong 347/400 ca (86,75%). So với V10, có 85 ca chuyển từ sai sang đúng và 32 ca từ đúng sang sai. So với V10.1, hai con số là 116 và 8. Không triển khai lên staging hoặc hợp nhất nhánh.

## Thay đổi trước khi khóa

1. [Hiệu chỉnh](calibrate.mjs) chín ngưỡng trên 400 ca V10.1 cũ với chi phí phạt ghi nhầm cao hơn bỏ lỡ. Điểm hành động là trung bình nhân của dự đoán nhóm và thao tác. Độ chắc chắn về món đích chỉ dùng khi cần chọn món. [Bảng ngưỡng](calibration.json) từ 0,72 đến 0,95. Nhóm xóa chỉ có một mẫu hiệu chỉnh nên luôn yêu cầu người dùng chọn hoặc xác nhận. Các ngưỡng này là điểm quyết định, không phải xác suất đúng đã được xác nhận trên người dùng thật.
2. [Bộ trích trường](slots.mjs) dùng mạng gán nhãn từng từ để tìm đoạn tên món hoặc nơi hẹn nguyên văn. Huấn luyện bằng [9.690 mẫu tổng hợp](train.py). Giữ bộ phân tích định dạng cho tiền, số người, ngày giờ và số lượng. Vẫn có thể trích thiếu từ. Bộ nhận diện dùng V8-B và các đầu V10.1 cố định, thêm [bộ phân loại tuyến tính](intent.py) trên embedding học từ hai bộ 400 cũ để nhận biết chat thường và bổ trợ trường cần sửa. Không huấn luyện lại toàn bộ transformer.
3. [Xử lý quyết định](decision.mjs) kiểm tra chủ sở hữu, phiên bản, thời hạn, giá trị và thông tin còn thiếu. Giữ regex với định dạng, lệnh đóng/hủy và một số tín hiệu tăng giảm, không gọi lại router regex V10 để phân loại ý định. Vẫn dùng lại bộ lập lịch của thẻ hẹn.
4. Hộp hỏi riêng GPUI hỗ trợ lựa chọn món, xác nhận và bổ sung giá trị. Trả lời chỉ đi qua resolve, giá trị xác nhận sẽ hiện trên thẻ chung. Khi chưa có thẻ, hộp hỏi có thể hiện trước lúc tạo. Chỉ người được hỏi được trả lời trong 120 giây. Kiểm tra lại quyền và phiên bản trước khi ghi. Mới kiểm thử giao diện qua build/test desktop, chưa thao tác trực tiếp GPUI trên staging.

## Phương pháp

- V10 từ `65f2be5`, V10.1 từ `23e7955`, V10.2 từ `cb1db58`. [Khôi phục hai bản cũ](baselines.mjs) vào target từ Git và xác minh mã băm trước mỗi lần chấm. [Khóa bản chạy](frozen.json) trước khi tạo bộ mới. Không thay luật, ngưỡng, mô hình hay nhãn trong vòng đo.
- [400 hội thoại tiếng Việt tổng hợp](cases.jsonl), ba lượt mỗi ca, 100 ca mỗi nhóm, 200 phòng trống và 200 có thẻ. Câu cuối khác nhau sau chuẩn hóa, không trùng bộ phát triển V10.1, hai bộ 400 cũ, cross, tập món và các bộ blind V8/V9/V10 đã đối chiếu. Hai lượt đầu ghép 20 × 20 câu dẫn chung, mỗi cặp một lần. Các mẫu chia sẻ cách diễn đạt, loại trạng thái và tỷ lệ nhóm với bộ cũ. Không đại diện cho 400 phiên thực tế độc lập, không đánh giá tốt tham chiếu dài, nhiều thẻ hoặc chuyển chủ đề phức tạp.
- M là hẹn đang tham gia, MJ là chưa tham gia. O có hai dòng cá nhân Trà đào và Matcha, mỗi dòng size M số lượng 2, và Cacao của người khác. O0 chỉ có Cacao của người khác. E là 500k cho 6 người. Người gửi cuối là chủ thẻ. Hai subagent cùng họ mô hình `v102_blind_a` và `v102_blind_b` chỉ đọc hội thoại và quy ước. [A](a102.txt) và [B](b102.txt) khớp 400/400, Cohen’s κ = 1. Nhãn có nhóm, thao tác, trường cập nhật và đích liên quan. Không có người thật thẩm định.
- [Khóa tập chấm](evaluation.json) trước khi chạy. Cùng tin nhắn, thẻ và thời điểm cho ba Worker. Gọi handle cục bộ, mô phỏng API và lưu trữ. Dùng embedding BGE-M3 thật lưu FP16 cho ba bản, [9 phản hồi trích món](answers.json) từ Llama cho V10. Đo hành vi Worker, không so sánh riêng điểm mô hình. Hai lần chạy trùng SHA-256 cả [chi tiết](results.jsonl) và [tổng hợp](summary.json).

## Kết quả

| Chỉ số | V10 | V10.1 | V10.2 |
|---|---:|---:|---:|
| Đúng nhóm / 400 | 296 | 295 | 383 |
| Đúng nhóm và hành động / 400 | 294 | 239 | 347 |
| Hẹn ăn / 100 | 64 | 51 | 87 |
| Gom món / 100 | 55 | 42 | 85 |
| Chia tiền / 100 | 88 | 50 | 85 |
| Chat thường / 100 | 87 | 96 | 90 |
| Phòng trống / 200 | 162 | 142 | 182 |
| Có thẻ / 200 | 132 | 97 | 165 |
| Cập nhật đúng cặp / 137 | 84 | 39 | 106 |
| Qua kiểm tra trường tự động / 137 | 73 | 37 | 105 |
| Hỏi đúng / 13 | 2 | 8 | 13 |
| Hỏi thêm ngoài nhãn | 0 | 60 | 44 |
| Ghi nhầm trên 100 lượt thường | 13 | 0 | 2 |
| Ghi khi cần hỏi | 2 | 0 | 0 |
| Sai đích khi ghi vào ca sửa món có đích | 4 | 2 | 0 |
| Thay đổi dòng của người khác | 0 | 0 | 0 |

44/53 lỗi V10.2 là hỏi thêm (36 yêu cầu rõ và 8 câu thường), 7 bỏ qua, 2 tạo hẹn từ câu đi chung xe và chuyện ăn ốc trong quá khứ (200, 379). Chia tiền giảm 3 ca so với V10. Không đạt mục tiêu 92% tổng, 90% mỗi nhóm và tối đa 1 lần ghi nhầm trên 100 câu thường.

### Kiểm tra sâu sau khi chấm

Điểm theo cặp không bảo đảm đúng tất cả giá trị. Bộ kiểm tra trường chỉ kiểm tra một phần, chấp nhận tên món là chuỗi con, không kiểm tra toàn bộ ngày, định lượng và ghi chú. Ví dụ ca 175 bị rút “bò lúc lắc” thành “bò”, ca 376 mất “mạch”, ca 387 thiếu “mắm”. Ngược lại ca 181 ghi đúng 11:55 sáng ở V10 và V10.2 nhưng bị bộ kiểm tra đọc nhầm vì có chữ “tối” trong “thay vì tối”. Giữ nguyên kết quả chấm đã khóa.

[Thử trả lời sau khi hỏi](followup.json) trên 13 ca bằng tài khoản mô phỏng, chọn dòng 2 hoặc xác nhận xóa toàn bộ phần cá nhân. Cả 13 chặn trả lời thay, từ chối phát lại và giữ nguyên dòng của người khác. Bộ kiểm tra bổ sung báo sai ca 92 vì chữ S đầu “Sửa” khớp biểu thức nhận size dù đã ghi đúng XL. **Ca 221 là lỗi thật**. Khi người dùng yêu cầu bỏ một ly và chọn Matcha, hệ thống xóa cả dòng hai ly. Kiểm tra thủ công cho 12/13 kết quả đúng sau trả lời. Không thay đổi số điểm hỏi đúng ở lượt đầu. Cần sửa trước phát hành và chấm vòng sau bằng dữ liệu mới.

## Tái lập

Cần Git có đủ lịch sử, Node 24 và tài sản V10 cùng heads101.wasm trong ../target theo [V10.1](../v101/README.md). Tệp tạo tự động trong target không commit. Các lệnh sau chạy từ thư mục này, dùng cache, không cần gọi AI trực tuyến. Chạy các bài kiểm thử lịch sử V10.1 cần checkout đúng commit tương ứng do dịch vụ dùng chung đã thay đổi.

```sh
node lock.mjs
node baselines.mjs
node --test verify.mjs
node evaluate.mjs
node followup.mjs
```

Kiểm thử phát triển gồm 58 bài Worker cũ và 8 bài V10.2 đạt, 134 bài desktop QA đạt và 4 bỏ qua. Wrangler dry-run thành công, gzip 2.371,42 KiB. Khi muốn huấn luyện thử lại, dùng bản sao tách biệt và PyTorch CPU để chạy train.py và intent.py rồi node calibrate.mjs. Không ghi đè khóa nghiệm thu.
