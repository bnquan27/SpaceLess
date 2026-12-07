# Gmail SMTP trên máy local

Gmail cá nhân yêu cầu bật xác minh hai bước và tạo Mật khẩu ứng dụng Google. Không dùng mật khẩu đăng nhập Gmail và không gửi bí mật vào chat. Tham khảo: https://support.google.com/mail/answer/185833 và https://developers.google.com/workspace/gmail/imap/imap-smtp.

Trong terminal VS Code của SpaceLess-ui-old:

1. Chạy `npm run smtp:configure`, nhập Gmail gửi thư và App Password 16 ký tự không có khoảng trắng. Terminal ẩn mật khẩu. Credential được Windows DPAPI mã hóa tại `.runtime.local/gmail-credential.clixml`, chỉ tài khoản Windows đã tạo trên cùng máy giải mã được; thư mục này không được Git theo dõi.
2. Chạy `npm run smtp:check`. Lệnh kiểm tra chứng chỉ TLS và đăng nhập SMTP; không gửi email. Nếu thất bại, kiểm tra kết nối mạng/App Password.
3. Dừng backend đang chạy bằng Ctrl+C ở terminal của nó; chạy `npm run backend:gmail`. Chế độ này dùng smtp.gmail.com:465 với TLS, không dùng hộp thư local.
4. Chạy `npm run ui` trong terminal khác nếu giao diện chưa chạy. Mở http://127.0.0.1:1421/.
5. Đăng ký tài khoản app bằng email có thật của bạn hoặc cập nhật email của tài khoản hiện có. Sau đó đăng xuất → Quên mật khẩu → nhập đúng email đã đăng ký → kiểm tra Inbox/Spam → bấm liên kết → đổi mật khẩu → đăng nhập bằng username và mật khẩu mới. Email gửi thư và email nhận khôi phục có thể khác nhau.

Liên kết hiện trỏ http://127.0.0.1:1421/reset-password: phải mở trên chính máy đang chạy app, không mở từ điện thoại/máy khác. Khi triển khai nhiều máy cần URL frontend công khai phù hợp. Request gửi email vẫn áp dụng hạn mức 3 lần/email trong 15 phút và 20 lần/IP; response trung tính không chứng minh thư đã được giao tới Inbox.

Trạng thái: script và cấu hình đã chuẩn bị. Chỉ xác nhận gửi Gmail thành công sau khi người dùng nhập credential và nhận được email thật. Chưa lưu Gmail/App Password nào trong mã nguồn.

Các lệnh smtp:configure, smtp:check và backend:gmail tự tìm PowerShell 7, rồi dùng Windows PowerShell 5.1 có sẵn nếu không tìm thấy pwsh. Đã kiểm tra lưu/đọc credential DPAPI bằng dữ liệu giả trên Windows PowerShell 5.1.


Cập nhật kiểm thử 07/12/2026: cấu hình nhập lại đã xác thực TLS/SMTP Gmail thành công; backend được chuyển sang backend:gmail với DB spaceless_ui_review. Đã gửi POST forgot-password cho tài khoản review gắn với chính Gmail đã cấu hình và nhận HTTP 200. Cần người dùng kiểm tra Inbox/Spam để xác nhận giao nhận cuối; không coi HTTP 200 là chứng minh email đến hộp thư. Không lưu mật khẩu hoặc token trong báo cáo.

