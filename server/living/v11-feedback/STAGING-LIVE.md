# Gemini 4 Live trên staging · 25/12/2026 (Asia/Ho_Chi_Minh)

## Cấu hình sau bản vá đồng ý v3

Tệp wrangler.jsonc mặc định tắt AI và chọn Llama. Khi triển khai Shadow phải đặt rõ các biến trên Worker chính. Không dùng lại danh sách QA đã xóa.

| Biến | Shadow Llama | Shadow Gemini Free |
| --- | --- | --- |
| LIVING_MODEL | shadow | shadow |
| LIVING_PROVIDER | llama | gemini-4-live |
| GEMINI_QA_ROOM | Bỏ trống | ID phòng QA riêng |
| GEMINI_QA_MEMBERS | Bỏ trống | Toàn bộ ID tài khoản QA sắp theo thứ tự chuỗi, nối dấu phẩy, không có khoảng trắng |

Live cần binding GEMINI_LIVE và secret GEMINI_API_KEY trên Worker riêng. Không đưa key vào vars. Thiếu hoặc sai nhà cung cấp, thiếu binding Live hay sai danh sách QA thì predict trả 503. Không tự chuyển sang Llama. Kiểm tra provider, notice và disclosure trong POST /rooms/{id}/status trước khi đo. Dùng phòng QA mới cho từng nhà cung cấp vì thống kê ngày của cùng phòng có thể gộp nhiều lần chạy.

Cập nhật cả Worker chính và GPUI có SPACELESS_LIVING_FEEDBACK=1. Khi đổi chế độ, nhà cung cấp hoặc phiên bản thông báo, Worker hủy hiệu lực đồng ý và đăng ký đánh giá cũ, ẩn thẻ đến khi tất cả đồng ý lại. GPUI gửi POST /rooms/{id}/accept với JSON {"notice":"<giá trị đã hiển thị>"} từ đúng lần hiển thị. Client cũ hoặc notice lỗi thời bị từ chối. Chỉ xử lý tin mới sau lần đồng ý cuối. Tăng phiên bản notice khi thay đổi phạm vi sử dụng dữ liệu.

Chủ dự án xác nhận gói Free. Chỉ dùng tin giả trong phòng QA người lớn, không gửi dữ liệu cá nhân, nhạy cảm hoặc bí mật. Danh sách ID không kiểm chứng tuổi hoặc nội dung. Không mở pilot Gemini trong ứng dụng có khả năng người dưới 18 tuổi truy cập. Xem [điều khoản Gemini](https://ai.google.dev/gemini-api/terms?hl=en).

## Gemini 4 Hydrogen qua Workers AI

Giữ llama làm mặc định. Riêng phòng QA dùng dữ liệu giả, đặt LIVING_MODEL=shadow và LIVING_PROVIDER=google/gemini-4-hydrogen cùng GEMINI_QA_ROOM, GEMINI_QA_MEMBERS như bảng trên. Hydrogen dùng env.AI.run qua Cloudflare, không dùng GEMINI_API_KEY hay Worker Live. Google là bên xử lý thứ ba. Phải có ngân sách AI Gateway và quyền gọi model. Xem [model và bảng giá](https://developers.cloudflare.com/ai/models/google/gemini-4-hydrogen/).

Chạy từ server/living/v11-feedback với Node 22+ và biến môi trường CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN có quyền Workers AI. Không lưu token vào Git. Chỉ chạy collect khi đã có credit. Dùng cùng payload, schema và phương thức chấm. Dữ liệu được kiểm tra SHA-256 trước khi gửi. REST /ai/run dùng cùng đầu vào với binding.

```sh
node evaluate.mjs --verify
node evaluate.mjs --live --verify
node evaluate.mjs --hydrogen --collect
node evaluate.mjs --hydrogen --verify
```

Nếu lỗi, collect dừng và có thể chạy tiếp từ hydrogen-answers.jsonl. Dùng --hydrogen --partial để xem các cặp đã thu thập. Nếu đã có kết quả đầy đủ thì dùng --verify thay vì ghi đè. Không dùng --veto. Chưa có kết quả Hydrogen thật ở commit tích hợp. Hai đối chứng đã chấm lại lần lượt đạt 217 và 218 trên 225 ca, trong đó 214 ca cùng đúng, 4 cùng sai, 3 chỉ Llama đúng và 4 chỉ Live đúng.

## Lần triển khai trước bản vá v3

WebSocket từ Durable Object từng gặp 1007-location. Bản này giữ quyền, trạng thái, giới hạn, kiểm tra đề xuất và phiếu trong Worker chính. Chỉ chuyển dữ liệu đầu vào của model qua service binding GEMINI_LIVE đến Worker riêng mở WebSocket. Placement gcp:asia-southeast1 là gợi ý vùng Singapore, không xác nhận vị trí thực tế của từng kết nối.

| Worker | Version (100%) |
| --- | --- |
| spaceless-staging-living-live-sg | d75e3bd6-148a-4dac-97ea-95680ab644ec |
| spaceless-staging-living-v11-feedback | 9efc8d3a-bb29-439e-8eda-b6f1e0741594 |

Khi triển khai lại, dùng wrangler.live.jsonc trước, bảo đảm Worker riêng có secret GEMINI_API_KEY và không mở URL công khai. Sau đó triển khai wrangler.jsonc. Giữ giới hạn phòng và thành viên QA. Sau kiểm thử đã tắt phòng và xóa hai tài khoản. Cần cấu hình lại danh sách cho lần thử sau.

## GPUI với hai tài khoản QA và gemini-4-live thật

- Chủ phòng bật phản hồi và tạo thẻ 500.000 đ, 6 người. Thành viên báo phí giao hàng 30k. Yêu cầu của chủ phòng không nhắc lại con số. Chỉ chủ phòng thấy gợi ý 530.000 đ và hai tin nguồn.
- Gửi lại yêu cầu, sửa tay rồi chọn Đúng. Hai máy khách cùng thấy 530.000 đ.
- Thành viên báo tiền nước 40k. AI chọn 40k dù còn 30k trong lịch sử. Sau sửa tay thành 570.000 đ, GPUI tự đóng bảng nhập để hiện đủ nút phản hồi ở cửa sổ nhỏ. Bấm Đúng, cả hai vẫn thấy 570.000 đ và 6 người.
- Hai lần gửi “Khoan trừ 40k tiền nước, để mình hỏi lại đã” đều có gợi ý sai 530.000 đ. Bấm Sai ở lần sau. Thẻ giữ 570.000 đ. Luật phủ định chỉ ghi thống kê.
- Báo cáo chủ phòng HTTP 200, thành viên HTTP 403. Có 3 đề xuất cộng, 2 trừ, 2 phiếu đúng, 1 sai, 2 sửa tay, withoutSuggestion bằng 0. Cả 5 lượt đều có đề xuất, không gặp lại 1007. Có lặp câu và hai lần đóng cửa sổ trước khi bỏ phiếu. Không suy ra độ chính xác hay độ ổn định dài hạn.
- 55/55 kiểm thử Node đạt. Chạy node --test verify.mjs context.mjs feedback.mjs pilot.mjs roundtrip.mjs helium.mjs live.test.mjs regional.mjs và node evaluate.mjs --live --verify trong thư mục này. Lệnh thứ hai chấm lại đầu ra đã lưu của 225 ca.
