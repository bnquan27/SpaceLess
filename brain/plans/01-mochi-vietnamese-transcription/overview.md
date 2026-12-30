# Mochi chép đúng tên riêng và từ tiếng Việt

## Mục tiêu

Giữ Gemini 4 Live và toàn bộ luồng gọi công cụ. Giảm lỗi tên, dấu, từ đồng âm và thuật ngữ tiếng Anh trong câu tiếng Việt. Giữ cách nói địa phương của người nói. Đo riêng chữ Gemini trả về và chữ người dùng nhìn thấy.

Đã triển khai bốn giai đoạn trong mã nguồn. Từ điển và ví dụ vẫn thuộc phạm vi QA. Desktop hỗ trợ sửa dòng đã đóng và ghi nhớ cụm từ cục bộ theo kênh. Chưa đủ bản ghi để quyết định thay đổi cấu hình Gemini đang phát hành. Xem [[codebase/mochi-vietnamese-speech]].

## Phạm vi và ràng buộc

- Giữ nguyên micro, VAD, `vi-VN`, `en-US`, token Worker, khai báo công cụ, đối số, ID, thứ tự, hủy, phản hồi, bản nháp và xác nhận. Không thêm công cụ, gọi lại, chặn hay đợi bản chép trước khi xử lý lệnh.
- `receive` chuyển `Event::Text` và `Event::Tool` riêng. `Mochi::transcribe` ghép chữ gốc vào `messages` và `utterance`. `context()` và `Memory` dùng `messages`. `review_voice` và các điều kiện duyệt dùng `utterance`. Không ghi chữ sửa vào bất kỳ đường nào kể trên. Xem [[codebase/mochi-web-sharing]].
- Từ điển có thể đổi chữ gốc mà ứng dụng dùng để duyệt gửi. Ví dụ trong chỉ dẫn hệ thống có thể đổi quyết định của Gemini. Giữ cấu hình Live đang phát hành cho mọi phiên người dùng. Chỉ thử cấu hình khác trong QA tách biệt. Vượt ngưỡng thử nghiệm chỉ đủ để đề nghị xem xét phát hành riêng.
- Chọn sửa tại `mochi_panel` vì có thể đối chiếu cùng một luồng sự kiện trước và sau. Sửa ngay trong `transcribe` làm thay đổi lịch sử và xác nhận. Thêm một mô hình riêng đòi hỏi thêm dữ liệu, tài nguyên và thời gian chờ. Cả hai nằm ngoài kế hoạch.
- Dữ liệu cá nhân hóa chỉ ở máy hiện tại. Không đưa danh bạ thật, lời sửa hay ví dụ của người dùng vào prompt. Trong QA chỉ dùng danh tính thử nghiệm và câu đã được phép dùng.

## Bốn giai đoạn

| Giai đoạn | Các bước theo thứ tự | Kết quả cần có |
| --- | --- | --- |
| 1. Từ điển động | [[plans/01-mochi-vietnamese-transcription/1a-score]], [[plans/01-mochi-vietnamese-transcription/1b-replay]], [[plans/01-mochi-vietnamese-transcription/1c-vocabulary]], [[plans/01-mochi-vietnamese-transcription/1d-session]] | Số liệu đối chứng, danh sách từ theo phiên và cấu hình QA |
| 2. Ví dụ lỗi | [[plans/01-mochi-vietnamese-transcription/2a-examples]], [[plans/01-mochi-vietnamese-transcription/2b-evaluation]] | Kết luận riêng về tác dụng của ví dụ và từ điển |
| 3. Sửa có chọn lọc | [[plans/01-mochi-vietnamese-transcription/3a-correction]], [[plans/01-mochi-vietnamese-transcription/3b-display]] | Chỉ đổi cách hiển thị lời người dùng đã nói xong |
| 4. Cá nhân hóa | [[plans/01-mochi-vietnamese-transcription/4a-storage]], [[plans/01-mochi-vietnamese-transcription/4b-editor]], [[plans/01-mochi-vietnamese-transcription/4c-reuse]] | Sửa một lần, ghi nhớ khi chọn, xem lại và xóa theo tài khoản |

Giai đoạn 3 dùng bộ đo ở 1a và 1b, không phụ thuộc kết quả tích cực ở 1d hoặc 2b. Giai đoạn 4 dựa trên cơ chế hiển thị của 3b. Mỗi bước có thể dừng ở bản thử nghiệm riêng. Xem [[plans/01-mochi-vietnamese-transcription/metrics]] để biết tiêu chí chọn hoặc loại từng thay đổi.

## Kiểm chứng và kỹ năng

Áp dụng `brain` và `plan` để quản lý kế hoạch. Khi triển khai, dùng `verify` tại `desktop/.agents/skills/verify` cho GPUI và Mochi. Xem [[plans/01-mochi-vietnamese-transcription/testing]] để chạy kiểm tra tĩnh, thử ứng dụng thật và đối chiếu bằng chứng. Các lệnh chính chạy từ gốc dự án.

- `node --test desktop/check-workspace-layout.mjs`
- `du -sh desktop/target` trước mỗi lần Cargo biên dịch. Nếu trên 10 GB, dọn các sản phẩm biên dịch cũ trước.
- `cargo test --manifest-path desktop/Cargo.toml --locked --features qa --bin spaceless -- mochi assistant::`

[Google mô tả từ điển cho Gemini Live](https://aistudio.google.com/docs/live-api/capabilities) và [thứ tự sự kiện trả về](https://aistudio.google.com/api-reference/live). [LifeMate ghép bản chuẩn với bản nhận diện](https://github.com/Datyth/Lifemate-Challenge/blob/main/scripts/data/prepare_agent_sft.py). Mochi dùng các cặp này để đo lỗi và chọn ví dụ.
