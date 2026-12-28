# Tìm kiếm tin nhắn trên GPUI

Kênh và DM dùng chung `Workspace::room_search`. Danh sách kết quả và `Search::refresh` cùng dùng `Kind::line`. Kiểm tra F3 sau khi sửa tin hoặc tải thêm lịch sử. Khi cột kết quả đang mở, Ctrl+F chọn lại từ khóa. Chọn tin thứ hai, thử điều kiện đầu tiên rồi hủy để kiểm tra vị trí chọn. Mở bộ lọc từ Video và áp dụng nguyên trạng phải giữ tab Video.

Tin nhắn lưu lượt đề cập dưới dạng `@username`. Đối chiếu tên đăng nhập trong văn bản do `Rich::parse` trả về, bỏ qua vùng liên kết. Dùng `clock::day` cho ngày gửi để khớp múi giờ người dùng chọn.
