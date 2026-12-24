# Living Chat V10 trên staging

Worker riêng dùng service binding tới spaceless-staging-api, SQLite Durable Object duy nhất để ghi nhận quyền và hạn mức, Workers AI cho BGE-M3, Rust/WASM cho Transformer V8-B và hai đầu dự đoán seed 2731. Địa chỉ spaceless-staging-living.whgaming200.workers.dev đã bật. Preview tắt. GPUI chỉ dùng địa chỉ staging cố định với phiên staging.

## Vòng đời

- Trong phòng chữ công khai, chọn AI rồi Mở yêu cầu bằng tài khoản chủ kênh hoặc điều hành viên. Mỗi thành viên mở AI và chọn Tôi đồng ý. Làm mới để lấy trạng thái hiện tại. Rút đồng ý ngừng phân tích, Tắt cho phòng xoá các phiếu. Khi phát hiện danh sách thành viên khác, Worker huỷ toàn bộ phiếu. Danh sách được kiểm tra theo yêu cầu nên không nhận biết được lượt rời rồi quay lại giữa hai lần kiểm tra.
- Tất cả thành viên cần đồng ý lại với cơ chế lưu thẻ chung. GPUI gửi mã tin sau khi gửi thành công. Worker lấy nội dung từ lịch sử, chạy V10 rồi trích trường bằng các mẫu tiếng Việt. Với một số câu gọi món khó nhận diện, Llama 3.1 8B trên Workers AI tìm tên món xuất hiện nguyên văn trong tin mới. Không lấy tên người đặt từ văn bản.
- Mỗi phòng có một thẻ chung. GPUI mở WebSocket bảo mật tại `/rooms/{id}/stream` khi xem phòng chữ công khai. Worker xác thực qua bootstrap trước khi trả trạng thái đầu tiên. Mỗi thay đổi chỉ báo số phiên bản cho các kết nối của đúng phòng. GPUI gửi lại thông tin xác thực qua WSS để nhận trạng thái mới sau khi Worker kiểm tra tài khoản và quyền. Không ghi log khung WebSocket hoặc lưu token trong attachment. Yêu cầu phân tích và chỉnh sửa vẫn dùng HTTP.
- GPUI bỏ qua phiên bản cũ, đóng kết nối khi ẩn phòng và kết nối lại khi mất mạng với thời gian chờ tăng dần đến 30 giây. Ping kiểm tra kết nối không tải thẻ. Khi nhận lại kết nối, GPUI lấy trạng thái hiện hành. Đồng bộ, hẹn giờ và mở lại phòng không gọi mô hình. Tin nhắn từ client cũ chưa gửi yêu cầu phân tích sẽ không tự xuất hiện trong thẻ.
- Với hẹn ăn, giờ Việt Nam (UTC+7) được tính từ thời điểm gửi tin. “Tối nay” rồi “9h nhé” có nghĩa là 21:00 cùng ngày. Lời đề xuất địa điểm chưa đổi thẻ. Chủ thẻ hoặc quản lý có thể nhắn “Chốt ở quán Hoa” hoặc “Chốt quán đó” để dùng đề xuất gần nhất còn trong ngữ cảnh. Câu hỏi không điền vào địa điểm hoặc tên món. Khi chủ thẻ hoặc quản lý trả lời ngay câu hỏi “Quán nào vậy?” bằng “Quán Gạo Vàng”, “Gạo Vàng” hoặc “Gạo Vàng nhé”, thẻ nhận địa điểm. Câu hỏi và câu trả lời cũng có thể nằm cùng một tin, ngăn bằng dấu chấm hoặc dấu hỏi. Một gợi ý đổi món như “Hay ăn phở?” chưa thay tên. “Ok vậy ăn phở nhé” đổi tên, giữ giờ và yêu cầu xác nhận lại nếu quán đã được chọn cho món cũ.
- GPUI dùng `expiresAt` (mili giây UTC) để ẩn thẻ ngay khi đến giờ hẹn. Durable Object lập chỉ mục hạn theo phòng và đặt một alarm cho hạn sớm nhất. Thẻ hẹn đã chốt cũng hết hạn. Khi đổi giờ, chỉ mục được thay thế. Mọi lần đọc cũng loại thẻ quá hạn nếu alarm chạy muộn. Đơn hàng và bảng chia tiền không có hạn này.
- Nhắn “Mở đơn trà sữa”, “Mình lấy Matcha Latte size M ít đá”, “đổi sang L”, “thêm một ly” hoặc “mình không lấy nữa”. Nút Thêm món lưu một dòng riêng của chính bạn. Trong bản đang phát triển, mỗi dòng mới có ID riêng. “Đổi matcha sang L” chỉ sửa dòng matcha của người gửi. Khi nhiều dòng phù hợp, bấm chọn hoặc gõ tên món vào ô riêng. Nếu tên trùng nhau, chọn nút có số thứ tự và thông tin món. “Mình không lấy nữa” bỏ toàn bộ phần của người gửi. Chủ thẻ hoặc quản lý xác nhận chốt và bỏ thẻ. Chốt chỉ khóa thẻ, không đặt hàng hay thanh toán. Một số lệnh mở chủ đề mới sẽ hỏi chủ thẻ hoặc quản lý trước khi thay thẻ. Xem [kết quả kiểm tra và giới hạn](validation.md).
- Worker dùng bootstrap của phiên để kiểm tra quyền. Phản hồi API có cả thông tin ngoài phòng, chỉ dữ liệu được chọn trong phòng mới được đưa vào mô hình. Đọc tối đa 32 bản ghi khi đã đủ phiếu. Chọn tối đa 16 tin và tên 4 thẻ sau mốc đồng ý. Bỏ bản sửa, tin chuyển tiếp, tệp và nội dung trên 768 byte. Durable Object lưu dữ liệu thẻ (tên món, người đặt, số lượng, ghi chú hoặc thông tin hẹn và chia tiền) đến khi hết giờ hẹn, bỏ thẻ, rút quyền, tắt phòng hoặc phát hiện thay đổi thành viên. Không lưu bản sao lịch sử hoặc vector. Sửa hoặc xóa tin nguồn không tự hoàn tác trường đã ghi. Một lần rút quyền không thể thu hồi dữ liệu đã gửi đến Workers AI, kết quả đang chờ sẽ bị loại bỏ.
- Hạn mức 100 yêu cầu mỗi phòng mỗi ngày UTC, trừ lượt trước suy luận kể cả khi lỗi. Ngân sách toàn Worker 4.000 đơn vị dự phòng mỗi ngày, tính tròn lên theo (byte UTF-8 + 64 mỗi chuỗi) × 0,002 và dự phòng thêm 12 đơn vị khi gọi Llama. Đây là ước tính nội bộ. Hạn mức cứng Free do tài khoản Workers Free thực thi, dùng chung các ứng dụng. Không bật Workers Paid. Khi hết hạn mức, dùng thẻ thủ công.

## Người tham gia hẹn ăn

- Khi thẻ chưa chốt, mỗi thành viên có thể bấm **Tham gia** hoặc **Rút tên**. Tin “Mình đi nhé”, “Mình tham gia”, “Cho mình đi với”, “+1” thêm chính người gửi. “Mình không đi nữa”, “Mình xin rút”, “-1” chỉ rút tên của người gửi. Rút tên không hủy cuộc hẹn.
- Không tự thêm người tạo thẻ hay người được nhắc tới. Worker lưu ID người tham gia trên thẻ, GPUI lấy tên từ danh sách thành viên. Thẻ đã chốt giữ nguyên danh sách. Bỏ thẻ hoặc hết hạn sẽ xóa danh sách cùng thẻ.
- Các nút và mẫu tin tham gia, rút tên được nhận diện trực tiếp trên Worker. Cửa sổ gửi Workers AI vẫn tối đa 16 tin. Dùng `node server/living/staging.mjs --attendance` với desktop QA để kiểm tra hai tài khoản, hai nút, tin xen giữa, quyền hủy, đồng bộ và bộ đếm AI.

## Hủy cuộc hẹn bằng tin nhắn

- Chủ thẻ hoặc quản lý nhắn “Thôi hủy nhé”, “Hủy kèo nhé” hoặc “Thôi huỷ kèo này đi” để gỡ ngay thẻ hẹn ăn, kể cả khi đã chốt. Câu ngắn “Hủy kèo” trên bản nháp vẫn yêu cầu xác nhận bằng nút.
- “Nay bận rồi để hôm khác đi” chỉ đề xuất hoãn. Nếu chủ thẻ hoặc quản lý trả lời “Vậy thôi hôm khác nhé”, Worker tìm đề xuất gần nhất trong tối đa 32 bản ghi đã lấy của phòng, gồm cả tin xác nhận. Chỉ xét các tin hợp lệ trong 30 phút qua của cuộc hẹn hiện tại. Tin trao đổi thông thường và việc tham gia hoặc rút tên không làm mất đề xuất. Khi có quyết định mới về giờ, món, quán, chốt lịch hoặc rút lại đề xuất, cần một đề xuất hoãn mới. Khi xác nhận hợp lệ, thẻ và hạn hẹn giờ cùng được gỡ. “Vậy thôi hôm khác nhé” đứng riêng không hủy thẻ.
- Thao tác này không xóa tin nhắn hay hủy đặt bàn bên ngoài. Phòng vẫn bật Living Chat. Worker không gọi Workers AI cho các mẫu hủy, đề xuất hoãn và xác nhận hoãn đã nhận diện. Đơn hàng và bảng chia tiền không tự bị xóa theo các mẫu này.
- Dùng `node server/living/staging.mjs --cancel` để thử với hai tài khoản và so sánh số lượt phân tích qua WebSocket.

## Chốt cuộc hẹn bằng tin nhắn

- Chủ thẻ hoặc quản lý có thể nhắn “Ok vậy chốt nhé”, “Ừ chốt luôn” hoặc “Đồng ý, chốt lịch” để khóa thẻ hẹn ăn. Câu đồng ý rõ nghĩa là lần xác nhận cuối. “Chốt kèo nhé” vẫn mở bước xác nhận. Các câu chốt riêng giờ, món hay quán không khóa thẻ. Đơn hàng và bảng chia tiền vẫn cần xác nhận bằng nút.
- Worker kiểm tra quyền, phiên bản và trạng thái chọn quán. Khi thẻ còn mâu thuẫn, cần xử lý địa điểm rồi gửi lại lời xác nhận. Không dùng thêm lượt Workers AI cho các câu đồng ý chốt được nhận diện trực tiếp. Dùng `node server/living/staging.mjs --closing` để kiểm tra hai tài khoản và WebSocket.

## Xác nhận lại quán khi đổi món

- Worker coi địa điểm đã chọn là lựa chọn cho món hiện tại. Khi người có quyền xác nhận một món khác, thẻ giữ quán cũ trong lúc chờ phản hồi. Đây là kiểm tra khả năng mâu thuẫn, không tra cứu thực đơn hay giờ mở cửa. Không hỏi khi mới đề xuất, chỉ đổi giờ, điền tên món lần đầu, chưa có quán hoặc đã xác nhận cả món lẫn quán trong cùng một tin.
- Chủ thẻ hoặc quản lý có thể chọn **Giữ nguyên**, nhắn “Vẫn quán cũ nhé” hoặc xác nhận địa điểm cụ thể. Nếu đổi món nhiều lần, thẻ vẫn đối chiếu với món lúc chọn quán. Quay về món ban đầu trước khi xác nhận sẽ tự bỏ cảnh báo.
- **Chọn quán khác** hoặc “Chọn quán khác đi” chuyển quán cũ sang trạng thái chờ thay thế. Nhập tên quán trên thẻ rồi bấm **Lưu địa điểm** hoặc Enter, hoặc nhắn “Quán Hoa nhé”. Khi đổi ý, chọn **Dùng lại quán cũ**. Sau khi xác nhận, Worker xóa thông tin tạm về lựa chọn trước đó. Khi tìm đề xuất để hiểu “Chốt quán đó”, Worker bỏ qua các tin trước lúc đổi quán.
- Không thể chốt cuộc hẹn trong lúc chờ xác nhận hoặc đang chọn quán mới. Vẫn có thể bỏ thẻ. Thẻ hết hạn theo giờ hẹn như bình thường. Cả phòng nhận trạng thái qua WebSocket. Mỗi nút kiểm tra quyền và phiên bản thẻ, không gọi Workers AI, kể cả khi hết lượt. Tin nhắn vẫn theo hạn mức chung.

## Quyết định cập nhật thẻ hẹn ăn

- Mỗi dòng trong `meals/train.jsonl` gồm lịch sử, tin hiện tại và các trường cần thay. Không có `place` hoặc `title` nghĩa là giữ nguyên. Đây là 116 tình huống tiếng Việt giả lập. Không dùng nội dung phòng thật để huấn luyện.
- `meals/train.mjs` dùng bản sao hiệu trọng số và bias của hai đầu ra update và ignore của router V10. Giữ cố định phép chiếu 41 đặc trưng từ vựng vào 64 nút ẩn. Bổ sung dấu hiệu đồng thuận, từ cuối câu, quan hệ với lượt ngay trước và sự do dự. Tối ưu 69 tham số bằng hồi quy logistic. Không đổi Transformer, router chính hoặc BGE-M3. Không cần gọi Workers AI để huấn luyện hay chấm riêng quyết định này.
- Tên món và quán được thay bằng từ chung khi tính điểm, còn giá trị điền vào thẻ lấy từ văn bản gốc. Chỉ xét lượt trước sau khi thẻ được mở. Với các xác nhận ngầm, ngưỡng logit là ln(2). Đây là ngưỡng thực nghiệm, chưa hiệu chuẩn trên tin thật. Lệnh rõ ràng vẫn dùng luật trích trường. Các câu hỏi, lựa chọn và phủ định có kiểm tra riêng trước khi cập nhật. Quyền sửa và khóa thẻ vẫn do Worker kiểm soát.
- `meals/eval.mjs` tạo thẻ đã có món và giờ, đưa ngữ cảnh vào rồi chấm trường sau lượt cuối. Kiểm tra cả tên, quán, giờ, hạn và phiên bản khi cần giữ nguyên. Với 44 ca phát triển đã xem lỗi, số ca đúng tăng từ 30 lên 44. Với 32 ca bổ sung sau khi chốt thuật toán, số ca đúng tăng từ 19 lên 32, gồm 8 ca địa điểm, 8 ca đổi món và 16 ca giữ nguyên. Cả hai tập đều là ví dụ giả lập do cùng người xây dựng, có cấu trúc tương tự tập huấn luyện. Kết quả không đại diện cho hội thoại tự nhiên. Các lượt đổi giờ và thay món liên tiếp được phát lại trong `verify.mjs`.
- Thẻ đã có trước triển khai không được phân tích lại tự động. Cần tin mới để cập nhật hoặc mở thẻ mới.

## Tái tạo

Từ thư mục này, dùng Python có torch và numpy, Rust với wasm32-unknown-unknown và Node 24. DATA là thư mục chứa living_eval_fresh_v8, living_v9, living_v10 và cache của các vòng trước. Chỉ cần cache cũ khi dùng --check. Không đưa dữ liệu đánh giá vào gói triển khai.

```
python export.py DATA --check
node meals/train.mjs
node meals/eval.mjs
rustc --edition=2021 --crate-type=cdylib -O -C target-feature=+simd128 -C panic=abort -C strip=symbols --target wasm32-unknown-unknown encoder.rs -o target/encoder.wasm
node check.mjs DATA
node --test verify.mjs
npx wrangler@4.172.1 deploy --dry-run --outdir target/dist
```

Kiểm tra hash trọng số theo living_v10/freeze.json. Đối chiếu 600 dự đoán với pred-2731.jsonl. Trọng số được đóng trong encoder.wasm, không commit tệp sinh ra. Khi cần ngừng toàn bộ, tắt địa chỉ truy cập Worker. Không cần đổi API chính hoặc cơ sở dữ liệu chat.

## Kiểm tra staging từ desktop

Build desktop với feature qa trên Windows. Từ checkout có .env.staging.local, chứng thư staging và .tools/qa/node_modules/pg, chạy `node server/living/staging.mjs` bằng đường dẫn của checkout vừa build. Đóng các cửa sổ thử nghiệm trước khi chạy. Script dùng bốn tài khoản tạm, phòng chữ riêng cho lần thử trong kênh QA, dữ liệu giả lập và Workers AI thật trong gói Free. Không chạy script này trên production.

Kịch bản kiểm tra quyền quản trị, chờ đủ phiếu, trạng thái phòng khác, gửi tin trong GPUI, kiểm tra thẻ chung, sửa món, chốt đơn, từ chối cập nhật cũ, rút quyền và tắt phòng. Ảnh từng bước ở desktop/target/lcqa_*. Kịch bản dùng tọa độ tại cửa sổ nhỏ 100%, có thể cần điều chỉnh khi bố cục hoặc độ trễ mạng thay đổi. Cuối lần chạy, kiểm tra thông báo đã dọn bốn tài khoản. Bộ đếm lượt của phòng vẫn được giữ độc lập với thao tác tắt phòng.

Dùng `node server/living/staging.mjs --meal` cho thử nghiệm hai tài khoản tạm, hai cửa sổ GPUI và WebSocket độc lập. Kịch bản kiểm tra thẻ trước và sau khi chốt địa điểm, cô lập phòng, nối lại, dời giờ, hết hạn và rút quyền. Chạy trước 19:00 giờ Việt Nam để các giờ hẹn trong ví dụ còn ở tương lai. Xem ảnh peer-before, peer-after, scheduled và expired của lần chạy để kiểm tra giao diện.

Dùng `node server/living/staging.mjs --decisions` từ checkout có cấu hình staging để kiểm tra đổi giờ, trả lời địa điểm, đề xuất rồi xác nhận món mới. Kịch bản dùng hai tài khoản tạm và chín lượt phân tích qua Worker, đối chiếu từng trạng thái với WebSocket của thành viên thứ hai. Không cần build desktop cho kịch bản này.

Dùng `node server/living/staging.mjs --places` với bản desktop `qa` và cấu hình staging để thử hai nút xác nhận quán. Kịch bản kiểm tra hai tài khoản, quyền sửa, chặn chốt khi chưa quyết định, phiên bản cũ, ô nhập quán, số lượt AI, WebSocket và rút đồng ý. Xem các ảnh `confirm-place`, `peer-review`, `place-kept`, `choose-place`, `place-saved` và `restored-place` của lần chạy.

Dùng `node server/living/staging.mjs --venue` để kiểm tra câu trả lời ngắn sau câu hỏi về quán, đề xuất chưa xác nhận và đổi món sau khi chọn quán. So sánh ảnh `expanded`, `folded` và `reopened` để kiểm tra vị trí tin nhắn và thanh cuộn. Thẻ nổi ở góc phải trên mọi chiều rộng nên có thể che một phần nội dung bên dưới khi mở.
