# Vòng đời phiên duyệt web của Mochi

- Trong PR #39 (`8c4e189`), `MochiBrowser` quản lý một trình duyệt cho mỗi tài khoản trên các thiết bị. `server/cloudflare-api/staging-screen/browser.mjs` dùng Playwright `connect()`. Với kết nối này, `browser.close()` chỉ ngắt máy khách. `browser-session.mjs` gọi `binding.closeSession(id)` để kết thúc phiên Cloudflare.
- Hai phút là thời gian không hoạt động tính lại sau thao tác trình duyệt thành công. Đọc từ cache không gia hạn. Khi danh sách tên miền được phép thay đổi, phiên cũ phải đóng trước khi cấp phiên mới vì quyền truy cập gắn với phiên.
- Dùng lại phiên vẫn có thể tải lại trang. Không dựa vào việc biểu mẫu còn nguyên khi xử lý lệnh tiếp theo.
- Phiên trình duyệt và cache SQLite dùng chung một alarm. Với phiên đang dùng, `scheduleExpiry()` chọn hạn sớm hơn giữa phiên và cache. Khi đang cấp phiên hoặc chờ thử đóng lại, giữ lịch phục hồi. Cache hết hạn trước không được làm đóng phiên còn dùng được.
- Kiểm tra giới hạn trước khi giữ chỗ. Nếu `acquire()` trả 429, dọn chỗ đã giữ. Đóng xong một phiên vẫn có thể chưa được cấp phiên mới ngay. Khi chuyển phản hồi qua `server/cloudflare-api/src/assistant.rs`, sao chép headers trước khi `no_store` sửa chúng để giữ đúng mã lỗi từ Durable Object.
- Với [[codebase/mochi-web-sharing]], chỉ chia sẻ kết quả tra cứu chung giữa các yêu cầu đồng thời. Tạo phản hồi riêng cho từng bên. Thử cả hai thứ tự đến và so sánh với lần đọc cache tiếp theo để phát hiện trường `photos` thừa trong câu trả lời trực tiếp.
- Trong `server/cloudflare-api/staging-screen/`, chạy `node --test check-browser.mjs check-sqlite-cache.mjs`. Tạo lại đối tượng trên cùng cơ sở dữ liệu để kiểm tra đọc từ SQLite sau khi mất cache RAM, giữ nguyên hạn gốc và không mở trình duyệt mới.
