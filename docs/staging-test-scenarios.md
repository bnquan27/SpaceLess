# Kịch bản kiểm thử tự động trên staging

Tài liệu này là hồ sơ kiểm thử cho năm chức năng trước đây chưa có kết quả tự động trên staging: giới hạn 5 tin trong 2 giây, đồng bộ lại sau khi mất kết nối, đăng nhập Google, khôi phục mật khẩu và phát chia sẻ màn hình VP8 từ ứng dụng Windows qua LiveKit Cloud.

Mọi kịch bản gọi Worker `spaceless-staging-api` qua API công khai bằng tài khoản thật. Mỗi lượt đăng ký tài khoản tạm có tiền tố riêng (`rlqa_`, `rsqa_`, `pwqa_`, `ggqa_`, `vpqa_`). Khi kết thúc, runner xóa mọi dòng của các tài khoản đó trong DB staging, kể cả khi kịch bản thất bại.

## Chạy

Chạy từ gốc repo. Runner đọc `.env.staging.local` (`DATABASE_URL`, `GOOGLE_OAUTH_CLIENT_ID`). Runner lấy `pg`, `ws`, `playwright` và `@livekit/rtc-node` từ `SPACELESS_TEST_TOOLS`, mặc định `.tools/qa/node_modules`. CA PostgreSQL lấy từ `SPACELESS_STAGING_CA`, mặc định là tệp CA Supabase trong `docs/qa/`.

```powershell
$env:SPACELESS_VERIFY_EXE = "$PWD\src-tauri\target\windows-release-qa\release\spaceless-app.exe"
node server/cloudflare-api/verify-staging-scenarios.mjs
```

Chạy riêng một kịch bản bằng `--only rate-limit,resync,google,password-recovery,native-vp8` hoặc gọi thẳng `server/cloudflare-api/verify-staging-<tên>.mjs`. Mỗi kịch bản ghi `docs/qa/staging-scenarios/<tên>.json`, còn runner tổng ghi `summary.json`. Báo cáo không chứa token, mật khẩu hay email. Kịch bản khôi phục mật khẩu dùng hạn mức theo IP (20 yêu cầu trong 15 phút), nên chạy tối đa khoảng 4 lượt trong 15 phút.

| Kịch bản | Tệp | Cần thêm |
| --- | --- | --- |
| Giới hạn 5 tin / 2 giây | `verify-staging-rate-limit.mjs` | — |
| Đồng bộ lại sau mất kết nối | `verify-staging-resync.mjs` | — |
| Đăng nhập Google | `verify-staging-google.mjs` | `SPACELESS_VERIFY_EXE` cho phần app desktop. Consent đầy đủ cần thêm tài khoản Google test, xem bên dưới. |
| Khôi phục mật khẩu | `verify-staging-password-recovery.mjs` | `SPACELESS_RECOVERY_QA_INBOX` để Worker gửi email thật |
| Chia sẻ màn hình VP8 | `verify-staging-native-vp8.mjs` | Bản exe Windows có feature `native-screen-share`. Mặc định dùng `windows-release-qa`. |

## Nội dung kiểm tra

**Giới hạn 5 tin / 2 giây.** Gửi song song 7 tin vào hai phòng: đúng 5 tin được nhận và 2 tin trả `429 MESSAGE_RATE_LIMITED` với `Retry-After: 2`. Khi đang bị giới hạn, gửi lại `client_id` đã nhận vẫn trả tin cũ, còn tài khoản khác vẫn gửi được. Tin bị từ chối không được lưu và không phát qua WebSocket. Sau `Retry-After`, gửi lại tin bị từ chối thành công. Người gửi đều đặn 8 tin, mỗi tin cách nhau 550 ms, không bị giới hạn.

**Đồng bộ lại sau mất kết nối.** Người đọc nhận tin 1 qua WebSocket rồi mất kết nối. Trong lúc đó người gửi gửi tin 2–4, sửa tin 1 và xóa tin 3. Khi kết nối lại, người đọc mở socket trước, đọc bootstrap rồi bắt kịp theo `after_sequence`/`through_sequence` với `limit=1`. Kết quả nhận đúng tin 2 và 4 mỗi tin một lần, và cursor vượt qua sequence đã xóa. Lịch sử có nội dung đã sửa. Tin mới sau khi kết nối lại có revision lớn hơn snapshot. Đánh dấu đã đọc đưa `unread_count` về 0.

**Đăng nhập Google.** Google chấp nhận client desktop staging với redirect loopback và PKCE. Worker kiểm tra input, đã cấu hình secret, gọi được token endpoint của Google và trả `401 INVALID_GOOGLE_LOGIN` cho mã không do Google cấp mà không tạo tài khoản. App Windows bấm đăng nhập Google, mở cổng loopback, từ chối callback giả mạo `state` và hủy được. Bước này mở một tab Google trong trình duyệt mặc định.
Để chạy consent đầy đủ, dùng một tài khoản Google test, không dùng tài khoản cá nhân. Đặt `SPACELESS_GOOGLE_QA_EMAIL` và `SPACELESS_GOOGLE_QA_PROFILE`, rồi chạy một lần `node server/cloudflare-api/verify-staging-google.mjs --setup-profile` để tự đăng nhập Google trong cửa sổ Edge. Các lượt sau tự hoàn tất consent, đổi mã ở staging và đăng nhập lần hai để chứng minh dùng lại cùng tài khoản. Runner cũng kiểm tra mã chỉ dùng được một lần, kiểm tra đăng xuất, và xóa tài khoản nếu chính lượt đó tạo ra.

**Khôi phục mật khẩu.** Địa chỉ không tồn tại nhận câu trả lời trung tính và bị chặn `429` từ yêu cầu thứ 4. Email sai định dạng trả `400`. Token sai định dạng, không tồn tại, đã dùng hoặc hết hạn đều trả `INVALID_RESET_TOKEN`. Mật khẩu yếu bị từ chối mà không tiêu token. Đặt lại thành công thu hồi phiên và đóng WebSocket cũ; chỉ mật khẩu mới đăng nhập được. Đổi mật khẩu khi đã đăng nhập kiểm tra mật khẩu hiện tại và thu hồi phiên.
Có `SPACELESS_RECOVERY_QA_INBOX=<tên>@gmail.com` thì tài khoản dùng `<tên>+<marker>@gmail.com`: Worker tự cấp token và Gmail gửi email thật vào hộp thư QA. Runner thay hash của dòng token vừa cấp bằng hash nó biết, giữ hạn 15 phút do Worker đặt. Không có biến này thì runner tự chèn token (`issuance: seeded`) và không gửi email nào, để tránh email bị trả lại (bounce).

**Chia sẻ màn hình VP8.** Hai tài khoản vào phòng thoại LiveKit Cloud bằng `@livekit/rtc-node`. Worker cấp quyền màn hình chỉ cho chủ phiên: identity `voice-<id>-screen`, chỉ publish và không subscribe. App Windows chụp một cửa sổ mẫu đổi màu bằng Windows Graphics Capture. App publish qua `native_screen_start`, đúng IPC mà WebView gọi sau `POST /voice/screen`. Bộ mã hóa phía gửi phải là `libvpx`. LiveKit Cloud phải báo `video/VP8` có simulcast, và người xem phải giải mã được khung hình thể hiện đúng hai màu của cửa sổ. Worker phải phát `SCREEN_SHARE_START` và ghi `screen_video_sid` trong bootstrap. Trạng thái đó phải còn sau 70 giây, tức là qua ít nhất một lượt cron đối soát. Dừng trong app phải gỡ track ở phía người xem, và Worker phải phát `SCREEN_SHARE_STOP`.
Kịch bản không đi qua hộp chọn nguồn trong giao diện. Participant chính của người chia sẻ chạy bằng Node, không phải livekit-client trong WebView.

## Kết quả lượt chạy 12/12/2026

**Lượt 1, 00:26–00:31 (UTC+07:00).** Chạy bằng `verify-staging-scenarios.mjs` với bản exe `windows-release-qa` build ngày 10/12/2026 15:31, sau commit VP8 `79be128`. Worker staging lúc đó là version `d8908298`.

| Kịch bản | Kết quả | Đạt | Ghi chú |
| --- | --- | ---: | --- |
| Giới hạn 5 tin / 2 giây | Đạt | 7/7 | Loạt 7 tin song song xong trong 683 ms |
| Đồng bộ lại sau mất kết nối | Đạt | 7/7 | Bắt kịp qua 2 trang, cursor dừng ở sequence 4 |
| Đăng nhập Google | Đạt | 3/3 | Chưa chạy consent đầy đủ vì chưa có tài khoản Google test |
| Khôi phục mật khẩu | Đạt | 7/7 | Token tự chèn (`seeded`); chưa kiểm tra gửi email thật |
| Chia sẻ màn hình VP8 | **Không đạt** | 6/8 | Media VP8 đạt; Worker không ghi nhận phiên chia sẻ (ST-01) |

**Sau khi sửa ST-01, 00:41–00:58.** Worker staging là version `a720fc7f`: gói đang chạy giữ nguyên, chỉ thay Rust/Wasm build có bản sửa ST-01. Lượt chạy toàn bộ lúc 00:50 cho kết quả bốn kịch bản đầu đạt như lượt 1. VP8 được chạy 5 lần sau deploy: 3 lần đạt 9/9. Một lần các kiểm tra ST-01 đều đạt nhưng bước rời phòng trả `503`. Một lần app không kết nối được phòng LiveKit để chia sẻ (ST-03).

Mọi tài khoản tạm đã được xóa; truy vấn lại DB staging không còn tài khoản nào mang các tiền tố trên.

## Phát hiện

### ST-01. Worker bỏ qua chia sẻ màn hình gốc của app Windows (đã sửa)

App publish VP8 thành công: phía gửi dùng `libvpx`, LiveKit Cloud báo `video/VP8` simulcast, người xem giải mã được khung hình. Tuy vậy, Worker không phát `SCREEN_SHARE_START`/`STOP`, `screen_video_sid` trong bootstrap vẫn là `null`, và outbox không có dòng `SCREEN_SHARE_*` nào. Webhook tìm phiên theo `participant_identity` bằng đúng identity của sự kiện. Participant chia sẻ gốc có identity `voice-<id>-screen`, không khớp phiên `voice-<id>`, nên `track_published` và `track_unpublished` bị bỏ qua. Hệ quả: client khác không nhận sự kiện chia sẻ, và quy tắc một luồng màn hình mỗi phiên (`TrackTransition::Revoke`) không áp dụng cho đường chia sẻ gốc. [Webhook](../server/cloudflare-api/src/voice.rs#L508) · [Nhận diện identity màn hình](../server/cloudflare-api/src/voice.rs#L350)

Bản sửa gắn sự kiện của `voice-<id>-screen` vào phiên `<id>` khi phiên còn được phép chia sẻ. Track màn hình đi qua cùng quy tắc với track của participant chính. Nếu phiên không còn hợp lệ, Worker chỉ gỡ participant chia sẻ. Cron đối soát mỗi phút cũng tính track của participant `-screen`. Thiếu phần này thì cron sẽ coi luồng chia sẻ là đã mất và phát `STOP` khoảng một phút sau khi bắt đầu. Server Axum không có đường chia sẻ gốc nên không cần sửa. [Xử lý sự kiện màn hình](../server/cloudflare-api/src/voice.rs#L615) · [Bộ kiểm tra webhook local](../server/cloudflare-api/verify-voice.mjs)

### ST-02. Lớp simulcast thấp không thấp hơn khi nguồn nhỏ hơn 720p

Với cửa sổ 1178×708 ở chất lượng HD, cả hai lớp `h` và `q` đều mã hóa ở 1176×708. Lớp thấp được đặt 1280×720, lớn hơn nguồn, nên SFU không có lớp nhẹ hơn cho người xem mạng yếu. [Cấu hình lớp](../src-tauri/src/screen_capture/native_screen.rs#L288)

### ST-03. Gọi LiveKit thỉnh thoảng hết thời gian chờ

Log Worker ghi nhận `DELETE /voice/leave` và các webhook LiveKit đến cùng lúc đều trả `503` sau khoảng 10 giây. Mẫu này xuất hiện lúc 00:21 và 00:48 (UTC+07:00), tức cả trước lẫn sau khi deploy bản sửa ST-01. Một lượt khác, app Windows không kết nối được phòng LiveKit để chia sẻ (`Không kết nối được phòng LiveKit để chia sẻ màn hình.`). Chạy lại thì cả hai bước đều đạt. Chưa xác định được lỗi nằm ở LiveKit Cloud, ở khóa dòng `voice_sessions` khi rời phòng và webhook chạy đồng thời, hay ở kết nối Hyperdrive.
