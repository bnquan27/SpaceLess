# Tìm kiếm tin nhắn trên GPUI

Kênh và DM đều mở `Workspace::about`. Danh sách kết quả và `Search::refresh` dùng chung `Filters::line` và `Filters::files`. Khi thay đổi điều kiện tìm, kiểm tra cả F3 sau khi sửa tin hoặc tải lịch sử. Một tin có nhiều tệp có thể có nhiều hàng trong hộp tìm kiếm nhưng chỉ có một điểm dừng F3.

Tin nhắn lưu lượt đề cập dưới dạng `@username`. Đối chiếu tên đăng nhập trong văn bản do `Rich::parse` trả về, bỏ qua vùng liên kết. Dùng `clock::day` cho ngày gửi để khớp múi giờ người dùng chọn.
