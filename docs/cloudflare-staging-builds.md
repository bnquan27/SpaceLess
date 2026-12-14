# Build và deploy Cloudflare staging API

Worker `spaceless-staging-api` chạy backend Rust trong `server/cloudflare-api`.

## Giữ luồng khôi phục mật khẩu khi deploy

Worker staging chính hiện tự cấp quyền tại `POST /api/v1/rooms/{id}/voice/screen`. [Entry point staging](../server/cloudflare-api/staging-screen/main-entry.mjs) ghép quyền chia sẻ và Durable Object `ScreenSession` vào gói Rust/Wasm đang chạy. Các route xác thực tiếp tục dùng gói đó để giữ bản khôi phục mật khẩu của teammate.

Trước khi thay gói staging bằng bản build từ repo, kiểm tra revision dùng để build đã có cả luồng khôi phục mật khẩu lẫn quyền chia sẻ trong Worker chính.

## Cấu hình Workers Builds

Trong **Settings > Builds**, đặt:

| Trường | Giá trị |
| --- | --- |
| Root directory | `server/cloudflare-api` |
| Build command | `bash build-ci.sh` |
| Deploy command | `npx --yes cf@1.0.0-rc.7 deploy --prebuilt` |
| Production branch | `main` |

`build-ci.sh` cài Rust nếu cần, thêm target WebAssembly và cài `worker-build` 0.9.0. `build.mjs` biên dịch Rust với lockfile rồi tạo Build Output cho `cf` trong `.cloudflare/output/v1`.

Gói staging khai báo `AuthApi`, `UserSockets`, `MessageOutbox` và `ScreenSession` với SQLite. Các binding DB, R2 và LiveKit trỏ tới tài nguyên staging hiện có. Các secret được khai báo bằng tên để kế thừa giá trị trên Cloudflare. Không lưu giá trị secret vào Git hoặc build output.

## Kiểm tra trước khi deploy thủ công

Tại `server/cloudflare-api`, chạy:

```sh
npm ci --prefix staging-screen --ignore-scripts
node build.mjs
npx --yes cf@1.0.0-rc.7 deploy --prebuilt --dry-run
npx --yes cf@1.0.0-rc.7 deploy --prebuilt
```

Máy local cần có Rust, target `wasm32-unknown-unknown` và `worker-build` 0.9.0. Trên Windows, có thể đặt `WORKER_BUILD` thành đường dẫn tới `worker-build.exe`.

Sau deploy, kiểm tra phiên bản mới nhận 100% lưu lượng, các namespace Durable Object giữ nguyên ID và đủ secret bindings. Pipeline đặt `SPACELESS_PUBLIC_API=true`: ứng dụng không cần staging token. `GET /api/v1/status` kiểm tra DB và trả `ready`; đăng nhập sai trả `401 INVALID_CREDENTIALS`. Các route dữ liệu và WebSocket vẫn xác minh JWT, phiên và quyền phòng. Secret staging chỉ bảo vệ request nội bộ giữa các Durable Object.

DB staging cần migration 1–12 của `server/migrations`. Áp dụng migration 0012 trước khi triển khai Worker API và giao diện. Migration này cho phép lưu chế độ kênh riêng tư và giữ nguyên chế độ của các kênh hiện có. Sau migration, áp dụng `worker-role.sql` với vai trò Hyperdrive để cấp quyền đăng ký, thao tác chat và bật RLS cho hai bảng chat mới. Không cấp quyền trực tiếp các bảng này cho Data API client.

Để kiểm chứng, đặt `SPACELESS_TEST_TOOLS` thành đường dẫn tới `node_modules` chứa `pg`, `ws`, `playwright`; đặt `SPACELESS_STAGING_CA` thành tệp CA PostgreSQL và nạp `DATABASE_URL` từ nơi lưu bí mật. Chạy `node server/cloudflare-api/verify-public-client.mjs` từ gốc repo. Đặt thêm `SPACELESS_VERIFY_EXE` để kiểm tra qua Tauri IPC và form đăng nhập thật. Runner tạo tài khoản/phòng riêng và dọn dữ liệu sau lượt chạy; kết quả ở `docs/qa/public-client/`.

Kiểm chứng giới hạn gửi tin, đồng bộ lại sau mất kết nối, đăng nhập Google, khôi phục mật khẩu và chia sẻ màn hình VP8 từ app Windows bằng `node server/cloudflare-api/verify-staging-scenarios.mjs`; xem [kịch bản kiểm thử staging](staging-test-scenarios.md).

Kiểm chứng media thật bằng `verify-livekit-cloud.mjs` với `SPACELESS_PUBLIC_CLIENT_SMOKE=1`. Runner dùng cấu hình DB/LiveKit staging hiện có, truyền âm thanh hai chiều và video thử giữa hai máy khách Cloud, rồi thu hồi phiên và dọn dữ liệu. Không dùng kết quả cấp token đơn thuần để kết luận media hoạt động.

Cấu hình `wrangler.jsonc` ở gốc repo phục vụ frontend `spaceless`. Không dùng cấu hình đó cho Worker API. Không đánh dấu ba Durable Object là `deleted` để xử lý lỗi deploy nhầm frontend.

## Cache lịch sử và tác vụ nền

`DB` tiếp tục tắt cache. `DB_CACHED` trỏ tới `spaceless-staging-history-cache`, chỉ đọc nội dung lịch sử có khóa room revision; TTL 60 giây và không trả stale. Tài khoản kết nối riêng dùng quyền trong `history-cache-role.sql`; không cấp quyền auth hoặc ghi. Hai pool có origin connection limit 5 mỗi pool. Giữ cả hai binding khi cập nhật Build Output hoặc deploy bằng PowerShell.

Cron kiểm tra voice và thử lại outbox mỗi phút; dọn tệp mỗi 10 phút theo thời điểm tick được cung cấp. Chi tiết thiết kế, phiên bản kiểm chứng và cách kiểm tra số query origin nằm trong [hyperdrive-optimization.md](hyperdrive-optimization.md).
