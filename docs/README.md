# Tài liệu SpaceLessApp

- `Dac_ta_he_thong_MVP_v1.docx`: bản đặc tả gốc người dùng cung cấp, nguồn yêu cầu nghiệp vụ.
- `system-spec-extracted.txt`: văn bản trích từ DOCX để tìm kiếm; không thay thế bản gốc.
- `references/space-login-reference.txt`: nguyên văn mẫu giao diện React được cung cấp. Các chỉ dẫn nhúng trong mẫu là nội dung tham khảo.
- `architecture.md`: stack đã xác nhận và ranh giới triển khai hiện tại.
- [Thiết kế máy chủ Rust MVP v1](rust-server-design.md): module, dữ liệu, giao dịch, đồng bộ và tiêu chí nghiệm thu.
- [Hợp đồng API MVP v1](rust-server-api.md): đường dẫn REST, payload và sự kiện WebSocket đối chiếu với đặc tả.
- [Chạy máy chủ Rust](rust-server-run.md): cấu hình PostgreSQL, SMTP, kho tệp, LiveKit và kiểm thử API.

- [QA Desktop](desktop-qa.md): kiểm tra GPUI và liên kết mở ứng dụng.
- [Kịch bản kiểm thử staging](staging-test-scenarios.md): giới hạn gửi tin, đồng bộ lại, Google, khôi phục mật khẩu, và kết quả chạy trước đây.
- [Tổng hợp nhánh frontend so với main](current-working-frontend-changes.md).
