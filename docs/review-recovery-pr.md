# Review UI cũ và khôi phục mật khẩu

Nhánh sửa: `codex/fix-recovery-review-cloudflare`. Tích hợp `main` và giữ giao diện cũ; không tự merge PR vào main.

## Những nhận xét PR #12 đã xử lý trong code

1. Dùng nguyên lịch sử 0001–0011 của main. Bỏ migration trùng 0007_message_context; context thuộc 0009. Không sửa checksum trong database đang dùng.
2. Worker nhận cả POST `/api/v1/auth/forgot-password` và `/api/v1/auth/reset-password`, chuyển tiếp đến backend SMTP được cấu hình qua HTTPS, không theo redirect; timeout 10 giây. Nếu chưa cấu hình, trả 503 thay vì 404.
3. `backend:mail` từ chối DATABASE_URL được truyền/kế thừa và chỉ dùng DB loopback `spaceless_test_mailbox`. Backend local thường/Gmail dùng `spaceless_ui_review`. DB cũ `spaceless_current_ui` giữ nguyên; không dùng nó trực tiếp với lịch sử migration mới. Tài khoản phải tạo trong đúng môi trường đang review.
4. Ô đăng nhập cho nhập tối đa 256 đơn vị UTF-16 để chứa 128 Unicode scalar như backend/reset. Đã thử đặt lại và đăng nhập với 65 emoji.
5. Xóa token khỏi trạng thái khi reset thành công hoặc quay về đăng nhập/yêu cầu mới. Đã thử đăng nhập rồi đăng xuất trong cùng tab, không trở lại form với token đã dùng.
6. Read-state chỉ dùng message có room_id khớp phòng đang mở; effect theo dõi room_sequence cuối.
7. Hook thoại lưu trạng thái tắt tai nghe và áp dụng trước khi gắn mỗi audio track mới; reset khi rời phòng. Chưa kiểm chứng media thực với LiveKit Cloud.
8. Khôi phục entry HTML/Vite tương thích UI cũ và cấu hình `wrangler.jsonc` trỏ assets tới dist. Build frontend và Wrangler deploy dry-run đã đạt. Dry-run không đồng nghĩa deployment Cloudflare đã thành công.
9. Giữ lớp CORS/WebSocket giới hạn origin của UI cũ trên backend main, không bỏ xác thực JWT/Google/notifications của main.

## Review nhanh bằng hộp thư local

Trong `SpaceLess-ui-old`, mở ba terminal riêng:

```powershell
npm run mailbox
```

```powershell
npm run backend:mail
```

```powershell
npm run ui
```

Nếu terminal đã đặt DATABASE_URL, xóa biến ở chính terminal test (`Remove-Item Env:DATABASE_URL`) trước khi chạy backend:mail. Không chuyển database dùng chung sang hộp thư local.

1. Mở http://127.0.0.1:1421/ → Tạo tài khoản bằng email dạng `review@example.test`, tên đăng nhập riêng và mật khẩu ít nhất 12 ký tự. Đây là DB test mới, các tài khoản ở DB cũ không tự chuyển sang.
2. Đăng nhập → kiểm tra sảnh, tạo kênh/phòng TEXT, gửi tin. Dùng trình duyệt thứ hai với tài khoản khác để kiểm tra lời mời kết bạn/kênh hiện trên chuông và chấp nhận/từ chối.
3. Đăng xuất → Quên mật khẩu → nhập đúng email đã đăng ký. Response phải trung tính, không xác nhận email có tồn tại.
4. Mở http://127.0.0.1:18025/, tải lại hộp thư, bấm Đặt lại mật khẩu. Chỉ hộp thư test trên máy, không phải Gmail.
5. Kiểm tra thanh địa chỉ không còn token. Nhập hai mật khẩu khác nhau phải bị từ chối; nhập hai mật khẩu mới khớp nhau phải đổi được.
6. Quay về đăng nhập: mật khẩu cũ phải thất bại, mật khẩu mới phải vào workspace. Đăng xuất trong cùng tab phải hiện trang đăng nhập bình thường.
7. Bấm lại link email đã dùng phải báo không hợp lệ/hết hạn. Link chỉ có hiệu lực 15 phút và một lần. Yêu cầu tối đa 3 lần/email trong 15 phút; gặp 429 thì chờ, không thử liên tục.
8. Thu hẹp cửa sổ xuống khoảng 390px: form/nút vẫn dùng được, không tràn ngang. Không chụp/chia sẻ token trong email.

Chạy tự động: `npm run test:recovery`. Test tạo tài khoản fixture mới, nhận SMTP thật ở hộp thư local, đổi mật khẩu, từ chối mật khẩu/phiên cũ và token đã dùng, rồi đăng nhập mới.

## Review Gmail thật

1. Chạy `npm run smtp:configure` và nhập đúng Gmail gửi thư + Mật khẩu ứng dụng. Không gửi mã trong chat/PR, không dùng mật khẩu Gmail thường.
2. Chạy `npm run smtp:check`. Chỉ tiếp tục khi có thông báo TLS và SMTP authentication OK. Lần kiểm tra trong phiên sửa này Gmail trả **535**; chưa chứng minh gửi Gmail thành công. Cần nhập lại App Password đúng tài khoản.
3. Dừng backend local-mail bằng Ctrl+C, chạy `npm run backend:gmail` (UI vẫn `npm run ui`). Không chạy hai backend cùng cổng.
4. Tạo tài khoản trong DB `spaceless_ui_review` bằng địa chỉ nhận email thật của mình. Đăng xuất → Quên mật khẩu → nhập địa chỉ đó → kiểm tra Inbox/Spam → bấm link → đổi mật khẩu → đăng nhập bằng username và mật khẩu mới.
5. Link local trỏ 127.0.0.1:1421 nên mở email trên cùng máy; không dùng điện thoại/máy khác để bấm link local.

## Điều kiện staging/Cloudflare còn cần người triển khai

Frontend tĩnh Cloudflare không chạy Rust SMTP/PostgreSQL. Preview phải có `VITE_API_ORIGIN` trỏ API staging (không dùng localhost), và backend cho phép origin preview tương ứng. Không đưa khóa Gmail/SMTP vào VITE_*.

Để kích hoạt hai route proxy trên `spaceless-staging-api`:

- Có backend Rust SMTP chạy tại URL HTTPS truy cập công khai, dùng **cùng database** với Worker staging và cùng chính sách tài khoản.
- Đặt `RECOVERY_BACKEND_ORIGIN=https://backend.example.com` trên Worker (không kèm path/query/fragment).
- Đặt secret `RECOVERY_PROXY_SECRET` ngẫu nhiên ít nhất 32 ký tự trên cả Worker và backend. Secret chỉ nằm trong cấu hình server. Backend chỉ tin IP gốc do proxy chuyển khi secret đúng; không tin header IP do client tự gửi.
- Đặt SMTP và PASSWORD_RESET_URL là URL frontend thực trên backend, rồi deploy Worker bằng quy trình deploy hiện có. Script deploy đã hỗ trợ hai biến recovery.
- Kiểm tra cả hai endpoint sau deploy; không chấp nhận 404 hoặc 503 là nghiệm thu gửi thư thành công. Kiểm tra thu hồi phiên của cùng tài khoản ở cả REST/WebSocket staging.

Hiện chưa có URL backend SMTP công khai/secret deployment trong phiên này; **chưa triển khai/nghiệm thu recovery staging thật**. Proxy đã compile native và WASM, có test nhận dạng route. PR phải giữ trạng thái draft cho tới khi cấu hình deployment và Gmail được xác minh.

## Bằng chứng đã chạy

- Vite/TypeScript build đạt; Wrangler 4 deploy dry-run đọc đúng dist và thoát thành công.
- Rust backend: 16 unit đạt, 1 Google database integration bị bỏ qua có chủ đích (cần DB riêng).
- API integration kế thừa main: 35/35, 524 requests, không route bỏ sót; ngoại lệ thành công với mã OAuth Google thật chưa nghiệm thu. `docs/qa/pr-review-api/result.json` lưu local.
- SMTP recovery local 9/9; Playwright kiểm tra 65 emoji và vòng reset → login → logout không khôi phục token cũ.
- Migration của nhánh khớp main; database test có đủ 11 migration; LocalMail từ chối URL DB kế thừa trước truy cập database.

Không commit credential, email capture, token reset, DB, target build hoặc docs/qa. Không tuyên bố build Tauri native/media/Gmail/staging recovery đã đạt khi chưa kiểm chứng.
