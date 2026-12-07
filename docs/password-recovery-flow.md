# Khảo sát GitHub và nối luồng quên mật khẩu — 07/12/2026

## Nguồn đã kiểm tra

- origin/main: 7787865c42de5257a34a4faf056a99b457f60c26
  - .gitignore
  - README.md
  - components.json
  - docs
  - package-lock.json
  - package.json
  - public
  - scripts
  - server
  - src-tauri
  - src
  - tsconfig.json
  - vite.config.ts
  - wrangler.jsonc
- origin/bnquan27/Redesign-UI: 8ca3c97429a585609f02e1bfa0fe92ceb223ae81
  - .gitignore
  - README.md
  - components.json
  - docs
  - package-lock.json
  - package.json
  - public
  - scripts
  - server
  - src-tauri
  - src
  - tsconfig.json
  - vite.config.ts
  - wrangler.jsonc
- origin/MtuanDinh/current-working-frontend: 54f77ddbebd5c82ad97e62a65b7474b1a85060de
  - .gitignore
  - README.md
  - components.json
  - docs
  - package-lock.json
  - package.json
  - public
  - scripts
  - server
  - src-tauri
  - src
  - tsconfig.json
  - vite.config.ts
  - wrangler.jsonc

Đã duyệt cây thư mục của cả ba nhánh, đối chiếu auth.rs, tài liệu SMTP/API và giao diện đăng nhập. Chọn giữ bản SpaceLess-ui-old từ cd6dcb1; không merge hoặc thay giao diện bằng nhánh khác. PR nhắm main để review, không tự merge.

## Chạy thử local

Trong SpaceLess-ui-old, mở ba terminal:

```powershell
npm run mailbox
```

```powershell
npm run backend:mail
```

```powershell
npm run ui
```

- Giao diện: http://127.0.0.1:1421/
- Hộp thư kiểm thử: http://127.0.0.1:18025/ — tải lại sau khi gửi yêu cầu.
- Dùng email đã đăng ký với tài khoản local, bấm liên kết Đặt lại mật khẩu trong email, nhập mật khẩu mới rồi quay lại đăng nhập bằng username.
- SMTP thực trên loopback, email chỉ lưu trong RAM, không gửi ra Internet. Tắt hộp thư sẽ mất email.
- Nếu thiếu PostgreSQL: pwsh -NoProfile -File scripts/setup-local-postgres.ps1. Data đặt trong .runtime.local/data, không commit database.
- Build Rust: npm run backend:build (cần Cargo và toolchain GNU/MSVC phù hợp).

## Luồng và giới hạn

- POST forgot-password giữ thông báo trung tính và hạn mức hiện có; backend gửi mail SMTP với token ngẫu nhiên 15 phút.
- Trang /reset-password hỗ trợ liên kết mới dùng #token và liên kết cũ dùng query token. Token được xóa khỏi URL sau khi trang đọc; không lưu vào localStorage/sessionStorage. Email mới dùng fragment để token không đi vào HTTP access log.
- POST reset-password kiểm tra token, đổi hash mật khẩu, vô hiệu token và phiên cũ; không đăng nhập tự động. UI xác nhận mật khẩu khớp, hiển thị lỗi và yêu cầu liên kết mới.
- SMTP_TLS=none chỉ chấp nhận SMTP_HOST là IP loopback. Mặc định email thật tiếp tục dùng TLS 465 hoặc STARTTLS 587.
- Để gửi email thật, cấu hình SMTP_HOST/SMTP_PORT/SMTP_FROM/SMTP_USERNAME/SMTP_PASSWORD và PASSWORD_RESET_URL trên backend. Không đưa secrets vào VITE_*. Chưa nghiệm thu Gmail/SMTP Internet hoặc mở link trong native Tauri.

## Kiểm chứng

Kết quả thực tế và ảnh giao diện được lưu local trong docs/qa/ theo quy tắc repo; không commit email hoặc token khôi phục.

Nhánh triển khai: codex/noi-luong-quen-mat-khau-email. Chứa cả sửa môi trường local từ lần khôi phục trước (PostgreSQL ở vị trí bền vững), vì đó là điều kiện chạy được bản giao diện này.


Đã kiểm chứng trên backend build mới: Rust unit 6/6, TypeScript/Vite build đạt. `npm run test:recovery` đạt cả 9 kiểm tra SMTP/REST: nhận email thật ở hộp thư local, thông báo trung tính, fragment link, kiểm tra mật khẩu, đổi mật khẩu, từ chối mật khẩu cũ, thu hồi phiên cũ, token một lần và đăng nhập mới.

Playwright đã đi từ Quên mật khẩu → hộp thư local → bấm liên kết trong email → đổi mật khẩu → đăng nhập vào workspace; đồng thời kiểm tra token thiếu, xác nhận không khớp, token đã dùng, yêu cầu email mới và xóa token khỏi URL. Đã xem ảnh 1440×1000 và 390×844; không tràn ngang. Ảnh local: `docs/qa/recovery-desktop.png`, `docs/qa/recovery-narrow.png`; kết quả: `docs/qa/password-recovery-results.json`. HTTP 400 khi thử lại token đã dùng là kết quả từ chối có chủ đích. Chưa chạy Tauri native hoặc SMTP Internet.
