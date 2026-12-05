# QA Desktop trên Windows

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