# Thử đăng nhập Google trên Windows

## Cấu hình Google và máy chủ Rust

1. Trong Google Auth Platform, cấu hình màn hình đồng ý. Nếu ứng dụng ở chế độ **Testing**, thêm tài khoản Google dùng để thử vào danh sách **Test users**.
2. Tạo OAuth client loại **Desktop app**. Windows mở trình duyệt mặc định và nhận phản hồi tại cổng tạm trên `127.0.0.1`.
3. Đặt `GOOGLE_OAUTH_CLIENT_ID` và `GOOGLE_OAUTH_CLIENT_SECRET` trong môi trường của máy chủ Rust. Giữ client secret trên máy chủ. Dùng một cơ sở dữ liệu thử riêng và khởi động API để SQLx áp dụng migration.

[Google OAuth 2.0 cho ứng dụng desktop](https://developers.google.com/identity/protocols/oauth2/native-app) · [Cách chạy máy chủ Rust](rust-server-run.md)

## Chạy ứng dụng

Trong một terminal khác, đặt địa chỉ API và client ID công khai của cùng OAuth client trước khi chạy Tauri.

```powershell
$env:VITE_SPACELESS_API_URL = 'http://127.0.0.1:8080/api/v1'
$env:VITE_GOOGLE_CLIENT_ID = '<Google Desktop client ID>'
npm run tauri -- dev
```

Với máy chủ từ xa, dùng URL HTTPS kết thúc bằng `/api/v1`. Đặt cùng hai biến khi chạy `npm run tauri -- build --no-bundle` để thử bản build Windows. Bản xem trước thiết kế ở `/design` dành cho kiểm tra giao diện.

Để tạo EXE Windows, đặt `VITE_GOOGLE_CLIENT_ID` trước khi chạy `npm run desktop:build -- --no-bundle`. Với staging, lấy Client ID công khai từ `GOOGLE_OAUTH_CLIENT_ID` trong `.env.staging.local` nếu đã có tệp này. Để tạo bộ cài Windows, chạy `npm run desktop:build`.

Chọn **Đăng nhập bằng Google** trên màn hình Orbit và hoàn tất xác thực trong trình duyệt. Sau khi API xác nhận hồ sơ, SpaceLessApp yêu cầu hệ điều hành đưa cửa sổ đang mở ra trước. Nếu vẫn ở trình duyệt, chọn **Mở SpaceLessApp** trên trang kết quả. Đăng xuất và thử lại với cùng tài khoản Google để kiểm tra API cấp phiên mới cho cùng một tài khoản.

Lần đầu, máy chủ dùng email đã xác minh và tên Google khi có, rồi sinh tên đăng nhập SpaceLess. Ngày sinh và số điện thoại để trống. Tài khoản chỉ dùng Google tiếp tục đăng nhập qua Google. Nếu email đã thuộc tài khoản SpaceLess khác, hãy dùng phương thức đăng nhập hiện có của tài khoản đó.

## Mở ứng dụng Windows với API Cloudflare staging

Thoát bản SpaceLessApp đang mở trước khi chạy lệnh từ thư mục dự án. Đặt `GOOGLE_OAUTH_CLIENT_ID` và `STAGING_GATE_TOKEN` trong `.env.staging.local`, rồi chạy:

```powershell
.\src-tauri\start-staging.ps1 -Build
```

Bỏ `-Build` khi mở lại bằng bản đã build. Nếu đã có tệp JSON riêng chứa `STAGING_GATE_TOKEN`, truyền đường dẫn qua `-StagingSecretsPath`. Chương trình khởi chạy chuyển khóa staging vào tiến trình desktop. Giữ `GOOGLE_OAUTH_CLIENT_SECRET` trên máy chủ.

## Dùng Supabase cho môi trường staging

Supabase phù hợp khi cần một PostgreSQL dùng chung cho staging. Giữ Rust làm máy chủ API và nơi cấp phiên SpaceLess. Dùng một project staging riêng và tắt **Data API** trước khi áp dụng migration.

1. Lấy chuỗi kết nối PostgreSQL từ màn hình **Connect**. Dùng kết nối trực tiếp nếu máy chủ hỗ trợ IPv6, hoặc **Session pooler** cổng `5432` nếu máy chủ chỉ có IPv4.
2. Kiểm tra PostgreSQL có collation `und-x-icu` và vai trò chạy migration có quyền tạo bảng, chỉ mục, và hàm. Giữ TLS khi kết nối từ máy chủ đến Supabase.
3. Đặt chuỗi kết nối làm `DATABASE_URL` trên máy chủ Rust. Nếu dùng Supabase MCP để kiểm tra schema, giới hạn MCP vào project staging và bật chế độ chỉ đọc.

Sau khi áp dụng migration và cấp quyền bằng `worker-role.sql` và `history-cache-role.sql`, chạy lệnh sau từ gốc repo. Nạp thông tin kết nối staging vào môi trường `psql` và thay hai tên vai trò bằng tên dùng trong Hyperdrive.

```powershell
psql -X -v ON_ERROR_STOP=1 -v worker_role=WORKER_ROLE -v history_cache_role=HISTORY_CACHE_ROLE -f server/cloudflare-api/supabase-security.sql
```

Chạy lại script sau khi thêm bảng hoặc thay vai trò Hyperdrive. Trong Security Advisor, kiểm tra ba mục **RLS Disabled in Public**, **Security Definer View** và **Sensitive Columns Exposed**. Script cấu hình PostgREST dùng một schema trống để xử lý log `pg_pgrst_no_exposed_schemas`. Xem hướng dẫn đặt lại cấu hình nếu sau này cần bật Data API. [Hướng dẫn xử lý lỗi schema của Supabase](https://supabase.com/kb/troubleshooting/schema-pg_pgrst_no_exposed_schemas-does-not-exist)

Máy chủ Rust giữ một PostgreSQL advisory lock trong suốt vòng đời của kết nối. Dùng kết nối trực tiếp hoặc **Session pooler** để giữ khóa đó qua các giao dịch.

[Kết nối PostgreSQL trên Supabase](https://supabase.com/docs/guides/database/connecting-to-postgres) · [Tắt Data API](https://supabase.com/docs/guides/api/securing-your-api) · [Supabase MCP](https://supabase.com/docs/guides/ai-tools/mcp)
