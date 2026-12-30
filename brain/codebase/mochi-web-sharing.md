# Tra cứu và duyệt gửi nội dung từ Mochi

- Tra cứu cá nhân không có người nhận chỉ trả lời hoặc hiển thị ảnh. Thử cùng truy vấn với đích gửi cụ thể và kiểm tra sự kiện giao tin riêng. Với kết quả văn bản, đối chiếu cả đoạn trích, liên kết nguồn và phản hồi bằng giọng nói.
- Trong `server/cloudflare-api/staging-screen/research.mjs`, kiểm tra cả kích thước tự nhiên và kích thước hiển thị để loại icon nhỏ. Chờ giải mã ảnh rồi chụp riêng ảnh xem trước để tránh dính nhãn của trang. Thử cả khi thiếu ảnh.
- Tin riêng, tin phòng, trả lời và nội dung web đều qua `show_review` trong `desktop/src/workspace/mochi/share.rs`. Kiểm tra hai cách xác nhận bằng nút gắn với phiên và bản nháp hiện tại hoặc bằng lượt nói bắt đầu sau khi hiện bản nháp. Một lệnh `confirmWebMessage` đơn lẻ chưa đủ để gửi.
- Khi thử trên desktop, dùng phòng cục bộ và bản nháp dài hơn khung cuộn. Đếm POST đến phòng trước khi duyệt và sau khi hủy. Trả 503 ở lần gửi đầu, kiểm tra người nhận và hai nút vẫn hiện, rồi xác nhận lại. Đối chiếu nội dung và `client_id` của hai lần gửi. Phân biệt lỗi tạm thời với mất quyền gửi.
- Khi người dùng đổi ý, kiểm tra trạng thái duyệt trên desktop độc lập với phản hồi bằng lời của Gemini. Thử từ chối lặp lại rồi yêu cầu mới ở lượt tiếp theo và đổi nội dung ngay trong một lượt. Đối chiếu nội dung POST sau khi xác nhận bản mới để phát hiện gửi nhầm bản cũ.
- Đổi ảnh là chỉnh sửa bộ ảnh đang hiển thị. Lọc trùng theo nội dung trước khi đổi vị trí ảnh, giữ yêu cầu ban đầu và trạng thái duyệt. `draft_updated` và `ignored` không được kích hoạt thêm lời nhắc trong `desktop/src/assistant/live.rs`.
- Xem [[codebase/mochi-browser-sessions]] khi hai yêu cầu dùng chung kết quả và [[codebase/mochi-vietnamese-speech]] khi kiểm tra câu xác nhận.
