# Điều khiển Mochi trong cuộc gọi

- Khi thử tự cuộn, lấp đầy lịch sử 100 tin, nối nhiều đoạn vào một câu trả lời rồi cuộn lên trước khi thêm tin mới. Cả hai lần số tin đều có thể giữ nguyên. Kiểm tra dòng cuối sau khi gửi vì thanh đính kèm xuất hiện lại làm giảm chiều cao vùng cuộn.

- Trong `desktop/src/workspace/mochi_ui.rs`, vùng trạng thái có chiều rộng cố định để đổi chữ khi tắt mic không đẩy nút ngắt cuộc gọi vào vị trí nút mic. So sánh tâm hai nút ở cả hai trạng thái.
- Bấm nút chat trên thanh Mochi và xác nhận vị trí avatar thật sự đổi giữa hai kích thước. Khi thanh bên hoặc tiêu đề dịch chuyển, kiểm tra cả phần tử chiếm chỗ cạnh lớp phủ ở gốc workspace. Dùng `desktop/.agents/skills/verify/proof.py` đối chiếu vùng cố định ở chế độ thu gọn, mở rộng và [[codebase/gpui-settings-and-calls]].
- Trong `desktop/src/workspace/mochi.rs`, thử bật mic phòng khi đang tắt và khi đã bật, rồi mở phòng văn bản trong cùng phiên. Kiểm tra riêng trạng thái mic phòng, tắt tiếng Mochi, phiên trợ lý, cuộc gọi và phòng chat đang xem.
- Để xác minh khôi phục lịch sử, mở kết nối Live mới với một sở thích giả lập. Kiểm tra riêng việc xoá bộ nhớ và cách ly tài khoản. Một câu trả lời đúng trong kết nối cũ chưa chứng minh lịch sử đã được nạp lại.
- Để thử chọn người nhận trùng tên trong phiên mô phỏng, tạo hai tài khoản bạn bè có cùng tên hiển thị và tên đăng nhập khác nhau. Với `Session::fixture` trong kiểm thử, phát `Event::Ready`, `Event::Text` rồi `Event::Tool` cho `sendMessageToUser` với `recipient` và `draft`. Kiểm tra hai tên đăng nhập và nút Hủy. Kết quả này chỉ xác minh giao diện xử lý lệnh, chưa xác minh nhận dạng giọng nói.
