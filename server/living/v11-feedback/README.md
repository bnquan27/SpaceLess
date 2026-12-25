# Living Chat V11 · phản hồi riêng

## Kiến trúc

GPUI gửi yêu cầu tới Worker Living Chat. Durable Object kiểm tra thành viên, đồng ý của cả phòng và hạn mức. Worker chỉ gọi Llama 3.3 trên Cloudflare Workers AI qua binding AI. Mã kiểm tra giá trị và tin nguồn trước khi trả gợi ý riêng. Trong Shadow, chỉ thao tác tay mới thay đổi thẻ.

Cấu hình duy nhất là LIVING_PROVIDER=llama với binding AI. LIVING_MODEL=disabled tắt AI, shadow bật phản hồi riêng và v11 bật luồng xác nhận. Thiếu binding hoặc sai nhà cung cấp sẽ chặn suy luận. Phòng đã đồng ý với nhà cung cấp khác phải lấy lại đồng ý của mọi thành viên, chỉ xử lý tin mới sau đó. Luật phủ định chỉ dùng cho thống kê và đánh giá ngoại tuyến.

## Đánh giá ngoại tuyến

Khóa mã c52ad7b. Chẩn đoán trên 225 ca đã biết, dùng lại toàn bộ đầu ra trong ../v11-context/answers.json. Không có lượt gọi AI mới. Các số usage trong summary là của lượt chạy cũ. Ba tác giả AI, 75 lịch sử, 3 câu kết mỗi lịch sử. Chỉ 5/75 yêu cầu có số cùng loại ở tin khác theo rà soát của người dùng. Chưa chứng minh chọn đúng nguồn khi có nhiễu.

| Phiên bản | Đúng đầu cuối | Yêu cầu đúng | Hỏi sai trên 150 ca thường |
|---|---:|---:|---:|
| Context | 210/225 | 66/75 | 6 |
| Bộ đọc mới | 217/225 | 73/75 | 6 |
| Mô phỏng chặn phủ định | 221/225 | 73/75 | 2 |

Bộ đọc khôi phục ca 40, 64, 115, 127, 130, 199 và 224. Model trả sai số ở 217, 222 và cả hai bị chặn. Cờ --veto chỉ mô phỏng ẩn câu hỏi ở bước chấm khi có “khoan” hoặc “đừng” trừ “đừng quên”. Chặn ca 8, 51, 96, 162. Còn ca 2 (tự trả phí phà) và 68 (đặt bàn). Quy tắc cũng chặn oan “cộng 30k đi, đừng để sót”. Không bật trên Worker. Không dùng kết quả sau khi đã thấy đáp án để quyết định pilot.

## Tái lập từ thư mục này bằng Node 24

```sh
node --test verify.mjs context.mjs roundtrip.mjs feedback.mjs pilot.mjs consent.mjs
node evaluate.mjs --verify
node evaluate.mjs --veto --verify
```

Bộ sinh độc lập kiểm tra 10.000 tiền viết bằng chữ và 999 số người. Đây là kiểm thử ngữ pháp số, không đo cách diễn đạt tự nhiên.

## Shadow và thẻ thủ công

Mặc định Worker vẫn disabled. Biên dịch GPUI với SPACELESS_LIVING_FEEDBACK=1 để chọn endpoint riêng. Khi cấu hình LIVING_MODEL=shadow và LIVING_PROVIDER=llama, mở bảng Living Chat ở phòng chữ công khai và lấy đồng ý cả phòng. Nhập tổng tiền nguyên đồng từ 1 đến 10¹² (ví dụ 500000, 500.000 hoặc 500k) và số người từ 1 đến 999. Bấm Tạo thẻ chia tiền. Người tạo là người trả tiền. Chỉ người này có thể sửa hai trường khi thẻ còn mở và chưa chốt. Lưu thay đổi kiểm tra phiên bản, có thể hoàn tác cả hai trường cùng lúc.

Nhận câu hỏi đánh giá là lựa chọn riêng. Đúng và Sai ghi một phiếu, Bỏ qua không ghi phiếu. Không thao tác nào trong ba lựa chọn sửa thẻ. Mỗi phòng có một yêu cầu chờ trong 120 giây. Mã tin, băm bằng chứng, phiên bản và mã đăng ký có thể còn trong bản ghi chờ sau khi hết hạn cho tới khi được thay hoặc dọn. Ngừng đánh giá hủy quyền trả lời. Rút đồng ý phòng xóa thẻ chung theo cơ chế cũ.

## Xuất JSON

Gửi POST /rooms/{roomId}/shadow-report?day=YYYY-MM-DD với Authorization Bearer của quản lý hoặc chủ kênh. Không truyền day thì lấy ngày hiện tại ở Asia/Ho_Chi_Minh. Mỗi báo cáo có timeZone. Bộ đếm hạn mức gọi AI vẫn theo UTC. Dữ liệu UTC cũ nằm riêng, không tự phân bổ lại vì thiếu thời điểm từng phiếu. Ví dụ sau dùng biến môi trường, không chép token vào mã nguồn.

```sh
curl -fsS -X POST -H "Authorization: Bearer $TOKEN" "$WORKER/rooms/$ROOM/shadow-report?day=2026-12-23" -o report.json
```

- counts chỉ đếm gợi ý được trả về cho người đã bật đánh giá. Chưa biết họ đã xem hay chưa. Hạn mức suy luận độc lập với thống kê.
- votes đếm phiếu đúng/sai theo thao tác. byVeto nhóm cùng các phiếu theo luật chặn giả định, blocked hoặc passed. Không chặn thực tế. Phiếu sau nửa đêm vẫn tính theo ngày gợi ý nếu còn hiệu lực.
- manualEdits đếm lần lưu sửa hợp lệ của người đăng ký, không tính tạo mới, bấm lưu không thay đổi hay hoàn tác. withoutSuggestion là số lần trong đó có ít nhất một trường bị sửa không khớp trường của gợi ý gần nhất cho cùng đăng ký và phiên bản trong 120 giây trước khi lưu. Sửa hai trường vẫn chỉ tính một lần. So trường, không so giá trị. Không biết người dùng đã nhìn thấy hay chưa. Không suy ra tỷ lệ bỏ sót hoặc độ chính xác từ số liệu này.
- Mỗi phòng và ngày có bản ghi riêng. Không lưu lời nhắn, tên người hoặc nội dung thẻ trong báo cáo. Không tự xóa số liệu theo ngày. Không khôi phục dữ liệu đã bị phiên bản trước ghi đè.

pilot.mjs dùng đồng hồ mô phỏng, KV trống, bootstrap và AI giả lập. AI giả lập luôn cộng 30.000 đ. Sau nửa đêm Việt Nam, sửa thẻ trước rồi gửi phiếu Sai cho gợi ý hôm trước, sửa thêm một lần, gửi phiếu Đúng và đọc lại hai ngày. Hai lần sửa đều đổi cả tiền lẫn số người nên cả hai có trường chưa được gợi ý. Bài này chỉ kiểm tra luồng dữ liệu. feedback.mjs kiểm tra riêng sửa đúng tiền trước khi bấm Đúng, và sửa số người sau gợi ý tiền. Kiểm tra quyền, phiên bản, khóa thẻ và ngừng tham gia. Bộ kiểm thử không liên hệ người thật. QA GPUI dùng SPACELESS_QA_LIVING, SPACELESS_QA_CONSENT và JSON SPACELESS_QA_SHADOW lấy từ QA_STATES=1 node pilot.mjs. Ảnh Shadow-vote ghép câu hỏi ban đầu với trạng thái sau khi lưu. Đây là kiểm thử cục bộ, chưa nối staging.

Phiếu giữ revision gốc để xác định gợi ý. Khi sửa tay hợp lệ trên cùng thẻ, Worker cập nhật currentRevision và trả feedbackRequest riêng cho người đánh giá. GPUI giữ câu hỏi nếu mã này còn khớp. Không gia hạn thời gian, không ghi lại thay đổi khi đánh giá. Gợi ý mới thay phiếu cũ.

Trong desktop, outbox.rs gọi living_request("predict", Some(id), cx) sau khi gửi tin thành công. consent.rs gửi qua net/workspace.rs. Chạy từ desktop trên Windows với Rust, MSVC và WebRTC đã cài. Đặt SPACELESS_LIVING_FEEDBACK=1 khi biên dịch để chọn endpoint. Kiểm tra bằng cargo build --locked --features qa --bin spaceless và cargo test --locked --features qa --bin spaceless expense_input_formats. Từ server/living/v11-feedback chạy npx wrangler@4.172.1 deploy --dry-run --outdir ../target/check để kiểm tra đóng gói Worker.
