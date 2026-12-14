# Worker local khi chuyển sang GPUI

## Mốc ngày 12/12/2026

- Mã Worker tại `8ad58e6`. Chạy `node server/cloudflare-api/build.mjs` với worker-build trên Windows x64 thành công trong 3 phút 31 giây. Node 24.22.1, PostgreSQL 17.11 riêng trên 127.0.0.1:55783, Miniflare 5.20261207.1, pg 8.23.1, ws 8.23.1.
- Lần đầu `node server/cloudflare-api/verify-local.mjs` với URL thử hợp lệ, 17/18. Ca dọn tệp còn một bản ghi do phút 39 không kích hoạt dọn tệp. `src/outbox.rs` chỉ chạy nhánh này mỗi 10 phút.
- Giữ nguyên Wasm, truyền thời điểm 600000 ms vào ca cron dọn tệp để kiểm chứng đúng nhánh độc lập với giờ chạy. Chạy lại 18/18, bao gồm 9 kiểm tra con về thoại. Các nhà cung cấp ở đây đều là mô phỏng cục bộ.

## Thu hồi lời mời ngày 12/12/2026

Worker trước khi sửa trả 404 vì thiếu tuyến DELETE /friends/requests/{request_id}. Đã bổ sung tuyến này sau khi được duyệt. Không đổi migration hay cấu hình Cloudflare. Build release thành công. Chạy verify-local trên PostgreSQL tạm với SCRAM đạt **20/20**, gồm 18 ca ban đầu và hai ca thu hồi. Role thử có mật khẩu ngẫu nhiên riêng cho cả hai chế độ chạy.

Chỉ người gửi được thu hồi lời mời còn chờ. Người nhận, người ngoài và yêu cầu thu hồi lặp lại nhận 404. Khi chấp nhận và thu hồi đồng thời chỉ một thao tác thắng. Thu hồi sau khi đã thành bạn trả 409 và giữ tình bạn. Hai WebSocket cùng nhận FRIEND_REQUEST_UPDATE với CANCELLED. GPUI đã thử trên một bản Miniflare mới dùng cổng tạm, xem mục 059 trong bảng đối chiếu. Tiến trình cũ tại 55784 vẫn dùng Wasm trước khi sửa.

Khác biệt còn lại với docs/rust-server-api.md ở sự kiện tạo lời mời. Worker chỉ gửi FRIEND_REQUEST cho người nhận. Lần chạy yêu cầu cả hai nhận sự kiện ban đầu đạt 19/20. Kiểm thử cục bộ hiện đối chiếu phía gửi qua phản hồi POST và bootstrap, phía nhận qua WebSocket. Giữ kiểm tra ban đầu cho bộ nativeSocial và giữ yêu cầu cả hai bên nhận sự kiện thu hồi. Chưa thay đổi hành vi POST.

## Chạy ứng dụng trên Worker tại máy

Từ gốc worktree, cần Node hỗ trợ `crypto.argon2Sync`, các gói kiểm thử nêu trên, bộ công cụ build Worker và PostgreSQL có ICU. Chuẩn bị một lần trong worktree, bỏ bước cài nếu đã có thư viện.

```powershell
npm install --prefix .tools/worker --no-save --package-lock=false miniflare@5.20261207.1 pg@8.23.1 ws@8.23.1
$env:SPACELESS_TEST_TOOLS = "$PWD\.tools\worker\node_modules"
$env:SPACELESS_PG_BIN = Split-Path (Get-Command initdb.exe).Source
$env:WORKER_BUILD = (Get-Command worker-build.exe).Source
node server/cloudflare-api/build.mjs
```

Nếu PostgreSQL không nằm trong PATH, đặt `SPACELESS_PG_BIN` thành đường dẫn tuyệt đối đến thư mục chứa `initdb.exe` và `pg_ctl.exe`. Sau khi thiết lập môi trường, chạy một lệnh và để cửa sổ mở.

```powershell
node server/cloudflare-api/verify-local.mjs --serve
```

Ứng dụng dùng `SPACELESS_DESKTOP_LOCAL_API=http://127.0.0.1:55784/api/v1`. Máy chủ chỉ nghe loopback. Mỗi lần khởi động tạo cụm PostgreSQL mới trong `server/cloudflare-api/target` với mật khẩu ngẫu nhiên và cổng động, bỏ qua biến kết nối DB ngoài. Ctrl+C trong cửa sổ chạy lệnh sẽ đóng dịch vụ và dọn cụm tạm. Không dùng dữ liệu cần lưu lâu dài. LiveKit là mô phỏng cấp quyền và webhook, không truyền media thật. Chưa kiểm tra Google, email và R2 thật.

Để chạy bộ kiểm tra tự động, bỏ `--serve`, đặt `SPACELESS_TEST_POSTGRES` trỏ tới DB bảo trì `/postgres` của một cụm QA riêng trên 127.0.0.1, có cổng và mật khẩu trong URL. Cụm thử cần cho phép vai trò tạm đăng nhập từ loopback. Cấm dùng cổng 55440.

## Kết quả sau khi chuyển

- `796e39d` chuyển 12 file nguyên nội dung. Probe dùng truy vấn kiểm tra phiên của Worker. `cargo check --manifest-path server/cloudflare-probe/Cargo.toml --target wasm32-unknown-unknown --locked` thành công. Build lại Worker thành công trong 2 phút 01 giây. `3c0fdd9` bỏ server Axum.
- Cả 18 tên ca và kết quả đều khớp mốc sau khi cố định thời điểm chạy cron. Không thay đổi migration hoặc cấu hình triển khai Cloudflare.
- `npm run build` và bản Tauri release QA không kèm tính năng chia sẻ native đã biên dịch. GET status trả ready, tạo tài khoản tạm trả 201. Playwright điền form đăng nhập trên WebView2 của EXE, thấy trang Tổng quan và nút cài đặt có đúng tên hồ sơ thử. Ảnh cục bộ tại `docs/qa/gpui/local-login.png`, được Git bỏ qua.

- PASS An idle WebSocket and completed cron release their PostgreSQL connections
- PASS User search paginates public profiles using decimal string cursors
- PASS Accepted friendship opens one DM and removing friendship makes it read-only
- PASS Declining clears a request and each person controls their own block
- PASS Channel creation limits initial invitees without creating a channel on rejection
- PASS Channel settings, public preview, idempotent join, and deletion
- PASS Channel invitations record individual outcomes, accept, decline, and cancel on deletion
- PASS Member invitations follow channel privacy at send and acceptance
- PASS Creator changes member roles, transfers ownership, kicks a member, and leaves
- PASS Category and room mutations persist order and preserve rooms when a category is deleted
- PASS Private room visibility follows explicit membership and privacy changes
- PASS Worker sends a private room revocation and preserves the remaining members
- PASS Worker attachment upload, replay, range and immediate access revocation
- PASS Worker rejects mislabeled content before an attachment can become visible
- PASS Worker attaches profile and channel images without exposing the private channel
- PASS Worker Cron removes expired staged uploads from R2 and PostgreSQL
- PASS Google signed identity, provisioning and account state
- PASS LiveKit permissions, generation, signed webhooks and revocation

Kiểm tra bổ sung bằng `cargo test --locked --offline --manifest-path server/cloudflare-api/Cargo.toml` cho kết quả 32/32 unit test Rust, không bỏ qua ca nào.

## Kiểm thử GPUI trên Windows ngày 14/12/2026

Dùng bản debug GPUI có bật QA và Worker đã build. Chạy lần lượt từ gốc worktree với SPACELESS_PG_BIN và SPACELESS_TEST_TOOLS như khi chạy Worker cục bộ.

```powershell
./desktop/verify-window.ps1
node server/cloudflare-api/verify-local.mjs --desktop-images
node server/cloudflare-api/verify-local.mjs --desktop-images --maximized
```

Giữ cửa sổ QA ở phía trước khi thử thanh tiêu đề vì script di chuyển chuột thật. GPUI ở 125%, Windows ở 144 DPI. Cửa sổ di chuyển từ (444,64) đến (492,88), nhấp đôi phóng to và khôi phục, các nút phóng to, khôi phục, thu nhỏ và đóng đều qua. Tiến trình thoát với mã 0.

Hai lượt thử ảnh dùng PostgreSQL tạm và Miniflare. Chủ và điều hành viên thao tác qua API, thành viên chạy GPUI. Kiểm tra trực quan các ảnh trong `docs/qa/gpui` với tiền tố `std73-` (1100×790) và `max73-` (1707×889). Trong từng lượt, `removed.png` và `late.png` có cùng SHA-256. Sau khi gia nhập lại, `restored.png` hiển thị cả hai biểu tượng và bộ đếm tải ảnh bị giữ tăng từ 1 lên 2.

## Kênh, tin nhắn, phiên và bảng trắng · 14/12/2026

Bản debug với `--features qa`, từ gốc worktree. Dùng cùng biến môi trường như bài thử ảnh. Mỗi lệnh Worker khởi tạo PostgreSQL riêng. Chỉ chạy một bài desktop mỗi lần vì các thao tác sao chép dùng clipboard Windows.

```powershell
node desktop/verify-startup.mjs
node server/cloudflare-api/verify-local.mjs --desktop-rooms
node server/cloudflare-api/verify-local.mjs --desktop-rooms --invite
node server/cloudflare-api/verify-local.mjs --desktop-rooms --board
node server/cloudflare-api/verify-local.mjs --desktop-rooms --drops
```

Có thể thêm `--maximized` vào các lệnh Worker. Ảnh nằm ở `docs/qa/gpui`, tiền tố std và max chỉ cửa sổ mặc định và phóng to.

- 74 kiểm tra thao tác văn bản, tin 4000 ký tự có emoji, quản trị phòng qua API, mất quyền và hai phiên WebSocket của cùng một tài khoản. Máy thứ hai chưa được thử cho 046.
- 75 dùng proxy loopback chặn bootstrap, đếm yêu cầu tạo kênh và tra mã mời, cắt cả HTTP lẫn WebSocket khi sửa, xóa tin và thu hồi quyền.
- 76 dùng phiên thoại Worker và nguồn mô phỏng. So phản hồi đồng bộ cảnh và tin, gồm sự kiện 12000 byte UTF-8 và snapshot 2000000 đơn vị UTF-16. Phần đọc bản ghi chỉ tăng vị trí đọc sau dòng hoàn chỉnh.
- 79 phát sự kiện FileDrop của GPUI. Proxy chuyển PUT về Miniflare sau khi kiểm tra chữ ký và header. Worker trả đúng một tin có hai tệp. 80 đóng cổng TCP loopback giữa các lần Thử lại và kiểm tra thoát thật.
- 78 là lượt riêng trên staging. Hai lần tạo dữ liệu cho phòng riêng. Lần đầu kiểm tra tải thiếu bearer, lần sau đối chiếu đúng từng byte ảnh hồ sơ và kênh bằng phiên thành viên. Client GPUI thứ hai hiện hai ảnh, PNG và TXT trong phòng. Đã đợi Worker dọn 8 bản ghi tải lên và xóa 4 tài khoản thử.

## Phát tệp trong GPUI ngày 14/12/2026

Dùng Worker cục bộ vừa build và bản desktop có feature `qa`. Sau khi đặt các biến môi trường kiểm thử ở trên, chạy từng lệnh tại gốc worktree.

```powershell
node server/cloudflare-api/verify-local.mjs --desktop-rooms --drops --mp4 --maximized
node server/cloudflare-api/verify-local.mjs --desktop-rooms --drops --mp3
node server/cloudflare-api/verify-local.mjs --desktop-rooms --drops --previews
```

Video 6 giây được tạo bằng Windows MediaComposition trong `desktop/target`. MP3 dùng các khung im lặng. Các ca gửi tệp kiểm tra thông điệp đã lưu và so sánh byte tải xuống trong thư mục QA. Ca liên kết dùng DNS và trang HTML mẫu qua Miniflare để Worker tự tìm `og:video`.

Tệp đính kèm nhận `video/mp4` và `audio/mpeg`, tối đa 25.000.000 byte. Yêu cầu có xác thực `POST /api/v1/link-previews` với `{"url":"https://example.org/video","media":true}` trả dữ liệu MP4 hoặc MP3 cho nguồn tương thích. Khi bỏ `media`, API trả metadata JSON. Không dùng trang nhúng HTML làm nguồn phát.
