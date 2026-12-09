# SpaceLessApp

Trang đăng nhập Orbit cho ứng dụng nhắn tin, đàm thoại thời gian thực. Giao diện tiếng Việt, stack **React + TypeScript / Rust + Tauri / LiveKit**. App mở trực tiếp vào đăng nhập với phi hành gia floating; xác thực thật chưa được kết nối.

## Chạy giao diện

```powershell
npm install
npm run dev
```

Mở [trang đăng nhập](http://127.0.0.1:1420). Bộ chọn thiết kế được giữ tại [phòng thiết kế](http://127.0.0.1:1420/design) để tham khảo; lựa chọn ở đó không thay đổi hướng Orbit đã chốt của app.

```powershell
npm run build
npm run preview
```

## Chạy desktop

Cài Rust, C++ Build Tools và WebView2. [Điều kiện phát triển Tauri trên Windows](https://v2.tauri.app/start/prerequisites/)

Để bật đăng nhập Google trong EXE, đặt `VITE_GOOGLE_CLIENT_ID` thành OAuth Client ID công khai của cùng ứng dụng Desktop đã cấu hình trên máy chủ. Với staging, dùng giá trị `GOOGLE_OAUTH_CLIENT_ID` trong `.env.staging.local` nếu đã có tệp này. Giữ Google Client Secret trên máy chủ. [Hướng dẫn đăng nhập Google](docs/google-sign-in.md)

```powershell
$env:VITE_GOOGLE_CLIENT_ID = '<Google Desktop Client ID>'
npm run desktop:build -- --no-bundle
```

Mở `src-tauri/target/release/spaceless-app.exe` sau khi build. Để kết nối API khác, đặt thêm `VITE_SPACELESS_API_URL` trước khi build. Để chạy ở chế độ phát triển, dùng `npm run desktop:dev`.

Để tạo bộ cài Windows, chạy `npm run desktop:build`. Các bộ cài nằm trong `src-tauri/target/release/bundle/`.

## Cấu trúc

- `src/components/ui/space-login.tsx`: component độc lập với prop `direction` và callback `onSubmit`.
- `src/components/sign-in-explorer.tsx`: giao diện chọn thiết kế, lưu lựa chọn, tải ghi chú.
- `src/index.css`: styles và tokens theo từng biến thể; font được self-host trong bundle.
- `src/lib/utils.ts`: helper `cn`; `components.json` cấu hình đường dẫn shadcn + Tailwind 4.
- `src-tauri/`: shell Rust/Tauri 2.
- `docs/`: đặc tả gốc và tài liệu dự án.
- `scripts/qa/`: runner kiểm thử dùng chung; xem [hướng dẫn QA](docs/desktop-qa.md).

Thêm component shadcn bằng `npx shadcn@latest add <component>` khi cần. Thư mục chuẩn của dự án là `src/components/ui/` qua alias `@/components/ui`, không cần tạo thêm thư mục `/components/ui` trùng lặp.

## Phạm vi

Trang đăng nhập và đăng ký Orbit trong app desktop cho phép kiểm tra giao diện và thông tin nhập. Các form chưa gửi dữ liệu mạng; khôi phục chưa gửi mail và đăng ký chưa tạo tài khoản. Component đăng nhập hỗ trợ callback bất đồng bộ, loading và lỗi để nối xác thực thật sau. LiveKit sẽ dùng cho phòng VOICE theo đặc tả; chưa có tính năng gọi trong bản này.

Tài liệu hệ thống: `docs/Dac_ta_he_thong_MVP_v1.docx`. Đăng nhập theo đặc tả dùng tên đăng nhập + mật khẩu, dù mẫu tham khảo ban đầu dùng email.
