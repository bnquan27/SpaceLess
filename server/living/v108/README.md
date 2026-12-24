# Living Chat V10.8 · thử nghiệm Clef

**Giữ nguyên phiên bản đang chạy.** Worker và Durable Object V10.8 có tên riêng. Cấu hình mặc định disabled. Không có thao tác triển khai, đổi lưu lượng hoặc cập nhật trọng số của V10.7.

## Đường xử lý

- Worker xác thực người gửi bằng bootstrap, yêu cầu đồng thuận của phòng, loại tin sửa, chuyển tiếp, tệp đính kèm và tin trước lúc đồng thuận. Mỗi lần đọc tối đa 15 lượt trước tin mới. ID người nói và chủ dòng được ánh xạ thành me, p1, p2 theo yêu cầu. Văn bản vẫn có thể chứa thông tin cá nhân. Chỉ dùng hội thoại tổng hợp khi thử.
- decide.mjs gửi một lần cho `@cf/cloudflare/clef-flash` hoặc `@cf/cloudflare/clef-2`. Năm câu hỏi gồm thao tác, yêu cầu trực tiếp, trường, thẻ và đích. Không chạy BGE-M3 trước Clef. Mã kiểm tra tên lựa chọn và xác suất, không nhận quyền hoặc ID người dùng từ dự đoán. Khóa theo ID model, nhà cung cấp có thể cập nhật trọng số phía máy chủ.
- policy.mjs quyết định bỏ qua, gợi ý riêng, tạo nháp, cập nhật hoặc xác nhận. Trích trường sau khi có hành động bằng bộ trích cũ gồm mẫu chuỗi, nhận diện đoạn văn bản và xử lý lịch. Dùng câu ngay trước khi có tham chiếu giờ, tiền hoặc ly. Thẻ đã đăng trong lịch sử là ngữ cảnh chỉ đọc. Có một thẻ đang sửa, không ghi vào thẻ khác.
- Dòng thuộc người khác và thẻ bị khóa không được sửa tự động. Hủy, xóa dòng, giảm về 0 và sửa tiền có cờ settled yêu cầu xác nhận. Cờ settled có trong fixture. Nút Chốt hiện dùng locked nên chặn chỉnh sửa hoàn toàn. Kiểm tra tài khoản, revision, epoch, hạn và ID câu hỏi. Hoàn tác một bước trong 120 giây khi chưa có sửa đổi tiếp theo. Không có lịch sử hoàn tác vô hạn.
- GPUI hiển thị Bản nháp, Bỏ thẻ, Hoàn tác và hỗ trợ xác nhận tiếp sau lựa chọn riêng. Bản dựng chỉ chọn host thử nghiệm khi có biến SPACELESS_LIVING_V108 lúc biên dịch. Cần cấu hình CLEF_MODEL bằng flash hoặc clef2 để dùng trên Worker riêng. Không cấu hình biến đó trên bản phát hành mặc định.

## Đối chứng

Khóa bộ sinh và câu hỏi ở fc2dfac, khóa chính sách, ngưỡng, dữ liệu validation và mã chấm tại 2739a6e. Mỗi ca gồm 10 lượt trước tin cuối. Bộ validation 80 ca, test 400 ca gồm 40 họ mẫu, mỗi họ 10 biến thể. Nhãn do kịch bản quy định. Các tập dùng chung cấu trúc câu, gồm cả lượt nền trung tính, nên kết quả có thể lạc quan và các ca không hoàn toàn độc lập. Chưa có người dùng thật.

calibrate.mjs chọn mốc theo từng model và hành động trên validation, tối đa hóa số ca phù hợp trong nhóm dự đoán. Điểm là giá trị nhỏ nhất của xác suất yêu cầu và thao tác, thêm trường và thẻ khi cập nhật. Có điều kiện riêng cho quyền và câu hỏi xác nhận. Cỡ mẫu nhỏ, không dùng các ngưỡng này làm bảo đảm về xác suất đúng.

## Đính chính sau kiểm toán

Bảng dưới đã sửa 4 ca địa điểm mỗi hệ thống V10.7 và Clef 2. Tệp summary.json gốc vẫn giữ nguyên để tái lập. Xem [kiểm toán](../v108.1/audit.json) và [thử nghiệm kế tiếp](../v108.1/README.md). Clef 2 ghi sai địa điểm ở 6/10 ca. Bộ chấm cũ bỏ sót 4 tên đúng do phụ thuộc viết hoa.

Đơn vị so sánh chính là họ câu. Đảo dấu theo 40 họ cho chênh lệch đúng nhóm và hành động +6,25 điểm phần trăm, p hai phía 0,294, khoảng bootstrap 95% [−4,25, +17,25]. Clef 2 thắng 16 họ, thua 15, hòa 9. Bỏ họ sửa tiền đã chốt, chênh lệch còn 15/390, khoảng 3,85 điểm. Quy tắc xác nhận tiền đã chốt khác nhau giữa hai hệ thống. Chưa thể tách hiệu ứng model từ phép so sánh này.

Theo rà soát của người dùng, 80 câu cuối tái sử dụng mẫu validation và chỉ 4 họ cần lượt trước. Có 176/188 ca Flash bỏ sót nằm dưới cổng 0,5. Cổng này chưa được hiệu chỉnh ở V10.8. Không đủ căn cứ kết luận về năng lực tiếng Việt của Flash. Các kết quả McNemar từng ca bên dưới chỉ để đối chiếu lịch sử.

## Kết quả

| Chỉ số | V10.7 | Clef-flash | Clef 2 |
|---|---:|---:|---:|
| Đúng nhóm và hành động | 305/400 | 190/400 | 330/400 |
| Đúng thêm các trường có kiểm tra | 298 | 190 | 324 |
| Hẹn ăn | 54/80 | 12/80 | 70/80 |
| Gom món | 89/110 | 41/110 | 77/110 |
| Chia tiền | 37/70 | 2/70 | 56/70 |
| Cần im lặng | 125/140 | 135/140 | 127/140 |
| Ghi khi cần im lặng | 9 | 3 | 9 |
| Ghi khi cần hỏi | 14 | 0 | 0 |
| Ghi sai tổng hợp | 32 | 3 | 15 |
| Bỏ sót | 30 | 188 | 39 |
| Hỏi thừa | 40 | 19 | 22 |
| Đổi dòng của tài khoản khác | 0 | 0 | 0 |

McNemar chính xác hai phía trên từng cặp. Clef 2 thắng V10.7 ở 65 ca, thua 40, p = 0,01874. Clef-flash thắng 21, thua 136, p ≈ 8,10 × 10⁻²². Clef 2 thắng Clef-flash 159, thua 19, p ≈ 1,03 × 10⁻²⁸. Các p chưa chỉnh đa kiểm định. Mốc Bonferroni cho 3 so sánh ở mức 5% là 0,0167. Kết quả giữa Clef 2 và V10.7 chưa vượt mốc này.

Đúng nhóm và hành động chỉ xét bước đầu. Ghi sai tổng hợp gồm ghi khi phải im lặng hoặc phải hỏi, ghi sai nhóm, đích hoặc giá trị thuộc các trường có kiểm tra. Kiểm tra bổ sung không bao phủ mọi trường tạo mới hoặc nội dung câu hỏi. Bộ chấm địa điểm dùng cách khớp tên đơn giản có thể đánh trượt tên viết thường. Chính sách UX thay đổi giữa các bản, chẳng hạn gợi ý và xác nhận được tính là hỏi. Không suy ra ưu thế riêng của model từ điểm toàn hệ thống.

## Hai thử nghiệm bổ sung

- Gọi `@cf/meta/llama-3.1-8b-instruct` bằng JSON schema, API báo model `@cf/meta/llama-3.1-8b-fast-v2`. Kết quả 202/400, bỏ sót 186, hỏi thừa 4, ghi khi cần im lặng 6. Đây là phép thử ngoại tuyến với lựa chọn rời rạc được mã hóa one-hot để chạy cùng điều kiện an toàn. Các giá trị 0 và 1 không phải độ tin cậy đã hiệu chỉnh.
- Phương án B ở fallback-worker.mjs dùng V10.7 và hiệu chỉnh đơn điệu trên các quyết định ghi ở validation, chia theo loại thao tác và thẻ. Ngưỡng thử 0,8, thấp hơn thì gợi ý riêng. Giữ thẻ nháp, nút Bỏ và luồng xác nhận cũ. B không dùng endpoint Hoàn tác của Clef. Đạt 281/400, bỏ sót 30, hỏi thừa 77, ghi khi cần im lặng 8, ghi khi phải hỏi 2. Validation ít mẫu khiến ước lượng dễ dao động. Không dùng bản B làm mặc định.
- Các thử nghiệm bổ sung được thực hiện sau so sánh chính và có tính thăm dò. Chưa chọn thay thế V10.7. Cần kiểm tra lại với tập độc lập, đặc biệt thao tác sửa ly theo lượt trước, tên riêng và câu phủ định.

## Thời gian và chi phí

| Lượt gọi AI | p50 (ms) | p95 (ms) |
|---|---:|---:|
| BGE-M3 cho V10.7 | 1471 | 2906 |
| Clef-flash | 740 | 1638 |
| Clef 2 | 612 | 1122 |
| Llama JSON | 1012 | 1571 |

Mỗi dãy gồm 400 lần gọi bằng Cloudflare connector. Đo thời gian HTTP ở phía connector, theo lô đồng thời, có cả thời gian truyền vector với BGE. Không đo toàn bộ luồng GPUI, không khẳng định đây là p50/p95 tại Việt Nam. Máy cục bộ có loc=VN và colo=HKG nhưng Wrangler thiếu thông tin xác thực để mở phiên AI. measure.mjs chạy tuần tự từ máy thực, xoay thứ tự ba model và ghi thời gian vào local-*.jsonl khi có CLOUDFLARE_ACCOUNT_ID và CLOUDFLARE_API_TOKEN có quyền Workers AI. Lệnh này phát sinh lượt gọi tính phí, không nằm trong phát lại ngoại tuyến.

Cả hai Clef báo 409.427 token đầu vào cho 400 ca mỗi model. Theo giá [Clef-flash](https://developers.cloudflare.com/workers-ai/models/clef-flash/) và [Clef 2](https://developers.cloudflare.com/workers-ai/models/clef-2/), tương ứng khoảng 0,0156 USD và 0,0983 USD cho 400 ca. Nếu độ dài tương tự, một triệu tin khoảng 38,90 USD và 245,66 USD trước hạn mức miễn phí và các chi phí khác. Chưa tính validation, thử nghiệm khác, lưu trữ hay Worker.

## Tái lập

Node 24 từ thư mục này, có các tài sản cũ trong ../target như V10.7. compare.mjs tạo thư mục riêng dưới ../target và dùng bản sao consent.rs của commit 617603c đóng gói trong ../v108.1 để xác minh chuỗi khóa cũ, vì GPUI của V10.8 đã thay đổi. Không cần đổi nhánh. Các file test-*.json lưu lựa chọn, xác suất lựa chọn, thời gian và token từ API. Chỉ số local trong results.jsonl là thời gian phát lại và thay đổi giữa các lần chạy.

```sh
node --test verify.mjs
node compare.mjs
node small-compare.mjs
node fallback-compare.mjs
npx wrangler@4.172.1 deploy --dry-run --outdir ../target/dist108
```

Không áp dụng kết quả này cho phòng thật khi chưa có thử nghiệm với người đồng ý. Giữ phiên bản cũ, không đổi host mặc định.
