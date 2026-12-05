# Hai bản SpaceLessApp Desktop (Windows)

| Bản | Đường dẫn tương đối từ gốc repo | Dùng khi |
| --- | --- | --- |
| Ổn định | `src-tauri/target/desktop-stable/SpaceLessApp.exe` | Sử dụng thường xuyên. Ban đầu là Orbit Touchpad đã được nghiệm thu thao tác cuộn. |
| Thử nghiệm | `src-tauri/target/desktop-test/SpaceLessApp-Test.exe` | Kiểm tra thay đổi mới. Ban đầu là Orbit Indicator. |

Các bản build mới trỏ đến `https://spaceless-staging-api.whgaming200.workers.dev/api/v1`, không cần staging token. EXE cũ vẫn giữ endpoint đã nhúng khi build và cần được cập nhật. Mỗi bản giữ mã định danh và hồ sơ WebView2 riêng; cần đăng nhập lại sau khi đóng và mở ứng dụng. Không sao chép token hoặc hồ sơ giữa hai bản.

## Cập nhật bản Thử nghiệm

Từ gốc repo, cài phụ thuộc npm nếu cần và cấu hình `SPACELESS_PLAYWRIGHT` trỏ tới thư mục package Playwright để chạy smoke test desktop. Giữ Cloudflare API ở trạng thái sẵn sàng, đóng bản Thử nghiệm, rồi chạy:

```powershell
.\scripts\desktop-release.ps1
```

Script build Tauri, xác minh API và mã định danh, rồi chạy smoke test màn hình đăng nhập với hồ sơ tạm. Chỉ khi đạt mới thay đúng `SpaceLessApp-Test.exe` và ghi hash, commit, trạng thái checkout vào `build.json`. Script không thay bản Ổn định và không gửi tin hay đăng nhập tự động vào API Cloudflare. Nếu muốn đưa lên Ổn định, phải build và nghiệm thu bản Thử nghiệm từ **checkout Git sạch**; bản build từ thay đổi chưa commit chỉ dùng thử.

## Đưa bản Thử nghiệm lên Ổn định

Sau khi người dùng xác nhận bản Thử nghiệm chạy ổn với server Cloudflare, dùng đúng checkout sạch của build đó và SHA-256 đã nghiệm thu:

```powershell
.\scripts\desktop-release.ps1 -Channel Stable -ApprovedTestSha256 $approvedHash
```

Script kiểm tra hash của EXE Thử nghiệm với hồ sơ build, xác minh commit, rồi build lại cùng mã nguồn với mã định danh riêng của bản Ổn định. Không đổi tên EXE Thử nghiệm để phát hành Ổn định. Bản Ổn định trước đó được lưu trong một `previous.zip` cạnh EXE. Để quay lui, đóng bản Ổn định, giải nén vào thư mục tạm, kiểm tra bản sao rồi thay EXE ở đúng đường dẫn cố định. Không giữ các EXE quay lui cạnh hai bản đang sử dụng.

## QA và thành phần nội bộ

- Khi QA tạo tài khoản hay gửi tin, dùng EXE tạm với API và DB QA riêng; không chạy ca `desktop live` trên cổng `55440`. Giữ báo cáo và ảnh QA, không tạo thêm bản bàn giao theo tên tính năng.
- `src-tauri/target/windows-release-qa/` là cache build nội bộ. Giữ `src-tauri/target/release/spaceless-app.exe` cho staging và liên kết Windows `spacelessapp://`; đây không phải bản bàn giao thứ ba. Không sửa đăng ký Google Sign-In trong quy trình này.
- Quy trình desktop không cập nhật server, DB, hay `start_backend.ps1`. Đồng bộ DM và chuông Thông báo trên local là hạng mục backend riêng.