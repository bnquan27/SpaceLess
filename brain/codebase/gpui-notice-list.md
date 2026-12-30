# Hiệu năng danh sách thông báo GPUI

- Trong `desktop/src/workspace/notices.rs`, số hàng được vẽ có thể rất nhỏ mà mỗi khung hình vẫn tốn thời gian nếu danh sách đăng ký focus cho mọi hàng. Khi đổi hàng có focus, kiểm tra cách `splice_focusable` bỏ đăng ký hàng cũ và thêm hàng mới.
- Dùng `large_list_frames` trong `desktop/src/workspace/notices/perf.rs`. Đo cả thời gian vẽ và số hàng được vẽ với focus ở nút Đóng. Sau đó cuộn hàng có focus ra ngoài màn hình, chờ khung hình kế tiếp và kiểm tra đường quay lại bằng Shift+Tab.
- Khi mở một thông báo, kiểm tra tiếp [[codebase/gpui-chat-navigation]].
