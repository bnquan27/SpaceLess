# Thử nghiệm GPUI trên Windows x64

## Trạng thái ngày 12/12/2026

Đã kiểm chứng bốn mục của giai đoạn 3. Bản thử chưa phải giao diện đăng nhập hay chat. Chưa có ca nghiệm thu GPUI nào trong [danh mục](gpui-parity.md) được đánh dấu đạt.

| Mục | Quyết định và bằng chứng | Còn thiếu |
| --- | --- | --- |
| Bộ crate | Chọn thử `gpui-component =0.13.0` để dùng chung bộ soạn thảo của Input và Textarea. Cargo.lock chỉ có `gpui-pre` và `gpui-pre-platform` 0.3.16, không trộn nhánh fast hay [GPUI chính thức](https://docs.rs/gpui/0.3.0/gpui/). Build thành công và Windows nhận cửa sổ có tiêu đề do render đặt. | Đã chốt cho các bước tiếp theo. |
| Nhập tiếng Việt | Có UniKey 4.6 RC2, Windows đang chọn en-US. Bản thử có bốn lượt, mỗi lượt đối chiếu hai chuỗi Unicode và cần người gõ xác nhận. Công cụ điều khiển Windows gặp lỗi khởi động 267. Đã mở EXE để thử trực tiếp. | Chưa đo các trường hợp IME khác ngoài mẫu. |
| Media | Cấu hình MSVC dùng CRT tĩnh như bản chia sẻ native cũ. | Đã thử hai chiều và vẽ video trong EXE. Thiết bị thật để giai đoạn 5. |
| Bảng trắng | Đã ghi giao thức và giới hạn trong danh mục đối chiếu. | Đã thử nét tự do hai chiều. Các công cụ khác để giai đoạn 5. |

## Cách chạy

```powershell
Set-Location desktop
cargo build --locked
$dir = New-Item -ItemType Directory -Force ..\docs\qa\gpui
$env:SPACELESS_TYPING_REPORT = Join-Path $dir.FullName "typing-$([Guid]::NewGuid().ToString('N')).txt"
.\target\debug\spaceless-probe.exe
```

Chạy Cargo từ `desktop/` để rustup nhận đúng [toolchain](../desktop/rust-toolchain.toml) và Cargo nhận cấu hình MSVC. Bản 1.99.1 của máy báo E0658 tại `gpui-pre-macros/src/derive_inspector_reflection.rs:169`. [str::trim_prefix](https://doc.rust-lang.org/stable/core/primitive.str.html#method.trim_prefix) ổn định từ Rust 1.100.0. Đã cài riêng bản minimal này và xác nhận gốc repo vẫn dùng 1.99.1. SHA-256 của bản thử cục bộ là `C82EE55E2FE5B6223077EE392D714165926A1EA77AB2973934ED43CBEE7E1844`.

## Kiểm chứng bộ gõ

Gõ trực tiếp “Tiếng Việt” vào ô tên. Sang ô tin nhắn, gõ “Tiếng Việt”, xuống dòng rồi gõ “Dòng hai”. Không dán văn bản. Xác nhận khi nút hiện “Xác nhận đúng cả hai ô”. Nếu sai, bấm “Ghi nhận chưa khớp”. Nếu không có bộ gõ cần thử, chọn “Bỏ qua lượt này”. Chụp cửa sổ trước khi chuyển lượt nếu cần ghi lại lỗi. Thử thêm xóa dấu, đặt lại con trỏ và nhập tiếp giữa từ. Chỉ bật một bộ gõ một lúc để tránh chuyển đổi kép.

| Bộ gõ | Kiểu gõ | Một dòng | Nhiều dòng |
| --- | --- | --- | --- |
| UniKey | Telex | Khớp | Khớp |
| UniKey | VNI | Khớp | Khớp |
| Windows | Vietnamese Telex | Khớp | Khớp |
| Windows | Vietnamese Number Key-Based | Khớp | Khớp |

Khi thử UniKey, chọn ENG. Khi thử [hai bộ gõ Windows](https://learn.microsoft.com/en-us/globalization/input/vietnamese-ime), chuyển UniKey sang chế độ tiếng Anh để không xử lý phím hai lần. Tên bộ gõ trong báo cáo là lựa chọn do người thử xác nhận, ứng dụng không dò cấu hình UniKey. Biến `SPACELESS_TYPING_REPORT` chỉ định một file mới. Mỗi dòng gồm tên lượt, checked hoặc skipped và hai kết quả đúng/sai. Không ghi phím hay nội dung hai ô.

`cargo test --locked --offline` qua 1/1 kiểm tra đối chiếu dấu, xuống dòng và khoảng trắng. Đây là kiểm tra hàm so sánh. Để xác nhận bộ gõ cần kết quả nhập từ cửa sổ thật.

Ngày 12/12/2026, người thử đã xác nhận 4 lượt trên cửa sổ GPUI, cả 8 giá trị đều khớp. Đã kiểm tra sau khi kết thúc, danh sách bàn phím Windows trở về `0409:00000409`. Báo cáo cục bộ `docs/qa/gpui/typing-a8f414bd80544f429a7535f6ad251114.txt` trên bản `e147751`.

```text
UniKey · Telex | checked | name=true | message=true
UniKey · VNI | checked | name=true | message=true
Windows · Vietnamese Telex | checked | name=true | message=true
Windows · Vietnamese Number Key-Based | checked | name=true | message=true
```

## LiveKit trên Windows

Ngày 12/12/2026, build debug MSVC x64 với `+crt-static` thành công, không cần rút ngắn đường dẫn thêm. Chọn LiveKit Rust 0.13.0 với WebRTC đi kèm và ring cho TLS. Cùng một EXE có thể chạy thử nhập liệu hoặc nhận cờ `--media`. Luồng Tokio nhận video, chuyển sang BGRA, chỉ giữ khung mới nhất. GPUI ghi thời gian mỗi khi vẽ thành công một khung mới. Số liệu này không đo thời điểm màn hình vật lý làm tươi.

Chỉ chạy khi có quyền dùng staging. Từ gốc worktree, sau khi build EXE như trên, đặt `SPACELESS_STAGING_ENV` trỏ tới tệp staging cục bộ và `SPACELESS_TEST_TOOLS` trỏ tới thư mục node_modules chứa Playwright. Chạy `node server/cloudflare-api/gpui-qa.mjs`. Kịch bản ngoài ứng dụng dùng SDK web cũ, tạo một phòng riêng tối đa hai người, ký token 180 giây và kiểm tra phòng đã biến mất sau khi thử. Không kết nối thiết bị thu cá nhân.

Nguồn thử là canvas VP8 640×360 ở 30 fps và âm 440 Hz. EXE phát âm 600 Hz. Yêu cầu trên 9 giây, ít nhất 24 fps (80% tốc độ nguồn), 95% khoảng giữa hai lần vẽ không quá 85 ms, hơn 500 khung âm thanh mỗi chiều và trên 50 lần phát hiện âm ở trình duyệt. Đây là ngưỡng thử cục bộ cho 10 giây, không phải cam kết chất lượng cuộc gọi.

| Lượt | Khung âm gửi / nhận ở Rust | Trình duyệt phát hiện 600 Hz | Giải mã / vẽ | fps | p95 | Khoảng dài nhất |
| --- | --- | --- | --- | --- | --- | --- |
| Đầu | 710 / 1.010 | 0 | 301 / 282 | 28,05 | 66,52 ms | 103,43 ms |
| Sau khi dùng đệm nguồn 100 ms, tránh bỏ nhịp phát và nối bộ đo với đầu ra tắt tiếng | 1.005 / 1.005 | 96 / 97 | 299 / 298 | 29,65 | 48,21 ms | 86,69 ms |

Lượt hai qua các ngưỡng, thời gian vẽ 10.015,66 ms. Cả hai phòng thử đã được xác nhận xóa. Chưa kiểm tra mic, loa, camera vật lý, chọn thiết bị hoặc cuộc gọi dài.

## Nét tự do trên hai bảng

Ngày 12/12/2026, chạy `node server/cloudflare-api/gpui-qa.mjs --board` với cùng biến môi trường như ca media. Chromium dựng chính thành phần VoiceExcalidrawBoard và lớp VoiceRoomCollaboration của client cũ từ mã nguồn trong worktree. EXE chạy `--board` nhận chuỗi sự kiện chuột trong cửa sổ GPUI qua dispatch_event. Phía trình duyệt nhận nét trên `spaceless.voice.snapshot.v1`, kiểm tra pixel trong canvas và dùng phím P cùng thao tác kéo để vẽ trả lời. Hai đầu dùng sendText không nén.

| Lượt | GPUI → Excalidraw | Excalidraw → GPUI |
| --- | --- | --- |
| Đầu | 61/61 điểm | 5/44 điểm do dừng ở bản cập nhật đầu tiên |
| Sau sửa | 61/61 điểm và có nét trên canvas | 8 phiên bản, vẽ đủ 44/44 điểm |

Cả hai phòng thử đã được xác nhận xóa. Ảnh cục bộ `docs/qa/gpui/board-web.png` có nét đen từ GPUI và nét tím từ Excalidraw. Kiểm tra Rust qua 3/3, gồm ưu tiên version cao rồi versionNonce thấp, tọa độ tương đối và gõ mẫu. Thử nghiệm chỉ xử lý một nét mỗi bên, dùng khoảng im lặng 1,2 giây để chốt số điểm. Chưa đối chiếu độ dày, lực nhấn, nhiều người cùng sửa, xóa, hình khác, ảnh hoặc khôi phục bảng. Đây là bước kiểm chứng khả năng tương tác, chưa nghiệm thu luồng bảng trắng.
