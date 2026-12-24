# Living Chat · 24/12/2026

Đã triển khai Worker từ `cfa1d2e` trên `bnquan27/living-chat` lên staging. Phiên bản `799cd3e1-88bf-4a3a-a890-eba7b31914fd` nhận 100% lưu lượng của `spaceless-staging-living`. Đã đối chiếu SHA-256 của JavaScript và WASM với gói Wrangler. Hai nhánh chưa hợp nhất. Hoãn thử nghiệm người thật đến khi có nhóm tự nguyện.

## Đánh giá hội thoại tổng hợp

Hai subagent độc lập `label_a` và `label_b` chỉ nhận `blind.jsonl` và hướng dẫn chấm. Hai tệp nhãn trùng 400/400. Cùng họ mô hình và cùng dữ liệu tổng hợp có thể dẫn đến thiên lệch giống nhau. Các câu được xáo thứ tự và có một số mẫu diễn đạt lặp lại. Không suy rộng tỷ lệ này ra người dùng thực.

| Nhóm | Lần đầu | Sau chỉnh luật |
| --- | ---: | ---: |
| Hẹn ăn | 82/100 | 94/100 |
| Gom món | 100/100 | 100/100 |
| Chia tiền | 100/100 | 100/100 |
| Chat thường | 90/100 | 99/100 |
| Chat thường làm đổi thẻ | 4/100 | 1/100 |

Lần đầu trả về null ở bước trích tên món phụ trợ. Lần cuối dùng cả sáu phản hồi Llama lưu sẵn. Đã xem thống kê lỗi tổng hợp trước khi sửa luật. Kết quả sau chỉnh luật là lần đo lại, cần một bộ mới để xác nhận độc lập. Còn sai các ca 65, 80, 148, 174, 231, 285 và 319. Ca 80 tạo nhầm thẻ.

M, O, E, N tương ứng hẹn ăn, gom món, chia tiền, trò chuyện. C, U, Q, I tương ứng tạo, cập nhật, hỏi lại, bỏ qua. Chấm cả nhóm và hành động qua Worker, gồm các thẻ có sẵn được dựng bằng tin nhắn trước. Với tám ca cần chọn dòng, kiểm tra giữ nguyên đơn rồi chọn một dòng, xác nhận dòng đó thay đổi và các dòng khác giữ nguyên. Điểm theo nhóm không xác nhận mọi trường trích xuất, giá tiền, giờ hay tên món đều chính xác.

Từ `server/living`, chuẩn bị WASM và patterns theo README. Chạy `node acceptance.mjs` dùng cache trong target. Để tạo cache mới, `node acceptance.mjs --prepare` cần CLOUDFLARE_ACCOUNT_ID và CLOUDFLARE_API_TOKEN, gửi dữ liệu tổng hợp tới Workers AI và tiêu tốn hạn mức. Cache gồm blind.bin, scenarios.json và extractions.json. Báo cáo chi tiết kèm mã băm nằm ở `target/acceptance.json`. Chỉ dùng các tệp nhãn theo thứ tự ID từ 1 đến 400.

## Quyền riêng tư và kiểm thử

Câu hỏi chọn món đi qua phản hồi HTTP của người gửi. Chỉ ID yêu cầu, phiên bản và ID lựa chọn được gửi khi xác nhận. Văn bản trả lời được đối chiếu tại GPUI. Nút bỏ qua đóng hộp cục bộ. Worker từ chối yêu cầu sau hai phút, sau khi phiên bản thẻ thay đổi hoặc quyền bị rút. Không phát câu hỏi qua WebSocket. Thao tác xác nhận không chạy lại mô hình.

- `node --test verify.mjs` đạt 50/50. `node meals/eval.mjs` đạt 76/76. `node cross.mjs` đạt 600/600 trên tập phát triển cũ. `node check.mjs DATA` khớp 600/600 dự đoán tham chiếu.
- `node server/living/staging.mjs --private` chạy ba tài khoản thử trên staging và đã qua sau khi triển khai. Lần kiểm tra trước đó dùng bản đóng gói Wrangler chạy trong Miniflare cục bộ, vector thật lưu sẵn và API staging thật. Đã kiểm tra phiên bản cũ, người khác xác nhận, xác nhận lặp, quyền riêng tư, kết nối lại, phòng đối chứng và rút quyền. Đã xóa ba tài khoản thử. Lượt trực tiếp trên staging cũng đã qua và dọn đủ ba tài khoản.
- `node server/living/staging.mjs --private-ui` chạy bản GPUI QA ở cửa sổ nhỏ, tỷ lệ 100%. Tài khoản Nam bấm dòng trà đào để đổi M thành L, sau đó gõ “matcha ấy” trong hộp riêng và nhấn Enter để đổi Matcha Latte từ M thành XL. GPUI của Huy hiển thị đúng hai dòng, lịch sử phòng chỉ có bốn tin công khai của Nam. Hai thao tác xác nhận không phát sinh lượt phân tích bổ sung. Đã dọn ba tài khoản. Ảnh cục bộ ở `desktop/target/lcqa_676dfeb684d3/` gồm before, choice, button, text, resolved và peer.
- Desktop QA qua 134, bỏ qua 4. Với đường dẫn dài trên Windows, dùng LK_CUSTOM_WEBRTC trỏ đến thư mục win-x64-release có sẵn trong .tools/w. Trước mỗi lần build kiểm tra dung lượng target.

## Kiểm tra tích hợp

Nhánh hiện tại ở `605cb7d` là tổ tiên của `797450e`. Git merge-tree giữa hai commit sạch. Áp thêm phần chat chưa commit và các tệp mới perf.rs, notices trong worktree tách rời phát hiện hai điểm cần xử lý khi hợp nhất thật.

1. Trong `desktop/src/workspace/chat/plan.rs` giữ cả bảng responses của Living Chat và bộ nhớ đệm parsed của nhánh chat.
2. Trong `desktop/src/workspace/chat/living.rs` ở luồng QA đổi lời gọi sang `s.show(false, w, cx)` khi nhận chữ ký show mới có tham số jumping.

Bản ghép thử qua 139 kiểm thử, bỏ qua 5. Hai điểm này chỉ được xử lý trong bản ghép thử. Bài verify-messages của cả hai phiên bản qua với API staging sau khi chuẩn hóa Z và +00:00 và số chữ số thập phân, giữ đến micro giây. Bài kiểm tra này không chạy binary API được build mới từ mã ghép. Phải kiểm tra lại nếu một trong hai nhánh thay đổi.
