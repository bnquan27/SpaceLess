# Phát hành bản GPUI cho Windows

Cần Rust theo `desktop/rust-toolchain.toml`, Visual Studio Build Tools và Inno Setup 6. Từ gốc repo:

```powershell
$env:SPACELESS_GOOGLE_CLIENT_ID = '<OAuth Client ID công khai của app Desktop>'
.\packaging\build.ps1
```

Script build bản release rồi tạo `desktop\target\installer\SpaceLess-<phiên bản>-x64-Setup.exe` và in SHA-256. Phiên bản lấy từ `desktop/Cargo.toml`. Không đưa Client Secret vào lệnh build. Thêm `-WithoutGoogle` nếu chấp nhận bản tắt đăng nhập Google.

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
