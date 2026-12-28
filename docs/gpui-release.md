# Phát hành bản GPUI cho Windows

Cần Rust theo `desktop/rust-toolchain.toml`, Visual Studio Build Tools, Inno Setup 6 và Node.js. Từ gốc repo, chạy

```powershell
$env:SPACELESS_GOOGLE_CLIENT_ID = '<OAuth Client ID công khai của app Desktop>'
.\packaging\build.ps1
```

Script build bản release rồi tạo `desktop\target\installer\SpaceLess-<phiên bản>-x64-Setup.exe` và in SHA-256. Phiên bản lấy từ `desktop/Cargo.toml`. Không đưa Client Secret vào lệnh build. Thêm `-WithoutGoogle` nếu chấp nhận bản tắt đăng nhập Google.

## Kết nối Mochi

Bạn có thể hỏi “Tôi đã tham gia các kênh nào?” hoặc “Kênh Studio có những phòng nào?”. Mochi chỉ tra cứu các kênh đã tham gia và phòng bạn được xem. Nói “Ngắt kết nối trợ lý” để kết thúc phiên. Vào phòng thoại hay bật, tắt mic phòng đều giữ nguyên kết nối và trạng thái mic của Mochi. Nói “Vào phòng chat Tài liệu trong kênh Studio” để mở phòng chữ mà không gửi tin hoặc rời phòng thoại. Có thể bỏ tên kênh nếu đang ở đúng kênh.

Sau khi ngắt kết nối, SpaceLess lưu tên trợ lý và tối đa 100 lượt trò chuyện gần nhất trong bộ nhớ đệm riêng theo tài khoản, mã hóa bằng Windows DPAPI. Khi mở lại, phần văn bản này được gửi cho Gemini làm ngữ cảnh. Không lưu âm thanh. Trong cài đặt Mochi, chọn “Xóa lịch sử, đặt lại tên và ngắt kết nối” để xóa bộ nhớ này trên máy.

Chọn giọng trong cài đặt của Mochi để đổi ngay trong cuộc gọi. Nếu đang chạy lệnh, Mochi hoàn tất lệnh trước. Mỗi lần đổi giọng cần một token mới. App dừng phát giọng cũ, giữ trạng thái mic và chuyển tối đa 100 lượt hiển thị trong khung chat Mochi sang kết nối Gemini mới làm ngữ cảnh. Chờ thông báo “Đang nghe…” trước khi nói tiếp.

Staging dùng binding `GEMINI_API_KEY` trỏ đến secret cùng tên trong Cloudflare Secrets Store với phạm vi `Workers`. Chỉ cập nhật khóa trong Secrets Store. Worker cần quyền gọi `gemini-4-live`. Sau khi đăng nhập, desktop gọi `POST /api/v1/assistant/token` mỗi khi mở Mochi. Một tài khoản được yêu cầu tối đa 10 token trong 60 giây.

Khi đang kết nối, Mochi dùng Gemini Live để nhận giọng nói. Nói “Nhắn cho Nam là mình đến sau năm phút” để gửi ngay. Mochi sẽ hỏi nếu còn thiếu nội dung. Nếu có nhiều người trùng tên, chọn người nhận trong khung chat để gửi. SpaceLess vẫn kiểm tra quyền nhắn tin và danh sách chặn.

Khi bạn yêu cầu đọc tin, SpaceLess chuyển nội dung tin mới nhất của cuộc trò chuyện đang mở cho Gemini để đọc thành tiếng. Nếu mic phòng thoại hoặc âm thanh chia sẻ màn hình đang bật, người khác có thể nghe thấy cuộc trò chuyện với Mochi.

### Duyệt web cùng Mochi

Có thể nói “Tóm tắt môi trường sống của gấu trúc đỏ rồi gửi cho Bình kèm một ảnh” hoặc “Tìm hai ảnh hoa sen gửi vào phòng Tài liệu trong kênh A”. Mochi chọn người nhận trước khi tìm. Với từ khóa, Mochi đọc đoạn trích từ tối đa 5 kết quả DuckDuckGo và đính kèm tối đa 3 đường dẫn nguồn. Với đường dẫn HTTPS, hãy xác nhận mở trang trước khi Mochi đọc hoặc chụp phần đang hiển thị.

Mochi lấy ảnh xem trước từ DuckDuckGo Images, có thể gửi tối đa 5 ảnh mỗi tin, tính cả ảnh chụp trang và ảnh chọn trong ô chat. Ảnh tìm kiếm được gửi dưới dạng JPEG. Nếu không lấy đủ ảnh hoặc thiếu nguồn cần thiết, Mochi dừng và báo lỗi. Khi bạn nói “Cho tôi 3 ảnh về Alexander Đại đế”, Mochi hiển thị ảnh trong ô chat, không gửi tin cho người khác.

Nói “Đổi sang ảnh khác” để thay cả bộ ảnh web hoặc “Đổi ảnh thứ hai” để thay riêng ảnh đó. Trong bản nháp chờ duyệt, Mochi giữ nguyên người nhận, nội dung, ảnh đính kèm và ảnh chụp trang. Bạn vẫn cần duyệt trước khi gửi. Nếu không đủ ảnh mới, Mochi giữ lại ảnh cũ.

Bấm biểu tượng ảnh có dấu cộng để đính kèm. Nếu muốn hỏi về ảnh, bấm **Cho Mochi xem** trước khi hỏi. Thao tác này chia sẻ bản xem trước JPEG với Gemini Live. Bỏ ảnh đính kèm không thu hồi bản đã chia sẻ trong cuộc gọi. Nếu chỉ chuyển tiếp, bạn có thể bỏ qua bước này. Tệp gốc chỉ được gửi cho người nhận sau khi bạn duyệt.

Trong cài đặt Mochi, chọn chế độ duyệt tin web và ảnh nếu muốn xem trước mọi tin. Mặc định Mochi chỉ tự gửi khi nhận diện được lệnh gửi cùng tên người nhận hoặc phòng đã xác định. Khi trùng tên, chọn người nhận trong danh sách. Kiểm tra người nhận, nội dung và ảnh rồi bấm **Gửi ngay**, nói “Gửi” hoặc “Gửi đi”, hoặc chọn **Hủy**. Bản nháp hết hạn sau 2 phút.

Để nghe câu trả lời trực tiếp, hãy nói “Mochi, tìm trên web và tóm tắt cho tôi gấu trúc đỏ sống ở đâu, theo WWF”. Mochi dùng các đoạn trích và đường dẫn nguồn để trả lời. Câu hỏi này không cần chọn người nhận và không tạo tin nhắn. Nếu cần đọc một trang cụ thể, hãy nói “Mở https://example.org”. Kiểm tra địa chỉ, tên mục và nội dung trước khi xác nhận mở trang, bấm nút hoặc nhập văn bản. Không đọc mật khẩu, mã xác thực hay thông tin thanh toán cho Mochi. Nội dung trang có thể được gửi cho Gemini để trả lời câu hỏi của bạn.

Mỗi tài khoản có tối đa một trình duyệt trên tất cả thiết bị. Mochi dùng lại phiên khi danh sách tên miền được phép truy cập giữ nguyên. Sau mỗi thao tác duyệt web thành công, máy chủ bắt đầu đếm lại 2 phút. Nếu không có thao tác mới trong thời gian này, máy chủ đóng trình duyệt và kết thúc phiên. Đọc từ bộ nhớ đệm không gia hạn phiên. Khi thao tác gặp lỗi hoặc cần đổi phạm vi tên miền, máy chủ đóng phiên cũ trước khi mở phiên mới.

Mochi dùng chung kết quả giữa các thiết bị đăng nhập cùng tài khoản. Những yêu cầu giống nhau đến cùng lúc dùng chung một lượt duyệt. Lớp L1 trong RAM giữ tối đa 100 mục và 2 MiB văn bản cùng thông tin ảnh. Lớp L2 trong SQLite của từng tài khoản giữ tối đa 200 mục, với 2 MiB cho văn bản và thông tin ảnh, 8 MiB cho dữ liệu JPEG. Khi đầy, mỗi lớp loại mục lâu nhất chưa được dùng. Khi Durable Object khởi động lại, Mochi có thể lấy lại dữ liệu còn hạn từ SQLite.

Thời hạn tính từ lúc lấy dữ liệu, không gia hạn khi đọc lại. Máy chủ nhận diện nhóm bằng từ khóa và áp dụng 1 phút cho giá vàng, chứng khoán và tỷ giá, 5 phút cho thời tiết và tin tức, 30 phút cho tìm kiếm thông thường và danh sách ảnh, 1 giờ cho trang bài viết, 24 giờ cho kiến thức như lịch sử và khoa học. Hãy nói “tìm lại”, “kiểm tra lại” hoặc “cập nhật mới nhất” để bỏ qua kết quả cũ.

Khi đã có đủ văn bản và ảnh còn hạn, Mochi không cần mở trình duyệt. Mochi lưu ảnh công khai từ DuckDuckGo Images dưới dạng JPEG tối đa 800.000 byte mỗi ảnh trong 30 phút. Ảnh có cùng nội dung dùng chung một bản trong SQLite của tài khoản. Bộ nhớ đệm này không lưu tệp cá nhân, ảnh chụp màn hình, thao tác bấm, nhập, cuộn hoặc trang có tham số truy vấn.

Khi bạn yêu cầu đọc tiếp, cuộn, quay lại, bấm hoặc nhập, Mochi tải lại trang công khai ở vị trí đã xem. Mochi kiểm tra lại mục đã chọn trước khi bấm hoặc nhập. Phiên mới không giữ cookie, tab hay dữ liệu biểu mẫu. Mỗi phiên chỉ truy cập các tên máy chủ cần thiết cho tác vụ. Trang cần tài nguyên từ nhiều tên miền có thể hiển thị thiếu.

## Bộ cài làm gì

- Cài vào `%LOCALAPPDATA%\Programs\SpaceLess`, không cần quyền quản trị. Chỉ chạy trên Windows x64 từ bản 10 2004.
- Tạo lối tắt Start Menu, đăng ký `spacelessapp://` và `spacelessmembers://` cho người dùng hiện tại.
- Cài đè được lên bản trước. App đang chạy thì yêu cầu đóng trước.
- Gặp bản Tauri cũ thì báo và giữ nguyên bản đó. Liên kết mời chuyển sang bản mới.
- Khi gỡ, chỉ xóa đăng ký liên kết nếu nó còn trỏ tới bản này. Cài đặt, bản nháp và đăng nhập đã lưu chỉ bị xóa khi người dùng đồng ý.

App trỏ mặc định tới Worker staging. Đặt `SPACELESS_API_URL` trước khi build để đổi.

## Không ký số

Bộ cài và app chưa được ký số, nên Windows SmartScreen có thể cảnh báo "nhà phát hành không xác định". Đối chiếu SHA-256 trước khi gửi bộ cài cho người khác.

## Đã kiểm chứng

14/12/2026, bản 0.2.0, chạy ở chế độ im lặng trên Windows 11:

- Cài mới: có app, lối tắt, hai giao thức liên kết và mục gỡ cài đặt.
- Mở `spacelessapp://invite/…` thì Windows chạy đúng bản vừa cài.
- Cài khi app đang chạy thì bộ cài dừng, mã lỗi 1. Đóng app rồi cài đè được.
- Có bản cũ thì bộ cài báo và không gỡ. Thử bằng một mục gỡ cài đặt giả.
- Gỡ: hết app, thư mục, lối tắt, hai giao thức và mục gỡ cài đặt.

Chưa thử: cài đè từ một phiên bản thấp hơn, lựa chọn xóa dữ liệu khi gỡ, Windows 10.
