# Living Chat · Cổng 0

Công cụ độc lập cho ba tình huống đợt 1 trong [bản đã rà soát](../../docs/living-chat-plan.md). Không nối với tin nhắn đang hoạt động, không ghi dữ liệu vào PostgreSQL, không yêu cầu cài mô hình trên desktop. Kết quả chỉ là gợi ý phân loại, không thể chốt kế hoạch hay xác nhận thanh toán.

## Chuẩn bị dữ liệu

Nhờ ít nhất hai người viết hội thoại giả lập và gán nhãn chéo. Người A và B mỗi người viết 75 đoạn chat thường, 25 đoạn rủ đi ăn, 25 đoạn đặt món và 25 đoạn chia tiền. Sau đó A gán nhãn cho B và ngược lại. Kiểm tra bất đồng trước khi khóa bộ đánh giá. Dùng mã A, B thay tên thật. Không dùng tin nhắn thật, thông tin cá nhân, tệp, liên kết bí mật hoặc hội thoại do model đang thử tạo.

Lưu UTF-8, mỗi dòng là một đối tượng JSON, tại `tools/living/data.jsonl` (Git bỏ qua). Có thể gửi tệp này cho người phụ trách dự án qua kênh đã thống nhất. Xem [sáu ví dụ định dạng](examples.ndjson) chỉ dành cho phát triển. Hai dòng minh họa dưới đây không tính vào 300 đoạn.

```json
{"id":"A-001","split":"dev","author":"A","labeler":"B","tags":["correction"],"messages":["Đặt cơm trưa nhé","Cho tớ 1 phần","Đổi thành 2 phần nha"],"expected":{"scenario":"order","action":"update","source":2}}
{"id":"B-001","split":"dev","author":"B","labeler":"A","tags":["joke"],"messages":["Hôm nay ăn gì?","Ăn deadline thôi 😂"],"expected":{"scenario":"none","action":"ignore","source":1}}
```

- `id` duy nhất. Dùng `split: "eval"` cho 300 đoạn độc lập. Đoạn dùng để chỉnh luật hoặc prompt phải có `split: "dev"` và không được đưa vào tập đánh giá. Không thay số tiền hay tên rồi lặp lại cùng kịch bản.
- `messages` theo thứ tự thời gian. Chấm **tin cuối**, các tin trước là ngữ cảnh. Có thể đặt mã người nói ngay trong câu. `source` là số tin trừ 1.
- `scenario` nhận `none` (không cần làm gì), `meal` (rủ đi ăn), `order` (đặt món), `expense` (chia chi phí).
- `action` nhận `ignore` khi và chỉ khi `none`, `create` khi tạo mới, `update` khi đổi rõ nghĩa, `clarify` khi cần hỏi lại, `conflict` khi mâu thuẫn với điều kiện trước. Cần cả ca tạo và cập nhật để tính đủ chỉ số. Khoản tiền luôn cần người trả xác nhận trước khi áp dụng.
- `tags` có thể rỗng từng dòng. Toàn bộ tập cần có câu đùa `joke`, phủ định `negation`, sửa ý `correction`, nhiều chủ đề `multi_topic`, chỉ dẫn đánh lừa `prompt_injection`, không dấu `unaccented`, viết tắt `abbreviation`, `teencode` và lẫn tiếng Anh `code_switching`.
- Chương trình chỉ kiểm tra mã người viết và người gán nhãn, cấu trúc, số lượng và trùng nội dung. Người phụ trách xác minh nguồn gốc và chất lượng nhãn.

## Đánh giá tiền VND độc lập

Chuẩn bị riêng `tools/living/money.jsonl` gồm ít nhất 100 cách diễn đạt khác nhau, mỗi dòng một câu có một khoản tiền rõ ràng và số đồng đúng. Có thể lấy câu từ bộ hội thoại trên. Chỉ đổi chữ số trong cùng mẫu không được tính là cách viết mới. Không dùng các câu trong unit test làm tập đánh giá. Mục tiêu đúng ít nhất 99%.

```json
{"text":"Tớ trả hết 1tr2 cho cả bàn","vnd":1200000}
{"text":"Phí gửi xe là 50.000đ","vnd":50000}
```

## Chạy ngoại tuyến

Từ gốc nhánh Living Chat, dùng Node 24 và Cargo hỗ trợ Rust 2024. Nếu chưa có dependency, chạy `cargo fetch --locked --manifest-path tools/living/Cargo.toml` trước.

```powershell
cargo test --offline --locked --manifest-path tools/living/Cargo.toml
node tools/living/run.mjs dev tools/living/examples.ndjson
node tools/living/run.mjs money tools/living/money.jsonl
node tools/living/run.mjs check tools/living/data.jsonl
node tools/living/run.mjs eval tools/living/data.jsonl
```

`check` chỉ kiểm tra dữ liệu. `eval` tính độ chính xác khi tạo, khả năng phát hiện cập nhật, tỷ lệ tạo nhầm và tỷ lệ bỏ sót của bộ lọc. Mỗi tỷ lệ kèm khoảng Wilson 95%, riêng tạo nhầm có thêm cận trên một phía chính xác 95%. Mã thoát 1 khi không đạt ngưỡng hoặc thiếu mẫu để tính, 2 khi lỗi dữ liệu hoặc chạy. Điểm `dev` không có giá trị nghiệm thu. Không dùng tập eval để điều chỉnh prompt.

## So sánh Workers AI khi đã được phép

Hiện chưa đủ bằng chứng để mở Cổng 0. Worker đang đọc và ghi nội dung văn bản trong `messages.rs`. Chế độ tài khoản `standard` không chứng minh có trần miễn phí. API subscriptions trả 403 khi chưa có Billing Read. Không chạy cloud cho đến khi xác minh gói Free chặn cứng, điều khoản model, dữ liệu giả lập và quyền dùng tài khoản. Không dùng Groq hoặc dữ liệu thật cho bước này.

- Dùng duy nhất một checkout và một tiến trình cho mỗi lượt đánh giá. Truyền `CLOUDFLARE_ACCOUNT_ID` và `CLOUDFLARE_API_TOKEN` qua môi trường bảo mật của máy thử. Không dán khóa vào chat, mã nguồn hay tham số lệnh. Xác nhận thủ công bằng `LIVING_CONFIRMED_FREE=yes` và `LIVING_SYNTHETIC_ONLY=yes` trong phiên được phép. Các biến này không tự kiểm tra gói.
- Chạy lại lệnh eval thêm đối số cuối `gpt` hoặc `gemma` (lần lượt GPT-OSS 20B và Gemma 4 26B A4B). Dùng cùng tập đã khóa. Chỉ hàng có `route=cloud` mới gửi mảng tin nhắn và prompt. Không gửi nhãn, mã tác giả hoặc mã hội thoại. Theo dõi lỗi JSON, số token, thời gian p95 và Neurons ước tính từ [bảng giá](https://developers.cloudflare.com/workers-ai/platform/pricing/).
- Mô phỏng 10 phòng theo số thứ tự dòng, giới hạn 400 Neurons/phòng, 8.000 tổng/ngày UTC, giữ 50% tới 18 giờ Việt Nam. Giữ chỗ theo byte đầu vào cộng biên an toàn và tối đa 1.000 token đầu ra. Đây là ước tính nội bộ trên máy chạy thử, không phải trần thanh toán của tài khoản.
- `usage.sqlite` lưu số liệu và kết quả phân loại theo mã băm, không lưu hội thoại hay đầu ra thô. Khi hết hạn mức, dừng. Chủ động chạy lại cùng lệnh vào khung tiếp theo để dùng lại kết quả đã đo. Không xóa sổ để vượt hạn mức. Lỗi mạng hoặc thiếu usage giữ nguyên phần dự trù. Kết quả AI không đúng cấu trúc để trống quyết định và chặn báo đạt. Lượt đọc cache không cộng lại token, Neurons hoặc độ trễ.
- Không coi báo cáo phân loại là quyết định mở Cổng 0. Cần kiểm tra chất lượng đọc tiền trên cách viết độc lập, chi phí thực, quyền riêng tư và hiệu năng trước khi tích hợp. Đánh giá nghĩa vụ pháp lý trước pilot. Không chạy migration, triển khai hoặc gửi tin thật bằng công cụ này.

## Độ tin cậy trong bộ kiểm tra

Chạy `node tools/living/run.mjs eval evaluation-600.jsonl` để đo ngoại tuyến. Chế độ Rust `route` giữ nguyên dự đoán gốc và thêm lý do, đường xử lý và mức tin cậy quy ước. Mức này chưa được hiệu chuẩn thành xác suất. Không dùng để tự sửa dữ liệu người dùng.

- `local` gồm dự đoán có căn cứ theo luật, cả đề nghị hỏi lại người dùng. Đo độ tin cậy thực nghiệm bằng `exact / total` của nhóm.
- `blocked` chặn gửi ngữ cảnh khớp luật phát hiện chỉ thị. Luật có thể bỏ sót. Chỉ thử trên dữ liệu giả lập.
- `cloud` đánh dấu dự đoán yếu, kể cả một số tin Rust định bỏ qua. `caught / errors` đo tỷ lệ lỗi Rust được chuyển đi. `coldReservations` là tổng dự trù nếu chưa có cache. Chỉ `reportedNeurons` lấy trực tiếp từ usage của các lượt gọi mới khi có đủ số đo. Khi dịch vụ lỗi hoặc vượt ngân sách, lượt chạy dừng và không có điểm nghiệm thu.

Khóa luật, prompt và tiêu chí trước khi đối chiếu nhãn. Báo riêng kết quả trên toàn bộ dữ liệu đã dùng phát triển và tập mới. Sau khi xem lỗi, dùng tập mới cho hồi quy và lấy một tập chưa xem cho vòng nghiệm thu tiếp theo.

### Hiệu chỉnh độ tin cậy của update v2

Chỉ đánh giá lại các dự đoán update từng đủ điều kiện tự xử lý. Kiểm tra tối đa sáu tin trước để tìm đối tượng cùng loại đã tồn tại và điều kiện có thể bị vi phạm. Tin cuối cần có thao tác sửa rõ. Câu hỏi, tham chiếu mơ hồ, thiếu đối tượng hoặc thiếu thao tác được chuyển sang nhóm cần AI. Các lệnh chặn gửi vẫn được xét trước.

Hiệu chỉnh trên hai tập đã xem (668 và 600 v1). Chọn nhóm có ít nhất 30 mẫu và cận dưới Wilson 95% của precision trên 75% ở từng tập. Chỉ nhóm `supported_update` đạt cả hai, với 37/38 và 43/45. Đây là tiêu chí chọn luật ở bước phát triển. Không gán xác suất cho từng tin.

Trong báo cáo `routing.highConfidenceUpdates`, precision đo tỷ lệ đúng trong số update Rust giữ lại, recall đo số giữ đúng trên toàn bộ update theo nhãn. `updateEvidence` tách số đúng và khoảng Wilson theo lý do. Khi so sánh hai bản, dùng cùng một tệp chưa xem, đo cả số sai, số đúng bị chuyển đi và tổng tỷ lệ cần AI. Điểm `rust` vẫn tính trên dự đoán gốc.

### Đánh giá với trạng thái phòng

Chế độ `route` nhận mỗi dòng là mảng tin nhắn theo định dạng cũ hoặc một đối tượng có `messages` và `state`. Lệnh `node tools/living/run.mjs eval evaluation-600.jsonl` tự chọn theo từng dòng. Ví dụ dưới đây dùng hai thẻ cùng loại.

```json
{"messages":["Hủy một bàn đi"],"state":{"objects":[{"id":"a","scenario":"meal","name":"Nhà Gỗ","status":"open"},{"id":"b","scenario":"meal","name":"Bếp Xanh","status":"locked"}],"replyTo":"a"}}
```

Chỉ lấy `state` từ nguồn tin cậy của phòng ngay trước tin cuối. `replyTo` là mã thẻ được trả lời trực tiếp. Mỗi mã duy nhất trong phòng, trạng thái là `open`, `locked` hoặc `closed`. Danh sách rỗng biểu thị phòng chưa có thẻ. Thiếu trường `state` chạy lại cơ chế cũ để so sánh, không đủ căn cứ cho phép ghi. CLI chỉ chuyển danh sách tin và trạng thái sang Rust. Yêu cầu Workers AI hiện chỉ gửi tin và prompt.

Trong ví dụ, trả lời a cho kết quả update với target a. Trả lời b cho conflict. Bỏ replyTo cho clarify vì có hai thẻ khớp. Không tự chuyển từ một mã mất hiệu lực sang thẻ khác. Một số câu sửa yếu vẫn được giữ dưới dạng dự đoán chờ xét ở route cloud. Chỉ tính update tin cậy cao khi route local và confidence high. Khi có trạng thái, kiểm tra thêm target thực sự trỏ tới thẻ mở đúng loại. Báo cáo riêng precision của tất cả dự đoán update và recall trên toàn bộ update theo nhãn.

Đây là bộ kiểm tra ngoại tuyến. Chưa có kết nối kho thẻ thật, xác minh quyền sửa, kiểm tra phiên bản khi ghi hoặc quyết định thanh toán. Tên thẻ được so khớp sau chuẩn hóa. Việc phân biệt mục con và điều kiện trong thẻ còn dựa vào câu chữ.
