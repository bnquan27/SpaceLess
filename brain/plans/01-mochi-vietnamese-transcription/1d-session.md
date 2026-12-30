# 1d. Truyền từ điển vào phiên QA

Quay lại [[plans/01-mochi-vietnamese-transcription/overview]]

## Mục tiêu

Đo riêng ảnh hưởng của `inputAudioTranscription.customVocabulary` trên Gemini 4 Live. Giữ cấu hình hiện hành khi không chọn phép thử.

## Dữ liệu

`Vocabulary` thuộc vòng đời cuộc gọi. Một lựa chọn QA rõ ràng quyết định có dùng từ điển hay không. Bản phát hành và bản QA mặc định đều tắt.

## Thay đổi

- `desktop/src/workspace/mochi.rs`. Tạo danh sách tại `Action::Start` sau khi biết tài khoản. Chỉ dùng tài khoản thử được chỉ định. Hủy danh sách khi ngắt hoặc quên.
- `desktop/src/assistant/mod.rs`. Chuyển danh sách riêng qua `Session::start`. Không nhúng vào `Memory`, lịch sử hoặc lệnh thoại.
- `desktop/src/assistant/live.rs`. Chuyển qua `run` và `connect_voice` đến `setup`. Bỏ hẳn trường nếu trống. Khi đổi giọng, dùng lại danh sách của cuộc gọi thử. Nếu quyền hoặc kênh đổi, kết thúc lượt thử và khởi tạo cuộc gọi mới với ngữ cảnh mới. Không tự kết nối lại để cập nhật từ.

Dùng cấu hình phiên khi bắt đầu, giữ nguyên prompt, VAD, lịch sử và công cụ. Không sửa Worker. Nếu dịch vụ từ chối cấu hình, ghi nhận lỗi thiết lập, đóng phép thử và chạy đối chứng riêng. Không tính lỗi kết nối thành câu trống.

## Kiểm chứng

- Tĩnh. Chạy Rust thường và QA theo [[plans/01-mochi-vietnamese-transcription/testing]]. Giữ `vietnamese_setup_supports_pauses_without_vocabulary_bias` cho cấu hình mặc định.
- Tự động. So JSON mặc định và biến thể sau khi bỏ đúng trường mới. Thử danh sách trống, phiên có lịch sử và đổi giọng lúc tắt mic.
- Chạy thử. Mở cuộc gọi trên desktop, đọc tên thử, đổi giọng và mở cuộc gọi mới ở kênh khác. Kiểm tra mic, lịch sử, quyền và các ca phủ định trong [[plans/01-mochi-vietnamese-transcription/testing]].
