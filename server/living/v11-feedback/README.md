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
node --test verify.mjs context.mjs roundtrip.mjs feedback.mjs pilot.mjs
node evaluate.mjs --verify
node evaluate.mjs --veto --verify
```

Bộ sinh độc lập kiểm tra 10.000 tiền viết bằng chữ và 999 số người. Đây là kiểm thử ngữ pháp số, không đo cách diễn đạt tự nhiên.

## Shadow và thẻ thủ công

Mặc định Worker vẫn disabled. Biên dịch GPUI với SPACELESS_LIVING_FEEDBACK=1 để chọn endpoint riêng. Khi cấu hình LIVING_MODEL=shadow, mở bảng Living Chat ở phòng chữ công khai và lấy đồng ý cả phòng. Nhập tổng tiền nguyên đồng từ 1 đến 10¹² và số người từ 1 đến 999. Bấm Tạo thẻ chia tiền. Người tạo là người trả tiền. Chỉ người này có thể sửa hai trường khi thẻ còn mở và chưa chốt. Lưu thay đổi kiểm tra phiên bản, có thể hoàn tác cả hai trường cùng lúc.

Nhận câu hỏi đánh giá là lựa chọn riêng. Đúng và Sai ghi một phiếu, Bỏ qua không ghi phiếu. Không thao tác nào trong ba lựa chọn sửa thẻ. Mỗi phòng có một yêu cầu chờ trong 120 giây. Mã tin, băm bằng chứng, phiên bản và mã đăng ký có thể còn trong bản ghi chờ sau khi hết hạn cho tới khi được thay hoặc dọn. Ngừng đánh giá hủy quyền trả lời. Rút đồng ý phòng xóa thẻ chung theo cơ chế cũ.

## Xuất JSON

Gửi POST /rooms/{roomId}/shadow-report?day=YYYY-MM-DD với Authorization Bearer của quản lý hoặc chủ kênh. Không truyền day thì lấy ngày UTC hiện tại. Ví dụ sau dùng biến môi trường, không chép token vào mã nguồn.

```sh
curl -fsS -X POST -H "Authorization: Bearer $TOKEN" "$WORKER/rooms/$ROOM/shadow-report?day=2026-12-23" -o report.json
```

- counts đếm đề xuất theo thao tác, kể cả khi chưa đăng ký nhận câu hỏi. Không phải số câu hỏi người dùng đã xem.
- votes đếm phiếu đúng/sai theo thao tác. byVeto nhóm cùng các phiếu theo luật chặn giả định, blocked hoặc passed. Không chặn thực tế. Phiếu sau nửa đêm vẫn tính theo ngày gợi ý nếu còn hiệu lực.
- manualEdits đếm lần lưu sửa hợp lệ của người đăng ký, không tính tạo mới, bấm lưu không thay đổi hay hoàn tác. withoutSuggestion là số lần trong đó máy chủ chưa trả gợi ý cho cùng đăng ký và phiên bản trong 120 giây trước khi lưu. Không biết người dùng đã nhìn thấy hay chưa. Không suy ra tỷ lệ bỏ sót hoặc độ chính xác từ số liệu này.
- Mỗi phòng và ngày có bản ghi riêng. Không lưu lời nhắn, tên người hoặc nội dung thẻ trong báo cáo. Không tự xóa số liệu theo ngày. Không khôi phục dữ liệu đã bị phiên bản trước ghi đè.

pilot.mjs dùng đồng hồ mô phỏng, KV trống, bootstrap và AI giả lập. Gửi phiếu Sai sau nửa đêm, sửa tay hai lần, gửi phiếu Đúng, đọc lại hai ngày. Kiểm tra quyền, phiên bản, khóa thẻ và ngừng tham gia. Bộ kiểm thử không liên hệ người thật. QA GPUI dùng SPACELESS_QA_LIVING, SPACELESS_QA_CONSENT và JSON SPACELESS_QA_SHADOW lấy từ QA_STATES=1 node pilot.mjs. Đây là kiểm thử cục bộ, chưa nối staging.
