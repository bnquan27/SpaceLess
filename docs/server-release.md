# Hai bản server Rust local (Windows)

| Bản | EXE tính từ gốc repo | API | Dữ liệu |
| --- | --- | --- | --- |
| Ổn định | `server/target/server-stable/spaceless-server.exe` | `127.0.0.1:55440` | DB và cấu hình local hiện có; `start_backend.ps1` là launcher riêng của máy, không có trong checkout mới. |
| Thử nghiệm | `server/target/server-test/spaceless-server.exe` | `127.0.0.1:55640` | PostgreSQL QA tại `127.0.0.1:55639`, DB `spaceless_test_server`, khóa JWT riêng. |

Không dùng chung DB, khóa phiên, bucket hay cấu hình nhà cung cấp giữa hai bản. Server chạy migration khi khởi động, trước khi báo sẵn sàng. Các EXE trong `target/debug` và `target/release` là file build nội bộ, không phải bản bàn giao. Không thay đổi Cloudflare staging trong quy trình này.

## Build và chạy Thử nghiệm

Từ gốc repo, chuẩn bị cụm PostgreSQL QA trên cổng `55639` có ICU `und-x-icu`. Tạo một DB trống mới tên `spaceless_test_ci_*` cho mỗi lượt build. Cấu hình `SPACELESS_TEST_DATABASE_URL` bằng URL của DB đó qua môi trường, rồi chạy:

```powershell
./scripts/server-release.ps1 -Action BuildTest -Psql (Get-Command psql.exe).Source
```

Script build Rust với lockfile, chạy bộ REST/WebSocket với gateway và nhà cung cấp mô phỏng, rồi chỉ thay EXE Thử nghiệm nếu đạt. `server/target/server-test/build.json` ghi hash, commit, trạng thái checkout và đường dẫn báo cáo. Có thể dọn DB CI sau khi giữ lại báo cáo; không chạy bộ kiểm thử trên DB Ổn định. Bản build từ checkout chưa commit chỉ dùng thử.

Để chạy API thử nghiệm, tạo riêng DB `spaceless_test_server`, đổi `SPACELESS_TEST_DATABASE_URL` sang DB đó và nạp `SPACELESS_TEST_SERVER_JWT_SECRET` riêng (tối thiểu 32 ký tự). Không đưa khóa vào Git, log hoặc tham số dòng lệnh.

```powershell
./scripts/server-release.ps1 -Action RunTest
```

Script chạy foreground; dùng `Ctrl+C` để dừng. Kiểm tra `GET http://127.0.0.1:55640/api/v1/status` trả `ready`. Chế độ này không nạp nhà cung cấp thật. Nếu cần kiểm tra tải tệp, dùng cùng binary với `SERVER_MODE=gateway` trong môi trường QA riêng (cổng, khóa và kho riêng), sau khi API QA đã áp dụng migration. Hai EXE desktop bàn giao vẫn trỏ `55440`; kiểm thử desktop với `55640` dùng binary tạm như trong hướng dẫn QA.

## Đưa lên Ổn định — sau khi người dùng duyệt

1. Xác nhận SHA-256 và hồ sơ QA của đúng EXE được duyệt, được build từ checkout sạch. Kiểm tra tương thích với desktop hiện dùng. Diễn tập nâng cấp và khôi phục trên DB riêng, không chạy worker/nhà cung cấp ngoài trên bản sao dữ liệu thật.
2. Trong khoảng bảo trì, dừng API và gateway nếu đang dùng. Sao lưu DB trước migration, xác minh bản sao bằng phục hồi thử; giữ EXE cũ dưới dạng bản sao lưu. Giữ nguyên cấu hình và khóa phiên của Ổn định.
3. Thay EXE tại `server-stable` bằng đúng binary đã kiểm thử và đối chiếu hash. Bật API qua `start_backend.ps1`; chỉ bật lại gateway sau khi API sẵn sàng. Kiểm tra migration, readiness và luồng DM → chuông trước khi mở lại sử dụng.
4. Nếu lỗi, không giả định chỉ đổi ngược binary là đủ. Dùng quy trình rollback đã diễn tập. Khi cần khôi phục snapshot trước migration, các ghi phát sinh sau snapshot không có trong bản khôi phục; giữ API đóng trong lúc xác minh để tránh phát sinh ghi mới.