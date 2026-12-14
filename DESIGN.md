# Giao diện SpaceLess

Ứng dụng desktop gốc Windows. Dùng một hệ thống chữ, một kiểu nút chính nền đen và cùng một nhịp căn lề trên mỗi màn hình. Tách các vùng bằng khoảng trống và đường kẻ mảnh. Tránh xếp thẻ bao quanh từng tin. Giữ dấu vòng lặp từ biểu tượng SpaceLess, chuyển sang đơn sắc.

## Quy chuẩn

Nguồn giá trị là [desktop/src/design.rs](desktop/src/design.rs). Đơn vị là px logic của GPUI. Segoe UI có sẵn trên Windows, hỗ trợ tiếng Việt và không cần tải webfont. Dùng 12 cho thời gian, 13 cho chú thích, 14 cho điều khiển, 15 cho nội dung, 18 cho tên phòng và 32 cho tiêu đề đăng nhập. Chỉ tăng độ đậm của nhãn, tên người gửi và tiêu đề. Cỡ chữ chat lớn là 18.

| Vai trò | Màu | Cách dùng |
| --- | --- | --- |
| Giấy | #ffffff | Nền chính, chữ trên nút đen |
| Nền phụ | #f7f7f7 | Danh mục phòng |
| Mực | #171717 | Chữ, icon, phím chính |
| Chữ phụ | #595959 | Thời gian, nhãn phụ và gợi ý |
| Viền | #818181 | Ô soạn và viền điều khiển trên nền trắng |
| Đường kẻ | #dedede | Chỉ chia vùng, không truyền trạng thái |
| Rê chuột và chọn | #eeeeee, #e3e3e3 | Phòng đang chọn có thêm vạch đen và chữ đậm |

Khoảng cách 4, 8, 12, 16, 20, 24, 32 và 40. Bo góc điều khiển 8, khung soạn 12, ảnh đại diện tròn. Nền nút chính chuyển từ #171717 sang #333333 khi rê và #000000 khi nhấn. Nút phụ giữ nền sáng. Focus có đường bao. Dùng #000000 cho màu vòng focus do GPUI pha màu này với nền khi vẽ. Ô soạn đang có focus dùng viền #171717 dày 2 px. Khi chờ, đổi nhãn hành động, hiện tiến trình và chặn gửi trùng. Khi vô hiệu hóa, giữ nhãn dễ đọc. Không dùng màu riêng để báo lỗi. Hình ảnh, emoji và nét vẽ của người dùng giữ màu gốc.

## Tổ chức và thao tác

- Đăng nhập, khôi phục và đổi mật khẩu có một cột trường nhập. Đăng ký xếp hai cột, rộng 600 px. Đặt nhãn bên ngoài, lỗi cạnh trường, hành động chính toàn chiều ngang. Khi đủ rộng, hình vòng lặp chiếm vùng trái. Bỏ vùng này trước khi thu hẹp biểu mẫu. Dành một dòng dưới mỗi trường cho gợi ý hoặc lỗi. Lỗi máy chủ thuộc về một trường thì nằm dưới trường đó. Lỗi còn lại và kết quả thao tác nằm trong khung thông báo trên trường đầu, đóng được bằng Esc. Esc lần nữa quay lại đăng nhập. Khi liên kết đặt lại hết hạn, thay biểu mẫu bằng nút yêu cầu email mới. Yêu cầu của mật khẩu nằm trong tên truy cập của ô, phần còn thiếu được đọc khi gõ. Liên kết chữ có gạch chân. Độ mạnh mật khẩu dùng ba vạch kèm chữ và phần còn thiếu. Khi máy chủ lỗi, vùng biểu mẫu được thay bằng nguyên nhân cùng nút Thử lại. Biểu mẫu cao hơn cửa sổ thì cuộn và đưa điều khiển đang focus vào vùng nhìn. Đăng nhập Google chỉ hiện nút khi đã cấu hình. Tách nút hiện mật khẩu khỏi ô nhập để mỗi lần Tab chỉ có một vòng focus.
- Chat có danh mục bên trái và nội dung bên phải. Đặt thanh công cụ cùng tên phòng, ô soạn thẳng hàng với khối hội thoại. Giữ dấu thời gian cạnh tên. Khu vực tin nhắn cuộn độc lập. Giới hạn cột hội thoại ở 904 px, căn giữa phần khả dụng và giữ tin cuối gần ô soạn khi lịch sử ngắn. Dưới 940 px, tên nhóm và đường về danh sách phòng vẫn hiện khi xem thành viên. Ô soạn tự tăng đến bốn dòng rồi cuộn. Enter gửi, Shift+Enter xuống dòng. Nếu chưa thể gửi, Enter giữ nguyên nháp. F6 chuyển sang đọc tin. ↑ và ↓ cuộn trong tin dài trước khi chuyển tin. PageUp và PageDown chuyển trang. Home về đầu, End tới cuối, Esc trở lại ô soạn. Ghi vị trí tin trong dòng trợ giúp. Giữ ngày trên thanh tên phòng và hiển thị thanh cuộn khi tràn. Tin liên tiếp cùng tác giả và mốc giờ chỉ hiện tên một lần, nhưng mỗi tin vẫn có đủ tên, giờ và nội dung trong cây trợ năng. Thanh cuộn của nháp dài dùng #818181 trên nền trắng. Phòng khác có tin chưa gửi hiện chữ Nháp. Khi đăng xuất mà còn nháp hoặc đang gọi, liệt kê ảnh hưởng ngay trong vùng hội thoại và chọn sẵn Ở lại. Ghim tên và giờ ở đầu hội thoại khi đọc từng tin hoặc khi cuộn qua đầu nhóm tin. Khi xác nhận đăng xuất, giới hạn Tab trong hai lựa chọn. Người đang gọi vẫn có thể tắt mic bằng Ctrl+Shift+M hoặc rời phòng bằng Ctrl+Shift+L. Phải thoát xác nhận mới vào phòng hoặc bật lại mic. Rời phòng giữ nguyên bước xác nhận với lựa chọn Ở lại. Khi đang đọc tin, phím rời phòng giữ vị trí đọc. Hiện phím tắt bên dưới hai nút gọi. Biểu tượng mic đi cùng trạng thái. Nút kế bên ghi hành động tiếp theo.
- Cung cấp danh sách tin và thành viên cho Windows UI Automation. Mỗi mục tin có tên người gửi, thời gian và nội dung. Lời nhắc và lỗi gắn với từng ô đăng nhập. Mỗi nút chỉ có icon cần tên truy cập và tooltip tiếng Việt. Hành động rời phòng có chữ. Tab đi theo thứ tự đọc. Riêng nút tải lại đứng sau ô soạn để gõ được ngay. Đặt trạng thái đang tải, trống và lỗi ở giữa vùng hội thoại. Trạng thái tự thay đổi dùng LiveRegion. Esc đóng lớp trên cùng và khôi phục focus. Trạng thái trống hướng dẫn thao tác đầu, lỗi cho phép thử lại. Giảm chuyển động giữ nguyên phản hồi bằng nét và độ đậm.
- Kiểm chứng ảnh bằng bộ vẽ GPUI trên Windows. Bộ kiểm HTML của taste-skill không áp dụng cho EXE. Chỉ ghi nhận những kích thước và trạng thái đã thử trong báo cáo.
