# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Người Việt dùng Windows x64 để nhắn tin, gọi thoại/video và chia sẻ màn hình khi làm việc hoặc chơi cùng nhóm bạn.

- Người mới mở app lần đầu phải phân biệt được phòng chữ với phòng thoại và biết ngay cần bấm gì tiếp theo.
- Người đang trong cuộc gọi phải luôn thấy và dùng được nút tắt mic và rời phòng, kể cả khi đang đọc tin ở kênh khác, tin riêng hay cài đặt.
- Người dùng bàn phím, bộ gõ tiếng Việt (Telex, VNI, IME Windows) và Windows UI Automation là người dùng chính thức, không phải đối tượng phụ.

## Product Purpose

SpaceLess là ứng dụng desktop Windows để một nhóm bạn người Việt nhắn tin, gọi thoại/video, chia sẻ màn hình và cộng tác trên bảng trắng trong cùng một cửa sổ. Sản phẩm giúp nhóm làm việc hoặc chơi cùng nhau mà không phải chuyển qua nhiều công cụ, đồng thời giữ cho người mới biết bước tiếp theo và người đang gọi không mất điều khiển khi xem nội dung khác.

Thành công được đo bằng hành vi chạy thật trên ứng dụng Windows, đối chiếu từng ca trong [docs/gpui-parity.md](docs/gpui-parity.md) và các vòng đánh giá giao diện trong [docs/gpui-design-qa.md](docs/gpui-design-qa.md); một ca chưa được chạy thử không được tính là đạt.

## Positioning

Ứng dụng nhắn tin, phòng thoại, chia sẻ màn hình và bảng trắng dành cho nhóm bạn người Việt trên Windows, được viết native bằng Rust và GPUI thay vì WebView/JavaScript/npm trong ứng dụng. Ưu tiên tiếng Việt, bàn phím và khả năng truy cập là một phần của cơ chế sản phẩm, không phải lớp trang trí thêm vào sau.

## Operating Context

- **Môi trường:** Windows x64 từ bản 10 2004; cửa sổ từ 760 × 700 đến toàn màn hình; tỉ lệ DPI 100%, 125%, 150% và khi phóng to. Người dùng thao tác bằng chuột, bàn phím và bộ gõ tiếng Việt.
- **Cài đặt và khởi chạy:** bộ cài Inno Setup cài theo người dùng vào `%LOCALAPPDATA%\Programs\SpaceLess`, không cần quyền quản trị, tạo lối tắt Start Menu và đăng ký hai giao thức `spacelessapp://` và `spacelessmembers://`. Ứng dụng chỉ chạy một cửa sổ; mở lại sẽ chuyển liên kết cho cửa sổ hiện có.
- **Hạ tầng:** backend là Cloudflare Worker trong `server/cloudflare-api/`, dùng PostgreSQL, LiveKit cho thoại/video/chia sẻ màn hình/bảng trắng và R2 cho tệp, ảnh. Khi phát triển có Worker chạy tại máy theo [docs/gpui-worker-local.md](docs/gpui-worker-local.md); bản phát hành mặc định trỏ tới Worker staging.
- **Trang web tĩnh:** `web/` chỉ phục vụ `/invite/<mã>`, `/reset-password` và `/reset-password/members`; các trang mở ứng dụng qua liên kết sâu hoặc trả token về loopback. Không có ứng dụng web cho người dùng cuối.
- **Dữ liệu thật và dữ liệu mẫu:** đăng nhập, đăng ký, khôi phục/đổi mật khẩu và không gian làm việc dùng máy chủ thật. Cờ `--chat` mở chế độ xem trước với dữ liệu mẫu trong bộ nhớ, không gọi máy chủ; không dùng dữ liệu mẫu để thay thế bằng chứng nghiệm thu tài khoản thật.
- **Kiểm tra:** đối chiếu hành vi theo [docs/gpui-parity.md](docs/gpui-parity.md), chạy kiểm thử theo [docs/desktop-qa.md](docs/desktop-qa.md) và các công cụ trong `desktop/verify-*.mjs`, `desktop/verify-*.ps1`; đánh giá giao diện theo [docs/gpui-design-qa.md](docs/gpui-design-qa.md).

## Capabilities and Constraints

Phạm vi chức năng đã chốt (trạng thái kiểm chứng từng ca theo `docs/gpui-parity.md`):

- **Tài khoản:** đăng nhập bằng tên đăng nhập và mật khẩu; đăng ký; Google OAuth chỉ hiện khi đã cấu hình; quên, đặt lại và đổi mật khẩu; làm mới phiên không gián đoạn; phiên hết hạn đưa về đăng nhập; đăng xuất; lưu phiên trong kho Windows.
- **Hệ thống:** kiểm tra dịch vụ trước khi vào form, phân biệt bảo trì với mất kết nối; một cửa sổ duy nhất; nhận liên kết sâu; sửa văn bản bằng bàn phím và menu chuột phải; giữ tiếng Việt khi đang ghép dấu.
- **Kênh và phòng:** tạo, tham gia, rời, xóa kênh; mời qua mã, web, liên kết ứng dụng hoặc trực tiếp; trả lời lời mời; nhóm phòng; phòng chữ và phòng thoại; phòng riêng tư; đổi tên, mô tả, ảnh kênh; sắp xếp; vai trò chủ/điều hành/thành viên; khai trừ; chuyển quyền chủ; tìm kiếm không dấu.
- **Bạn bè và tin riêng:** tìm theo tên đăng nhập; gửi, chấp nhận, từ chối, thu hồi lời mời kết bạn; hủy bạn; chặn và gỡ chặn; biệt danh; trạng thái trực tuyến; DM chỉ đọc khi hủy bạn hoặc bị chặn nhưng vẫn xem được lịch sử và tệp.
- **Tin nhắn:** lịch sử và phân trang, bắt kịp sau mất mạng; hàng đợi theo phòng, gửi lại và bỏ tin chưa gửi; giới hạn tốc độ; sửa, xóa theo quyền; trả lời, chuyển tiếp, biểu cảm; định dạng, emoji, liên kết và xem trước liên kết; đính kèm ảnh/tệp và lưu tệp; nháp theo tài khoản và đích; mốc đã đọc; thông báo; tìm kiếm trong hội thoại; kiểm tra chính tả.
- **Thoại, video và cộng tác:** vào, rời, chuyển phòng thoại có xác nhận; bật/tắt mic, camera; chỉ báo đang nói; tắt loa; âm lượng từng người; chọn thiết bị và quyền mic/camera; âm báo vào phòng; chat trong phòng thoại; bảng trắng cộng tác (vẽ, chèn/sửa đối tượng, ảnh, gộp xung đột theo phiên bản); chọn nguồn chia sẻ màn hình kèm ảnh thu nhỏ, chất lượng, âm thanh tùy chọn, xem nhiều nguồn, phóng to và âm lượng riêng; điều khiển mic/rời phòng luôn hiện khi đang gọi.
- **Cài đặt:** hồ sơ, ảnh đại diện; thu gọn giao diện, chữ chat lớn, giảm chuyển động, tương phản cao; múi giờ, định dạng giờ/ngày, ngôn ngữ xem trước, chính tả, âm thanh, thiết bị và quyền.
- **Web tĩnh:** giữ nguyên URL và hành vi của `/invite/<mã>`, `/reset-password`, `/reset-password/members`; hỗ trợ sao chép mã, mở ứng dụng và đặt lại mật khẩu qua token.

Ràng buộc và quy ước:

- **Nền tảng:** ứng dụng chỉ chạy trên Windows x64; viết bằng Rust + GPUI, không dùng WebView, JavaScript hay npm trong ứng dụng. Schema Impeccable không có giá trị `windows`, nên `## Platform` dùng `web`; đây vẫn là ứng dụng desktop native, không phải web app.
- **Backend:** chỉ còn Cloudflare Worker; không đổi hành vi API, schema hay cấu hình Cloudflare nếu chưa hỏi. Bảng trắng phải tương thích định dạng, quy tắc gộp và giới hạn với client cũ.
- **Dữ liệu và quyền riêng tư:** không lộ mật khẩu, token hay khóa lưu trữ nội bộ; hồ sơ người khác chỉ trả thông tin công khai và trạng thái quan hệ.
- **Thuật ngữ:** **kênh** là không gian chứa phòng và thành viên; **nhóm phòng** là cách gom phòng trong kênh; **phòng chữ** dùng để nhắn tin; **phòng thoại** dùng để gọi và cộng tác; **tin riêng (DM)** là hội thoại 1–1 giữa bạn bè; **bảng trắng** là bảng cộng tác trong phòng thoại.
- **Đã bỏ:** trang thử `/design`, không gian giả lập `/preview` và bộ chọn 10 chủ đề cũ; không đưa lại các phần này.
- Đề xuất Echo (nghe lại, nghe riêng và tua) ngày 16/12/2026 vẫn đang được cân nhắc.

## Brand Commitments

- **Tên và giọng điệu:** SpaceLess; giao diện tiếng Việt, nhãn nói rõ hành động và hậu quả trước thao tác phá hủy hoặc dễ mất việc (đăng xuất khi còn nháp/đang gọi, rời phòng, xóa tin, xóa kênh).
- **Ràng buộc nhận diện đã chốt:** giao diện chỉ dùng trắng, đen và các mức xám, nền trắng chủ đạo; phân biệt trạng thái bằng icon, hình dạng, độ đậm và nhãn; nội dung của người dùng (avatar, ảnh, video, nét vẽ, emoji) giữ màu gốc. Dấu vòng lặp từ biểu tượng SpaceLess được giữ ở dạng đơn sắc.
- **Tùy chọn cá nhân giữ lại:** thu gọn, chữ chat lớn, giảm chuyển động, tương phản cao.
- **Tài liệu thiết kế đi kèm:** giá trị cụ thể của màu, cỡ chữ, khoảng cách, bo góc và bố cục nằm ở [DESIGN.md](DESIGN.md) và nguồn [desktop/src/design.rs](desktop/src/design.rs); không lặp lại hoặc tự mở rộng hệ thống ở đây.

## Evidence on Hand

- **Đề bài và quyết định đã chốt:** [docs/gpui-rewrite-prompt.md](docs/gpui-rewrite-prompt.md).
- **Danh mục hành vi và trạng thái kiểm chứng:** [docs/gpui-parity.md](docs/gpui-parity.md) (mã 001–141, kèm commit, ngày và bằng chứng từng ca).
- **Đánh giá giao diện, UIA và các vòng sửa:** [docs/gpui-design-qa.md](docs/gpui-design-qa.md); ảnh QA cục bộ nằm trong `docs/qa/gpui/` và bị Git bỏ qua.
- **Kiến trúc, kiểm thử, phát hành:** [docs/architecture.md](docs/architecture.md), [docs/desktop-qa.md](docs/desktop-qa.md), [docs/gpui-release.md](docs/gpui-release.md), [docs/gpui-worker-local.md](docs/gpui-worker-local.md).
- **Mã kiểm chứng:** `desktop/verify-*.mjs`, `desktop/verify-accessibility.ps1`, `desktop/verify-window.ps1`, `desktop/qa-*.ps1`; `server/cloudflare-api/verify-local.mjs`.
- **Tài nguyên nhận diện:** `desktop/icon.ico`, `packaging/logo.png`, `desktop/src/google.svg`.
- **Chưa có trong kho:** testimonial, case study, thông cáo báo chí, số liệu người dùng thật, bảng giá hoặc cam kết uptime. Không được bịa các nội dung này. Tài liệu cũng ghi nhận một số điểm chưa kiểm chứng đầy đủ (ví dụ trình đọc màn hình/NVDA và một số thiết bị vật lý); xem trạng thái cụ thể trong các tài liệu trên thay vì suy diễn là đã đạt.

## Product Principles

1. **Người mới biết ngay bước tiếp theo:** mỗi màn hình có một hành động chính rõ; phòng chữ và phòng thoại phải phân biệt được trước khi vào; hướng dẫn và lỗi nằm ngay cạnh nơi cần xử lý.
2. **Đang gọi thì không mất điều khiển:** mic và rời phòng luôn hiện ở mọi màn hình; hộp xác nhận rời phòng hoặc đăng xuất giữ lựa chọn Ở lại và không che mất điều khiển cuộc gọi.
3. **Không mất việc đang làm:** giữ nháp theo tài khoản và đích; Enter không gửi khi đang ghép dấu hoặc chưa thể gửi; hỏi trước khi bỏ nháp, rời phòng hay xóa; lỗi có đường thử lại, không gửi trùng.
4. **Tiếng Việt và bàn phím là hạng nhất:** tôn trọng Telex, VNI và IME Windows; tìm không dấu; Tab theo thứ tự đọc, Esc đóng lớp trên cùng và trả focus; F6 đọc tin; phím tắt và UIA dùng được thật.
5. **Đơn giản, trung thực, không dựa vào màu:** chỉ dùng trắng–đen–xám, phân biệt trạng thái bằng icon, hình dạng, độ đậm và nhãn; nói rõ trạng thái trống, đang tải, lỗi và tách dữ liệu mẫu khỏi tài khoản thật.

## Accessibility & Inclusion

- **Tương phản và kích thước:** chữ đạt tương phản ít nhất 4.5:1; icon và viền điều khiển ít nhất 3:1; chữ giao diện không nhỏ hơn 12 px; focus có đường bao rõ ràng và không phụ thuộc riêng vào màu.
- **Bàn phím:** Tab đúng thứ tự đọc; Esc đóng lớp trên cùng và khôi phục focus; F6 chuyển sang đọc tin; mũi tên/PageUp/PageDown/Home/End điều hướng trong hội thoại; Ctrl+Shift+M bật hoặc tắt mic và Ctrl+Shift+L rời phòng khi đang gọi. Mỗi nút chỉ hiện icon, kèm tooltip và tên truy cập ghi rõ hành động cùng phím tắt.
- **Windows UI Automation:** danh sách tin và thành viên có tên, thời gian, nội dung; lời nhắc và lỗi gắn với từng ô nhập; nút chỉ có icon có tên truy cập và tooltip tiếng Việt; trạng thái tĩnh/đang tải/lỗi có vai trò phù hợp; trạng thái tự đổi dùng LiveRegion.
- **Chuyển động và tương phản:** tôn trọng tùy chọn giảm chuyển động (giữ phản hồi bằng nét và độ đậm) và tương phản cao; không dùng chuyển động làm cách duy nhất để truyền tin.
- **Tiếng Việt:** bộ gõ Telex, VNI và IME Windows phải ghép dấu đúng; không gửi tin khi còn ghép chữ; tìm kiếm hỗ trợ không dấu; giao diện dùng tiếng Việt.
- **Kích thước và DPI:** bố cục không vỡ từ 760 × 700 đến toàn màn hình ở 100%, 125%, 150% và khi phóng to; biểu mẫu cao hơn cửa sổ thì cuộn và đưa điều khiển đang focus vào vùng nhìn.
- **Giới hạn đã biết:** tài liệu ghi nhận chưa kiểm chứng đầy đủ với NVDA/Narrator và một số thiết bị vật lý; không tuyên bố tuân thủ đầy đủ khi chưa có bằng chứng chạy thật.
