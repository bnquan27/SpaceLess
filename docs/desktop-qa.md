# QA Desktop trên Windows

## Kiểm tra cài đặt, lời mời và media

Build giao diện trước khi chạy bộ kiểm tra web. Bộ kiểm tra workspace bao gồm công tắc chính tả, lưu lựa chọn, thông báo lời mời và trang mời công khai.

```powershell
npm run build
node scripts/qa/verify-ui.mjs web workspace 1280
node scripts/qa/verify-ui.mjs web workspace 390
node scripts/qa/verify-link-preview-loader.mjs
node scripts/qa/verify-media.mjs
cargo test --locked --offline --manifest-path src-tauri/Cargo.toml invite_link
cargo test --locked --offline --manifest-path src-tauri/Cargo.toml screen_capture -- --include-ignored --test-threads=1
```

Kiểm tra capture cần desktop Windows đang mở khóa và GPU hỗ trợ Windows Graphics Capture. Test lấy ảnh trong bộ nhớ rồi dừng phiên, không lưu hoặc truyền hình ảnh. Có thể dùng `SPACELESS_QA_CHROMIUM_EXE` để chọn Chromium đã cài trên máy thay vì tải trình duyệt mới.

`verify-media.mjs` dùng video tạo trong trình duyệt để kiểm tra gắn và gỡ camera, âm thanh tạo bằng Web Audio để kiểm tra trạng thái đang nói, và IPC giả lập để kiểm tra bộ chọn nguồn. Kiểm tra capture Rust bên trên xác minh đường chụp Windows thật.

Sau khi build desktop, chạy `node scripts/qa/verify-native-screen-share.mjs` trên Windows đang mở khóa. Kiểm tra chỉ chụp các cửa sổ màu được tạo cho QA. WebView2 giải mã pixel ảnh xem trước và xác nhận hình ảnh thay đổi qua 10 vòng bắt đầu và dừng chia sẻ.

Đặt `SPACELESS_QA_SCREEN_LIVEKIT=1` trước khi chạy `verify-media.mjs` để kiểm tra hai máy khách trong phòng LiveKit thử nghiệm. Test dùng cấu hình LiveKit staging có sẵn và phát video tổng hợp, gồm cả khi ảnh xem trước lỗi và cửa sổ chỉ có một khung hình. Kết quả nằm trong `docs/qa/media/result.json` và `docs/qa/native-screen-share/result.json`.

Chia sẻ trong app mã hóa VP8 bằng phần mềm, simulcast hai lớp đều 30 fps (HD: 1080p tối đa 5 Mbps và 720p 2 Mbps; SD: 720p tối đa 2,5 Mbps và 540p 1 Mbps), nên không phụ thuộc hãng GPU. Để chẩn đoán một phiên đang chạy, mở app với `SPACELESS_SCREEN_STATS` trỏ tới một tệp. App ghi mỗi trạng thái thành một dòng JSON khoảng 0,5 giây một lần: nhịp chụp (`capture`), băng thông khả dụng và từng lớp simulcast với fps mã hóa, bitrate và lý do bị giới hạn (`cpu`, `bandwidth`).

```powershell
$env:SPACELESS_SCREEN_STATS = "$env:TEMP\spaceless-screen-stats.jsonl"; & .\src-tauri\target\release\spaceless-app.exe
```

Trang `/invite/<mã>` cần được triển khai cùng frontend để liên kết công khai hoạt động. App nhận mã qua `spacelessapp://invite/<mã>`, giữ mã qua bước đăng nhập và yêu cầu xác nhận trước khi tham gia. Dùng `VITE_SPACELESS_WEB_URL` lúc build để đổi địa chỉ web mời.

API Cloudflare cần được triển khai cùng route `/api/v1/link-previews`. Metadata chưa qua dịch vụ đánh giá rủi ro trả `unverified`. Kiểm tra camera với thiết bị thật và cuộc gọi hai máy vẫn cần một môi trường LiveKit QA.

## Chạy bộ kiểm tra hiện có

Chạy từ thư mục gốc repo, với Rust/MSVC, WebView2 và Node. Cài dependencies bằng `npm ci`. Đặt `SPACELESS_PLAYWRIGHT` thành đường dẫn tuyệt đối đến thư mục module Playwright. Với kiểm tra web, build bằng `npm run build` trước.

```powershell
node scripts/qa/verify-ui.mjs web workspace 390
node scripts/qa/verify-ui.mjs desktop sign-in
node scripts/qa/verify-connection.mjs $env:SPACELESS_VERIFY_EXE
```

`SPACELESS_VERIFY_EXE` có thể chỉ định EXE thử cho `verify-ui.mjs`; runner kết nối dùng EXE QA build cho loopback `55441`. Runner xác minh tiến trình, profile và trang WebView2 trước khi gửi thao tác. Không dùng cổng `55440` cho QA ghi dữ liệu.

## DM và hộp thoại native

- Dùng PostgreSQL QA trên `55639` với DB rỗng `spaceless_test_desktop_dm_*`. Đặt `DATABASE_URL` từ môi trường thử. API, proxy và gateway chạy lần lượt trên `55640`, `55641`, `55642`.
- Build hai EXE QA bằng `npm run tauri -- build --no-bundle`, với `VITE_SPACELESS_FILE_URL=http://127.0.0.1:55642` cho cả hai. EXE A dùng `VITE_SPACELESS_API_URL=http://127.0.0.1:55641/api/v1` và identifier `app.spaceless.desktop.dmqa.a`; EXE B dùng `http://127.0.0.1:55640/api/v1` và `app.spaceless.desktop.lobbyorbithistoryqa`. Đặt `SPACELESS_DM_EXE_A` và `SPACELESS_DM_EXE_B` thành đường dẫn tuyệt đối đến hai binary riêng.
- Đặt `SPACELESS_TEST_DESKTOP_DM=1`; chạy `node server/test/api-integration.mjs <server-exe> <psql-exe> <evidence-dir>` với EXE server QA và thư mục bằng chứng riêng như `docs/qa/desktop-dm`. Bộ thử dùng kho tệp giả lập trong RAM.
- Nếu kiểm foreground, mở khóa Windows, đặt `SPACELESS_DM_FOREGROUND=manual`, `SPACELESS_QA_EDGE_EXE` và `SPACELESS_QA_CHROMIUM_EXE` tới hai EXE trình duyệt. Chọn đúng cửa sổ QA theo lời nhắc Edge → Chromium thứ hai → Edge. Nếu HWND/PID không được xác nhận, coi ca chưa kiểm, không dùng kết quả headless thay thế.
- Giữ báo cáo đã lọc, không ghi token, mật khẩu hay URL ký. Kiểm tra tiến trình, profile và thư mục thử đã dọn, rồi dọn đúng DB QA của lượt chạy.
