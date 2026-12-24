# Living Chat · Đánh giá 400 hội thoại mới

Mốc kiểm tra `65f2be58d6fcafe1ac00458bd1d7bf4182a927b2`. Tệp luật, mô hình và trọng số được giữ nguyên trong suốt phép đo. Mã băm của 11 tệp nằm trong [frozen.json](frozen.json). Dùng bộ này để phân tích, giữ bộ mới độc lập cho lần nghiệm thu tiếp theo nếu dựa vào lỗi ở đây để phát triển.

## Kết quả

| Cấu hình | Đúng nhóm | Đúng nhóm và hành động | Phòng trống | Có thẻ | Đúng khi cần hỏi |
|---|---:|---:|---:|---:|---:|
| AI thuần, mạng nền V8-B | 343/400 | 246/400 | 151/200 | 95/200 | 8/11 |
| Luật thuần | 281/400 | 280/400 | 155/200 | 125/200 | 1/11 |
| Kết hợp như Worker | 297/400 | 294/400 | 167/200 | 127/200 | 1/11 |
| Tham chiếu V10 trước xử lý đích | 343/400 | 187/400 | 132/200 | 55/200 | 7/11 |
| Tham chiếu V10 sau xử lý đích | 343/400 | 183/400 | 132/200 | 51/200 | 7/11 |

Ba cột cuối đòi hỏi đúng cả nhóm và hành động. Bốn nhóm có 100 ca mỗi nhóm. Đọc từng ô dưới đây theo thứ tự đúng nhóm / đúng cả hai.

| Cấu hình | Hẹn ăn | Gom món | Chia tiền | Chat thường |
|---|---:|---:|---:|---:|
| Mạng nền | 87 / 57 | 88 / 57 | 86 / 50 | 82 / 82 |
| Luật | 58 / 57 | 56 / 56 | 77 / 77 | 90 / 90 |
| Kết hợp | 65 / 64 | 63 / 61 | 82 / 82 | 87 / 87 |
| Đầu dự đoán V10 | 83 / 35 | 83 / 18 | 91 / 48 | 86 / 86 |

So với luật thuần, kết hợp sửa đúng thêm 17 ca nhưng làm sai 3 ca vốn đúng. Lợi ròng 14 ca, trong đó 12 ở phòng trống và 2 ở phòng đã có thẻ. Trên 100 lượt chat thường, luật tạo nhầm 3 và sửa nhầm 7 thẻ. Kết hợp tạo nhầm 4, sửa nhầm 8 và hỏi thừa 1 lần. Mạng nền dự đoán tạo nhầm 2 và hỏi thừa 16 lần. Đầu ra mạng chỉ là dự đoán, không ghi thẻ thật.

Trong 11 ca phải hỏi, bản kết hợp hỏi đúng 1 lần, bỏ qua 8 và cập nhật thẻ ở ca 181 và 373. Trong 139 ca cần cập nhật, bản kết hợp đúng 84, luật đúng 81, mạng nền đúng 46. Trong 150 ca tạo thẻ, ba con số lần lượt là 122, 108 và 110. Điểm chưa đạt mục tiêu 90/100 mỗi nhóm và không quá 1 lần ghi nhầm trên 100 câu thường.

## Phép đo

- [cases.jsonl](cases.jsonl) có 100 bối cảnh tổng hợp tiếng Việt, mỗi bối cảnh có bốn lượt kết thúc thay thế. Mỗi ca có hai tin từ hai người khác nhau rồi đến tin cần chấm của người thứ ba. 400 câu cuối khác nhau. Không trùng câu cuối sau chuẩn hóa chữ thường, khoảng trắng và dấu câu với blind.jsonl, cross.jsonl, dữ liệu meals và các bộ blind V8, V9, V10 đã kiểm tra. Các biến thể cùng bối cảnh có tương quan. Không coi đây là 400 phiên người dùng độc lập.
- Hai subagent blind_a và blind_b chỉ đọc hội thoại, trạng thái và quy ước. [Nhãn A](a.txt) và [nhãn B](b.txt) trùng 400/400 trước khi chấm. Cả hai dùng cùng họ mô hình. Đồng thuận không thay thế thẩm định bởi người thật.
- M, O, E, N lần lượt là hẹn ăn, gom món, chia tiền, chat thường. C, U, Q, I, X là tạo, cập nhật, hỏi lại, bỏ qua, xung đột. U bao gồm chốt, hủy và thay đổi người tham gia. Khi cần thay thẻ khác loại phải hỏi. Chấm lượt cuối, mỗi ca có trạng thái khởi tạo riêng. Không kiểm tra chi tiết từng trường tiền, tên món hoặc giờ. Cùng một nhóm và thao tác vẫn có thể ghi sai dữ liệu.
- AI thuần lấy đầu ra WASM ngay sau encode theo cách giải mã của model.mjs, trước các đặc trưng từ khóa và bộ phân loại bổ sung. [heads.mjs](heads.mjs) quan sát thêm đầu ra V10 sau đặc trưng từ vựng và hiệu chỉnh có sẵn, trước xử lý đích. V10 sau xử lý đích là đầu ra classifier, trước Worker. Mã nguồn mô hình không bị thay đổi.
- Luật thuần chạy cùng mã Worker trong máy ảo Node riêng. Đầu vào mô hình là ignore/none, trích tên món trả rỗng và vô hiệu hóa điểm học máy chọn địa điểm bằng bộ giả lập phụ thuộc. Kết hợp chạy handle nguyên bản với BGE-M3 lưu sẵn, WASM, V10, bộ phân loại địa điểm và 11 phản hồi Llama lưu sẵn. Không gọi staging hoặc ghi vào phòng thật.
- Worker lưu thẻ chung trong room.draft. Đường đưa dữ liệu vào mạng chỉ dựng objects từ tin nhắn thẻ bốn dòng. Bộ này dùng hội thoại tự nhiên nên mạng thấy ba tin mà không nhận trực tiếp room.draft. Luật có quyền truy cập trạng thái này. So sánh đo hệ thống theo cách đấu nối hiện tại, không tách riêng năng lực mô hình khi được cấp cùng trạng thái có cấu trúc.
- Ví dụ ca 52, lời rủ làm bữa khao được mạng nền và bản kết hợp nhận ra, luật bỏ qua. Ca 40, lời kể uống cam buổi tối bị mất ngủ làm bản kết hợp cập nhật đơn. Ca 30, yêu cầu đổi sang S có hai món phù hợp, mạng nền đề nghị hỏi còn bản kết hợp bỏ qua.

## Chạy lại ngoại tuyến

Dùng Node 24 từ thư mục server/living/audit400 với các tệp của đúng commit và ba tệp đã xuất trong ../target theo frozen.json. Chạy `node --experimental-vm-modules run.mjs` hoặc `node --experimental-vm-modules heads.mjs` để lấy thêm kết quả đầu dự đoán V10. Lệnh kiểm tra mã băm trước và sau phép đo. vectors.gz chứa các vector Float32 theo thứ tự xuất hiện lần đầu của từng tin trong cases.jsonl. spans.json lưu phản hồi trích tên món theo ID. Hai lần chấm cho cùng mã SHA-256 results.jsonl là 4facbc32e941e245bdc234002412bae0adf7d363f500ac198324ef516230663f.

[Chi tiết từng ca](results.csv) · [Ma trận nhầm lẫn và số đếm](summary.json) · [Đầu dự đoán V10](heads.jsonl) · [Các đầu vào đã khóa](lock.json)
