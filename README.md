# SpaceLess

Ứng dụng Windows x64 dùng Rust và GPUI cho nhắn tin, phòng thoại và chia sẻ màn hình.

## Chạy ứng dụng

Cài Rust MSVC, Visual Studio C++ Build Tools và Windows SDK. Từ gốc repo, chạy các lệnh sau trong PowerShell.

    cd desktop
    cargo run --locked --bin spaceless

Xem [hướng dẫn đóng gói](docs/gpui-release.md) để tạo bộ cài bằng Inno Setup và cấu hình Google OAuth.

## Trang mở liên kết

Thư mục web chứa HTML và JavaScript tĩnh cho lời mời và khôi phục mật khẩu. Chạy npm run build ở gốc repo để tạo dist/web cho Cloudflare Workers Assets. Chạy npm ci khi cần LiveKit JS cho kiểm thử media.

## Tài liệu

- [Kiến trúc](docs/architecture.md)
- [Kiểm thử desktop](docs/desktop-qa.md)
- [Đối chiếu chức năng và các ca còn thiếu](docs/gpui-parity.md)
- [Chia sẻ màn hình và chuyển encoder](docs/gpui-silksong.md)
- [Worker trên staging](docs/cloudflare-staging-builds.md)
