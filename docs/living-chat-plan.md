# SpaceLess Living Chat — Bản đề xuất để cân nhắc

**16/12/2026 · Chưa quyết định triển khai · Bản đã rà soát.** Tài liệu độc lập với kế hoạch Echo. Chưa cấp ngân sách, kết nối nhà cung cấp hay cho phép gửi tin nhắn thật đi phân tích. Giá và hạn mức nhà cung cấp được đối chiếu với tài liệu công khai ngày 14–15/12/2026 và vẫn phải kiểm tra lại trước khi thử.

> Tiến độ trên nhánh này · [Công cụ và hướng dẫn Cổng 0](../tools/living/README.md). Chưa tích hợp vào ứng dụng hoặc cho phép phân tích tin thật.

## Quyết định cần cân nhắc

Living Chat giúp nhóm duy trì một bản thông tin chung từ những tin nhắn rời rạc. Ví dụ, Huy chỉ đi được sau 7 giờ. Khi Quân đề xuất đổi giờ xuất phát từ 7 giờ 30 xuống 6 giờ, thẻ kế hoạch giữ giờ đã chốt, hiển thị đề xuất mới và hỏi lại Huy. Người đọc có thể mở tin gốc để kiểm tra lý do.

**Khuyến nghị nếu muốn thử** — Xây nhỏ, đo sớm, dừng sớm: chỉ làm 3 tình huống đầu, chạy thử với nhóm tự nguyện, rồi mới quyết định làm đủ 12 tình huống. Mục tiêu là 0 đồng phí suy luận AI, không cài mô hình trên máy người dùng. Chi phí lớn nhất là công kỹ sư (ước tính 8–12 tuần công), không phải phí AI. Chi phí Worker, cơ sở dữ liệu, lưu trữ và vận hành vẫn tính riêng.

| Phương án | Lợi ích | Đánh đổi |
|---|---|---|
| Giữ nguyên SpaceLess | Không phát sinh công việc hoặc xử lý dữ liệu mới | Nhóm tiếp tục tự tổng hợp |
| Chỉ thẻ thủ công và mẫu, không AI | Không gửi dữ liệu ra ngoài, không cần xin đồng ý, không phí AI, dùng được ở mọi quy mô | Mất khả năng tự phát hiện thay đổi, vốn là giá trị cốt lõi; vẫn tốn công xây khối GPUI |
| Rust xử lý xác định + Workers AI Free | Một nhà cung cấp, dễ kiểm tra chi phí và quyền riêng tư; AI chỉ là lớp bổ sung trên nền thủ công | Hạn mức nhỏ (vài trăm lượt/ngày toàn hệ thống), dừng suy luận sớm hơn khi hết |
| Bổ sung Groq Free | Có đường dự phòng và model đối chiếu cho câu khó | Thêm bên nhận dữ liệu (lưu tại Hoa Kỳ), thêm đồng ý và kiểm thử chéo; chỉ cộng thêm khoảng 100 lượt/ngày mỗi model |

Chỉ cân nhắc Groq khi đo được thiếu hạn mức hoặc chất lượng tiếng Việt chưa đạt. Nếu yêu cầu bắt buộc là AI luôn hoạt động với quy mô không giới hạn và chi phí bằng 0, nên hoãn dự án.

## Việc cần xác minh trước khi bắt đầu

- Worker SpaceLess hiện ở gói Cloudflare nào (Free hay Paid). Điều này quyết định có giữ được mức 0 đồng hay không (xem phần ngân sách).
- Tin nhắn hiện được lưu dạng đọc được trên máy chủ hay mã hóa đầu cuối. Nếu có kế hoạch mã hóa đầu cuối, tính năng này mâu thuẫn và phải loại hoặc thiết kế lại.
- Nghĩa vụ pháp lý khi gửi nội dung chat cho nhà cung cấp ở nước ngoài (xem bước 1 phần quyền riêng tư).
- Model dự kiến còn trong danh mục nhà cung cấp và điều khoản cho phép dùng theo cách này.

## Trải nghiệm và phạm vi

Một thẻ tương tác trong dòng chat cập nhật tại chỗ. Bảng bên phải liệt kê việc cần xác nhận, thẻ đang hoạt động và đã hoàn thành. Mỗi thẻ có nguồn, lịch sử, hoàn tác và thao tác thủ công. Giữ nguyên vị trí cuộn, bản nháp và trạng thái đã đọc. Chỉ thông báo cho người bị ảnh hưởng khi cần quyết định.

Tám khối GPUI có thể ghép lại gồm danh sách, bảng, thành viên, lịch, bình chọn, sổ chi, bộ sưu tập và điều kiện. Mô hình chỉ đề xuất dữ liệu theo cấu trúc cho phép. Rust kiểm tra và thực thi. Không chạy mã do mô hình tạo.

| Đợt | Tình huống | Kết quả |
|---|---|---|
| 1 (thử nghiệm) | Rủ đi ăn, đặt đồ ăn, chia tiền | Giờ và người tham gia, đơn hàng theo người, công nợ VND |
| 2 | Rủ chơi game, chọn địa điểm, đi du lịch | Đội hình còn thiếu, bảng so sánh và phiếu bầu, lịch trình |
| 3 | Phân công bài tập, gửi tài liệu, thống nhất nội quy | Người phụ trách và hạn, tệp theo phiên bản, quy định hiện hành |
| 4 | Giới thiệu phim, gửi nhạc, chia sẻ meme | Danh sách xem, danh sách liên kết nhạc, bộ sưu tập ảnh |

Đợt 1 chỉ dựng các khối mà ba tình huống đầu cần. Các khối còn lại làm ở Đợt 2–4, sau khi qua cổng quyết định. Tình huống mới dùng lại các khối trên hoặc mở bảng trống. Không cam kết hiểu mọi cuộc trò chuyện. Bản đầu không tự đặt hàng, chuyển tiền, phát nhạc, thực thi nội quy hoặc đọc nội dung tệp. Mẫu dùng chung chỉ chứa cấu trúc được duyệt, không chứa dữ liệu của nhóm khác.

## Ngân sách AI và giới hạn thực tế

Các số dưới đây là giả định để so sánh, chưa đo trên tài khoản SpaceLess. Kiểm tra lại gói, hạn mức chung, điều khoản và model trước khi thử.

- [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) có 10.000 Neurons miễn phí mỗi ngày, làm mới lúc 00:00 UTC (7 giờ sáng ở Việt Nam). Gói Workers Free báo lỗi khi vượt mức. Gói Workers Paid tính 0,011 USD cho mỗi 1.000 Neurons vượt mức. Mức nội bộ đề xuất là 8.000 Neurons/ngày toàn hệ thống (chừa 20% cho sai lệch đo đếm và dịch vụ dùng chung) và 400/phòng/ngày.
- Chi phí mỗi lượt theo bảng giá ngày 14/12/2026, với 1.000 token đầu vào:

| Ứng viên | Token ra | Neurons/lượt | Tối đa/ngày toàn hệ thống | Tối đa/phòng/ngày |
|---|---|---|---|---|
| GPT-OSS 20B | 400 | 29,09 | 274 | 13 |
| GPT-OSS 20B | 1.000 (gồm token suy luận) | 45,45 | 175 | 8 |
| Gemma 4 26B A4B | 400 | 20,00 | 400 | 20 |

  GPT-OSS 20B là ứng viên đầu tiên nhưng là model suy luận, token suy luận thường tính như token đầu ra, nên dòng thứ hai là ước lượng thận trọng hơn. Gemma 4 26B A4B và các model rẻ hơn trong danh mục chỉ là ứng viên cần đo chất lượng tiếng Việt, chưa kết luận. Prompt thật (chỉ dẫn, lược đồ, ví dụ, trạng thái thẻ) thường dài hơn giả định 1.000 token, nên phải đo token đầu vào thực.
- Với 5 lượt/nhóm/ngày, công suất tương đương khoảng 35–80 nhóm tùy model. Mỗi phòng chỉ có 8–20 lượt/ngày nên AI phải được bộ lọc tiền kiểm gác cổng (bước 3). Giai đoạn thử giới hạn ở 10 phòng. Không phát hành rộng khi chưa có mô hình chi phí cho quy mô lớn hơn.
- Hạn mức làm mới lúc 7 giờ sáng trong khi giờ chat cao điểm thường là buổi tối. Chia ngân sách theo khung giờ (ví dụ không dùng quá 50% trước 18 giờ) để buổi tối không hết lượt, rồi đối chiếu giả định cao điểm bằng số liệu pilot.
- [Groq Free](https://console.groq.com/docs/rate-limits) là lựa chọn bổ sung. Theo bảng ngày 15/12/2026, mỗi model (GPT-OSS 20B, GPT-OSS 120B, Qwen3.8 27B) tối đa 100 yêu cầu/ngày, 10 yêu cầu/phút, 8K token/phút và 200K token/ngày, tính theo tổ chức. Không cộng hạn mức các model vào công suất cam kết. Groq chỉ thêm khoảng 100 lượt/ngày (khoảng một phần ba công suất Cloudflare) nên giá trị chính là dự phòng và đối chiếu chất lượng. Chỉ dùng sau khi bật [Zero Data Retention](https://console.groq.com/docs/your-data): mặc định Groq không lưu nội dung suy luận nhưng có thể ghi tạm tối đa 30 ngày để xử lý lỗi và chống lạm dụng, ZDR tắt khâu này. Dữ liệu Groq lưu nằm tại Hoa Kỳ. Đối chiếu lại trang Limits của tài khoản thật trước khi dựa vào số trên.
- **Điều kiện để giữ 0 đồng** — Chỉ bật suy luận nếu xác minh được nhà cung cấp chặn cứng khi hết miễn phí, không có mua thêm hoặc chuyển sang trả phí. Tài liệu giá của Cloudflare không nêu trần chi tiêu cứng cho gói Paid. Nếu Worker SpaceLess đang ở gói Paid, chọn một trong hai: tách phần suy luận sang tài khoản Workers Free riêng gọi qua REST API (kiểm tra điều khoản tài khoản trước), hoặc chấp nhận rủi ro có trần ước tính (ví dụ lỗi vòng lặp tiêu 1 triệu Neurons ≈ 11 USD) kèm cảnh báo chi phí. Bộ đếm ứng dụng không bảo đảm hóa đơn bằng 0.
- Trước mỗi yêu cầu, đặt giới hạn token đầu ra và mức suy luận thấp, giữ chỗ theo mức token tối đa, tính cả lần thử lại, đối soát mức tiêu thụ thực và kiểm soát đồng thời. Nếu không xác định được ngân sách còn lại, dừng gọi. Không tự động gửi lại lịch sử tồn đọng ngày hôm sau.
- Khi hết hạn mức, tiếp tục chat, tạo thẻ từ mẫu, bình chọn, thêm món, tính toán và sửa thủ công. Hiển thị trạng thái tạm ngừng phân tích và thời điểm làm mới ngay trên thẻ. Echo không dùng hạn mức này.

## Luồng xử lý và quyền riêng tư

1. **Quyền tham gia.** Mặc định tắt, không có đồng ý mặc định. Quản trị viên bật theo phòng chữ, chưa hỗ trợ DM. Từng người đồng ý riêng cho từng nhà cung cấp, sau khi được nói rõ dữ liệu gửi đi đâu, để làm gì và cách rút lại. Chỉ xử lý tin mới sau khi đồng ý. Loại trích dẫn, tên, trạng thái thẻ hoặc nguồn liên quan người chưa cho phép. Nếu không tách an toàn được, bỏ qua. Không chuyển sang Groq khi thiếu đồng ý cho Groq.
   - **Phòng chưa đồng ý đủ.** Bản thử nghiệm chỉ bật AI ở phòng mà mọi thành viên đang hoạt động đã đồng ý. Có người mới vào hoặc rút đồng ý thì AI tạm dừng cho phòng đó, thẻ vẫn dùng thủ công. Lý do: bỏ qua tin của một người sẽ làm thẻ thiếu dữ liệu và sổ chi tính sai. Chế độ chỉ phân tích một phần, kèm nhãn "thiếu dữ liệu của N người", chỉ xét sau pilot.
   - **Pháp lý.** Gửi nội dung chat cho nhà cung cấp ở nước ngoài là chuyển dữ liệu cá nhân xuyên biên giới. Luật Bảo vệ dữ liệu cá nhân (91/2025/QH15) và Nghị định 356/2025/NĐ-CP, có hiệu lực từ 1/1/2026, đặt yêu cầu về đồng ý (cấm thiết lập đồng ý mặc định) và đánh giá tác động chuyển dữ liệu. Cần người có chuyên môn xác định nghĩa vụ cụ thể của SpaceLess, kể cả các ngoại lệ cho doanh nghiệp nhỏ hoặc khởi nghiệp, trước khi pilot. Tài liệu này không phải tư vấn pháp lý.
2. **Gửi tin.** Worker Rust lưu tin như hiện tại và ghi tác vụ trong cùng giao dịch nếu đủ điều kiện. Không chờ AI. Durable Object xử lý theo phòng: gom tin 4 giây sau tin cuối, đóng lô chậm nhất 12 giây sau tin đầu của lô. Chống chạy trùng và khôi phục tác vụ gián đoạn qua lịch hiện có.
3. **Ưu tiên xử lý xác định.** Rust xử lý thao tác trực tiếp, mẫu đã duyệt, thời gian, số lượng, phép tính và việc đọc số tiền (k, tr, nghìn, triệu, 1tr2, 50.000đ...). Một bộ lọc tiền kiểm bằng Rust chỉ chuyển cho AI những lô tin có dấu hiệu cần hiểu ý định hoặc mâu thuẫn (giờ, ngày, tiền, số lượng, từ khóa đổi, hủy, chốt, dời, hoặc nhắc tới thẻ đang hoạt động). Trò chuyện thường không gọi AI. Bộ lọc phải được đo tỷ lệ bỏ sót. Dùng mã thành viên tạm, phần thay đổi và trạng thái tối thiểu. Không gửi tệp, URL ký hoặc lịch sử toàn phòng. Coi nội dung tin nhắn là dữ liệu, không phải chỉ dẫn. Tắt ghi nội dung yêu cầu và phản hồi vào log, không lưu phản hồi thô của mô hình, xóa nội dung trong tác vụ sau khi xử lý xong (chậm nhất 24 giờ). Cloudflare cam kết không lưu và không dùng nội dung suy luận để huấn luyện, nhưng nội dung ứng dụng tự ghi vào log hoặc bộ lưu trữ thì thuộc trách nhiệm của SpaceLess, theo [chính sách dữ liệu Cloudflare](https://developers.cloudflare.com/workers-ai/platform/data-usage/).
4. **Áp dụng.** Kiểm tra quyền, nguồn, phiên bản, cấu trúc và hạn mức trước khi gửi, kiểm tra lại quyền và phiên bản khi nhận kết quả. Chỉ tự cập nhật bản nháp rõ nghĩa thuộc người gửi và không liên quan tiền. Hỏi lại khi mơ hồ hoặc ảnh hưởng người khác. Mọi khoản tiền do AI đề xuất đều ở trạng thái nháp cho đến khi người trả tiền xác nhận. Người tổ chức chốt, quản trị viên duyệt nội quy, người nhận xác nhận thanh toán. Tính VND bằng số nguyên, phân bổ phần dư theo thứ tự ID ổn định, tổng công nợ bằng 0.
5. **Thay đổi nguồn.** Sửa, xóa tin hoặc thu hồi đồng ý sẽ hủy tác vụ liên quan, chặn kết quả đến muộn và đánh giá lại dữ liệu chưa xác nhận. Ẩn nguồn không còn quyền xem, kể cả trong lịch sử. Đánh dấu nội dung đã chốt cần kiểm tra thay vì tự sửa. Thu hồi không thể đảo ngược một yêu cầu đã gửi đi.

## Kế hoạch kỹ thuật nếu được duyệt

Mỗi cổng là điểm dừng được phép. Dừng ở Cổng 1 tốn khoảng 9 tuần lịch (phần lớn công là Đợt 1), thay vì đi hết mới biết nhu cầu.

| Giai đoạn | Công việc | Cổng |
|---|---|---|
| Tuần 1 | Thử trên hội thoại tiếng Việt tổng hợp, so sánh Rust thuần với Rust + Workers AI (GPT-OSS 20B và 1–2 model rẻ hơn). Đo token thực, số lượt, độ chính xác, hạn mức và độ trễ. | **Cổng 0:** dừng nếu không bảo đảm ngân sách hoặc chất lượng tiếng Việt chưa đạt |
| Tuần 2–3 | Migration PostgreSQL bổ sung cấu hình, đồng ý, thẻ JSONB có phiên bản, nguồn, lịch sử, tác vụ và mức sử dụng. Thẻ thủ công và mẫu chạy không cần AI. Thử với nhà cung cấp giả lập, lỗi mạng và yêu cầu trùng. | |
| Tuần 4–6 | GPUI cho Đợt 1, chỉnh tay, xác nhận, liên kết nguồn và cảnh báo mâu thuẫn. Lớp AI nằm sau cờ `living_chat_ai_enabled`. | |
| Tuần 7–9 | Staging, rồi pilot 14 ngày với 5–10 nhóm tự nguyện, chỉ Đợt 1. | **Cổng 1:** có mở rộng hay không (xem điều kiện bên dưới) |
| Tuần 10–13 | Hoàn chỉnh tám khối, đủ 12 tình huống, lịch sử, hoàn tác. Chỉ thêm Groq nếu có bằng chứng cần thiết và được duyệt. | |
| Tuần 14 | Staging toàn bộ, bật dần theo phòng, xem xét phát hành. | **Cổng 2:** phát hành |

Ước tính 8–12 tuần công cho một kỹ sư quen dự án, chưa đo thực nghiệm. Lịch 14 tuần gồm thời gian chờ pilot và phản hồi, có thể kéo dài thêm.

API dự kiến dưới `/api/v1/rooms/{room_id}/living` gồm GET/PUT `settings`, PUT `consent` (gồm cả thu hồi), GET/POST `cards`, GET `cards/{id}` và `cards/{id}/history`, POST `cards/{id}/actions` (xác nhận, hoàn tác, chỉnh tay) và GET `usage` (số liệu tổng hợp cho quản trị viên). Cập nhật kèm phiên bản và khóa chống lặp. Phát sự kiện tạo, sửa, lưu trữ và đổi cấu hình qua outbox/WebSocket. Tải lại thẻ khi thiếu phiên bản, giữ tương thích client cũ.

## Điều kiện quyết định tiếp tục

- **Bộ đánh giá.** Ít nhất 300 hội thoại tổng hợp, gồm tối thiểu 150 hội thoại thường (không có việc cần tạo hay đổi thẻ) và 150 hội thoại có việc cần xử lý, chia đều theo tình huống. Tách tập đánh giá khỏi tập chỉnh prompt. Phải có câu đùa, phủ định, sửa ý, nhiều chủ đề, chỉ dẫn đánh lừa AI, tiếng Việt không dấu, viết tắt, teencode và lẫn tiếng Anh. Do ít nhất hai người viết và gán nhãn, không để chính model đang thử tự sinh bộ đánh giá. Bổ sung hội thoại thật đã được đồng ý từ pilot.
- **Mục tiêu đề xuất.** Độ chính xác tạo thẻ ≥95%, nhận diện thay đổi rõ nghĩa ≥90%, tạo nhầm trên hội thoại thường ≤2%, tỷ lệ bộ lọc tiền kiểm bỏ sót việc cần xử lý ≤5%. Báo cáo kèm khoảng tin cậy: 0 lỗi trên 150 hội thoại thường mới chỉ cho giới hạn trên khoảng 2%, 3 lỗi đã chạm mức đó.
- **An toàn.** Đúng toàn bộ phép tính tiền trong bộ thử. Đọc số tiền từ tin nhắn đúng ≥99% trên ít nhất 100 cách viết khác nhau, và mọi khoản tiền vẫn qua xác nhận. Không hành động nhạy cảm thiếu xác nhận, không gửi dữ liệu chưa đồng ý. Kiểm tra JSON lỗi, mất mạng, thu hồi quyền giữa tác vụ, hết quota và xung đột chỉnh sửa.
- **Hiệu năng và giao diện.** Độ trễ gửi tin tăng thêm tại p95 ≤50 ms. Thẻ cập nhật tại p95 ≤8 giây sau khi lô tin đóng, tức khoảng 12 giây kể từ tin cuối, tối đa 20 giây trong trường hợp chờ dài nhất. Kiểm tra GPUI ở 760 × 700, DPI 100–150%, Telex/VNI, bàn phím và cuộn lịch sử. Giữ cùng giám khảo qua các vòng theo [quy trình GPUI](gpui-rewrite-prompt.md#vòng-giám-khảo).
- **Cổng 1 sau pilot.** Chỉ đo số liệu tổng hợp: tỷ lệ nhóm quay lại tuần hai, số lần phải sửa, hoàn tác hoặc bỏ thẻ do AI tạo, thời gian tổng hợp tiết kiệm được (khảo sát ngắn), số lần hết hạn mức. Mốc tham khảo là ≥50% nhóm dùng lại. Mẫu 5–10 nhóm quá nhỏ để kết luận thống kê, nên kèm phỏng vấn 3–5 nhóm. Nếu nhóm chỉ dùng mẫu thủ công, cân nhắc giữ mẫu và ngừng phần AI. Dừng pilot ngay nếu có một sự cố gửi dữ liệu chưa đồng ý hoặc ghi sai tiền khi chưa xác nhận.
- **Phát hành.** Theo thứ tự migration tương thích ngược, Worker staging, desktop QA, bộ cài Windows, bật dần theo phòng. Tắt riêng AI bằng `living_chat_ai_enabled` khi lỗi nhà cung cấp. Tắt toàn bộ `living_chat_enabled` khi lỗi dữ liệu, dừng tác vụ và để thẻ ở chế độ chỉ đọc.