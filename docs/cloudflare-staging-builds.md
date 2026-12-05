# Build và deploy Cloudflare staging API

Worker `spaceless-staging-api` chạy backend Rust trong `server/cloudflare-api`.

## Cấu hình Workers Builds

Trong **Settings > Builds**, đặt:

| Trường | Giá trị |
| --- | --- |
| Root directory | `server/cloudflare-api` |
| Build command | `bash build-ci.sh` |
| Deploy command | `npx --yes cf@1.0.0-rc.7 deploy --prebuilt` |
| Production branch | `main` |

`build-ci.sh` cài Rust nếu cần, thêm target WebAssembly và cài `worker-build` 0.9.0. `build.mjs` biên dịch Rust với lockfile rồi tạo Build Output cho `cf` trong `.cloudflare/output/v1`.

Gói staging khai báo `AuthApi`, `UserSockets` và `MessageOutbox` với SQLite. Các binding DB, R2 và LiveKit trỏ tới tài nguyên staging hiện có. Các secret được khai báo bằng tên để kế thừa giá trị trên Cloudflare. Không lưu giá trị secret vào Git hoặc build output.

## Kiểm tra trước khi deploy thủ công

Tại `server/cloudflare-api`, chạy:

```sh
node build.mjs
npx --yes cf@1.0.0-rc.7 deploy --prebuilt --dry-run
npx --yes cf@1.0.0-rc.7 deploy --prebuilt
```

Máy local cần có Rust, target `wasm32-unknown-unknown` và `worker-build` 0.9.0. Trên Windows, có thể đặt `WORKER_BUILD` thành đường dẫn tới `worker-build.exe`.

Sau deploy, kiểm tra phiên bản mới nhận 100% lưu lượng, ba namespace Durable Object giữ nguyên ID và đủ secret bindings. API đăng nhập phải trả JSON: thiếu staging token trả `403 FORBIDDEN`, thông tin đăng nhập sai kèm staging token hợp lệ trả `401 INVALID_CREDENTIALS`.

Cấu hình `wrangler.jsonc` ở gốc repo phục vụ frontend `spaceless`. Không dùng cấu hình đó cho Worker API. Không đánh dấu ba Durable Object là `deleted` để xử lý lỗi deploy nhầm frontend.
