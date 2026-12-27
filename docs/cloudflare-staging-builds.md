# Build và deploy Cloudflare staging API

Worker `spaceless-staging-api` chạy backend Rust trong `server/cloudflare-api`.

## Quyền chia sẻ màn hình

Worker Rust xử lý POST /api/v1/rooms/{id}/voice/screen và xác minh tài khoản, phòng và phiên thoại trước khi cấp token LiveKit. [Entry point staging](../server/cloudflare-api/staging-screen/main-entry.mjs) vẫn xuất ScreenSession để các Durable Object đã tồn tại hoàn thành việc kiểm tra phiên cũ.

Sau khi triển khai, kiểm tra người dùng đang ở trong phòng phát được màn hình. Yêu cầu dùng phiên của người khác hoặc phiên đã rời phòng phải bị từ chối.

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

Trước khi triển khai Worker, áp dụng các migration trong `server/migrations` theo thứ tự. Khám phá cần cả `0013_discovery.sql` và `0014_discovery_ranking.sql`. Sau đó chạy `worker-role.sql` với vai trò Hyperdrive để cấp quyền và bật RLS. Không cấp quyền trực tiếp cho Data API client.

Kiểm tra Khám phá với tài khoản tạm sau khi triển khai. Nếu `preferences`, `feed`, `popular` và `people` cùng trả 404, đối chiếu phiên bản Worker đang nhận lưu lượng với bản vừa triển khai. Danh sách kênh có thể trống nếu chưa có chủ kênh bật Khám phá cho kênh đủ điều kiện.

Để kiểm chứng, đặt `SPACELESS_TEST_TOOLS` thành đường dẫn tới `node_modules` chứa `pg`, `ws`, `playwright`; đặt `SPACELESS_STAGING_CA` thành tệp CA PostgreSQL và nạp `DATABASE_URL` từ nơi lưu bí mật. Chạy `node server/cloudflare-api/verify-public-client.mjs` từ gốc repo. Đặt thêm `SPACELESS_VERIFY_EXE` để kiểm tra qua Tauri IPC và form đăng nhập thật. Runner tạo tài khoản/phòng riêng và dọn dữ liệu sau lượt chạy; kết quả ở `docs/qa/public-client/`.

Kiểm chứng giới hạn gửi tin, đồng bộ lại sau mất kết nối, đăng nhập Google, khôi phục mật khẩu và chia sẻ màn hình VP8 từ app Windows bằng `node server/cloudflare-api/verify-staging-scenarios.mjs`; xem [kịch bản kiểm thử staging](staging-test-scenarios.md).

Kiểm chứng media thật bằng `verify-livekit-cloud.mjs` với `SPACELESS_PUBLIC_CLIENT_SMOKE=1`. Runner dùng cấu hình DB/LiveKit staging hiện có, truyền âm thanh hai chiều và video thử giữa hai máy khách Cloud, rồi thu hồi phiên và dọn dữ liệu. Không dùng kết quả cấp token đơn thuần để kết luận media hoạt động.

Cấu hình `wrangler.jsonc` ở gốc repo phục vụ frontend `spaceless`. Không dùng cấu hình đó cho Worker API. Không đánh dấu ba Durable Object là `deleted` để xử lý lỗi deploy nhầm frontend.

## Cache lịch sử và tác vụ nền

`DB` tiếp tục tắt cache. `DB_CACHED` trỏ tới `spaceless-staging-history-cache`, chỉ đọc nội dung lịch sử có khóa room revision; TTL 60 giây và không trả stale. Tài khoản kết nối riêng dùng quyền trong `history-cache-role.sql`; không cấp quyền auth hoặc ghi. Hai pool có origin connection limit 5 mỗi pool. Giữ cả hai binding khi cập nhật Build Output hoặc deploy bằng PowerShell.

Cron kiểm tra voice và thử lại outbox mỗi phút; dọn tệp mỗi 10 phút theo thời điểm tick được cung cấp. Chi tiết thiết kế, phiên bản kiểm chứng và cách kiểm tra số query origin nằm trong [hyperdrive-optimization.md](hyperdrive-optimization.md).

## Xem trước liên kết trong SpaceLess GPUI

GPUI gọi `POST /api/v1/link-previews` bằng phiên đăng nhập SpaceLess. Gửi tin trong GPUI không kích hoạt Google Chat. Khi thử lại sau khi cập nhật Worker, thoát hẳn ứng dụng rồi mở lại để xóa kết quả cũ trong bộ nhớ.

Với video YouTube công khai, kiểm tra tiêu đề, tên kênh và ảnh thu nhỏ trên cả liên kết đầy đủ và `youtu.be`. Thẻ Facebook cơ bản chỉ hiển thị loại liên kết và tên miền. Trạng thái `unverified` cho biết liên kết chưa được xác minh an toàn.

## Google Chat trên staging

Trong Google Chat API của dự án SpaceLess, dùng chế độ Workspace add-on với HTTP endpoint. Đặt URL của Message hoặc URL chung cho các trigger thành `https://spaceless-staging-api.whgaming200.workers.dev/api/v1/google-chat` và giữ nguyên đường dẫn, không có dấu gạch chéo cuối.

Đăng ký mẫu `*.youtube.com`, `*.github.com`, `*.facebook.com` với tiền tố đường dẫn trống. Đăng ký thêm từng tên miền gốc nếu cần nhận cả liên kết không có tên miền con, đặc biệt là `github.com`. Trong phòng có ứng dụng, gửi một đường dẫn phù hợp, ví dụ `https://www.youtube.com/watch?v=M7lc1UVf-VE`. Kiểm tra thẻ đính kèm ngay bên dưới tin nhắn và nút mở liên kết.

Worker xác minh chữ ký OIDC bằng khóa công khai Google, issuer, audience, hạn dùng và email tài khoản dịch vụ đã xác minh của dự án. Nếu chuyển dự án hoặc tên miền, cập nhật endpoint và tài khoản dịch vụ trong `staging-screen/google-chat.mjs` cùng các bài kiểm thử. Không dùng OAuth Client Secret của ứng dụng desktop để xác thực sự kiện Chat.

Chỉ trường `chat.messagePayload.message.matchedUrl.url` được dùng để dựng thẻ. Với video YouTube và kho GitHub, Worker gửi mã video hoặc tên chủ sở hữu và kho đến API công khai tương ứng. Facebook dùng thông tin từ đường dẫn. Nếu nguồn không có metadata, thẻ vẫn có nút mở liên kết. Sự kiện khác nhận phản hồi rỗng.

Từ `server/cloudflare-api`, sau khi cài dependency, chạy `node --test staging-screen/check-google-chat.mjs`. Một POST không có bearer token phải nhận HTTP 401.

- [Google Chat link previews](https://developers.google.com/workspace/chat/preview-links)
- [Xác thực yêu cầu từ Google Chat](https://developers.google.com/workspace/chat/verify-requests-from-chat)
