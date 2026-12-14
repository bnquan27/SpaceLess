# SpaceLess cho Windows

Loại sản phẩm · app, nhóm software trong taste-skill 2.5.1.

SpaceLess giúp nhóm bạn người Việt nhắn tin và trò chuyện khi làm việc hoặc chơi cùng nhau. Người mới cần phân biệt phòng chữ với phòng thoại trước khi vào. Người đang nói chuyện cần nhìn thấy nút tắt mic và rời phòng dù đang đọc tin nhắn ở đâu.

## Hai màn hình đầu

- Đăng nhập bằng tên đăng nhập và mật khẩu. Người quên mật khẩu tìm thấy cách lấy lại ngay cạnh trường mật khẩu. Người dùng Google và người chưa có tài khoản đều có đường riêng.
- Khi mở một phòng chữ, người đọc nhận ra kênh, phòng, tác giả và thời gian. Ô soạn luôn nằm ở cuối màn hình. Enter gửi tin khi đã nhập xong. Lúc bộ gõ đang ghép chữ, ưu tiên hoàn thành chữ.
- Danh sách phòng nhóm theo loại. Thao tác vào phòng thoại phải cho thấy tên phòng. Trong cuộc gọi, giữ điều khiển âm thanh ngay phía trên tài khoản.

## Dữ liệu thật và dữ liệu mẫu

Đăng nhập, đăng ký, khôi phục và đổi mật khẩu dùng máy chủ thật. Khi phát triển, trỏ ứng dụng tới [Worker trên máy](docs/gpui-worker-local.md). Sau khi đăng nhập hiện có trang tạm với tên hồ sơ, đổi mật khẩu và đăng xuất. Cờ `--chat` mở màn hình chat với dữ liệu mẫu, không gọi máy chủ, cho tới khi luồng kênh và tin nhắn được nối.

## Cách kiểm tra

Thử bằng chuột rồi chỉ dùng bàn phím, bắt đầu từ cửa sổ 760 × 700. Đối chiếu ở 100%, 125%, 150% và khi phóng to. Thử tên dài, dấu tiếng Việt, phòng trống, mất kết nối và gửi lại. Phân biệt dữ liệu mẫu ở giai đoạn thiết kế với dữ liệu tài khoản thật khi nghiệm thu theo [danh mục](docs/gpui-parity.md).
