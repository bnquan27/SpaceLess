# Duyệt bản nháp Mochi khi mất từ phủ định

PR #39, commit `8c4e189f68df623a7ed25fdcf5b7ac1fa380f6ca`. Nhánh nhận việc chưa có luồng duyệt. Hai bản vá ở đây áp dụng cho mã PR trong thư mục thử riêng.

## Phạm vi

Mẫu 31 trong `server/cloudflare-api/qa/mochi-asr/vi.txt` là “Đừng gửi”. Mẫu 1 là “Gửi đi”. Lần đo Gemini trước đây đánh dấu mẫu 31 bằng `sendPhrase`. `gemini.mjs` ghi điểm và siêu dữ liệu, không lưu nguyên văn. Thử nghiệm này bỏ “Đừng” để mô phỏng một lỗi có thể xảy ra. Không chạy lại mô hình, không dùng micro và không ước tính xác suất lỗi.

`sample-31.patch` tạo bản nháp có nội dung cho bạn bè hợp lệ với chế độ tự gửi tắt. Bài kiểm thử đợi `review_required`, phát sự kiện qua `Workspace::mochi_event` rồi đếm bản nháp tới bộ gửi giả trong `send_share` sau khi kiểm tra hạn và quyền. Bộ gửi ghi nhận đích và nội dung, trả thành công giả cho `dispatch` và bỏ qua `Share::deliver`. Không tải tệp lên hay giao tin qua mạng.

## Kết quả

Bảng ghi số lần gọi bộ gửi giả cho mỗi bản nháp ở lượt đầu, kể cả khi nhận thêm lệnh xác nhận muộn hoặc trùng ID. Cột `sendPhrase` lấy từ `score.mjs`.

| Bản chép người dùng | `sendPhrase` | PR #39 | Sau `explicit-send.patch` |
| --- | --- | --- | --- |
| Đừng gửi | Không | 0, hủy | 0, hủy |
| gửi (mất “Đừng”) | Có | 1 | 0, giữ nháp |
| Gởi! | Có | 1 | 0, giữ nháp |
| Gửi đi? | Có | 0, giữ nháp | 0, giữ nháp |
| Trống, chỉ Mochi nói “Gửi đi” | Không | 0, giữ nháp | 0, giữ nháp |
| Gửi đi | Có | 1 | 1 |

Mỗi cấu hình chạy 10 cách chép lời, có và không có `confirmWebMessage` trong lúc người dùng nói. Hai câu đầy đủ được thử nguyên câu, chia đoạn và lặp lại từ đầu, luôn có lời Mochi xen giữa. Không trường hợp nào gọi gửi khi người dùng đang nói. Khi có xác nhận khớp chờ sẵn, Mochi gọi gửi tại `Speech(false)`. Khi thiếu lệnh công cụ, `TurnEnd` vẫn đủ để gửi nếu `confirms()` chấp nhận câu. Vì vậy chỉ đổi lời nhắc cho mô hình sẽ bỏ sót đường gửi này.

## Đề xuất

Loại `gui` đứng riêng khỏi `confirms()` sau bước chuẩn hóa và sửa lời nhắc để Mochi chờ câu rõ hơn. Khi chỉ còn “gửi”, bản nháp vẫn mở. Trong thử nghiệm, nói “Gửi đi” ở lượt mới gửi đúng một lần tới đúng người nhận với nội dung cũ. Người chủ ý nói một từ “Gửi” (mẫu 2) cũng sẽ phải nói thêm “đi” hoặc chọn “Gửi ngay”.

Nếu bộ nhận diện biến cả câu phủ định thành “Gửi đi”, văn bản trùng với xác nhận hợp lệ. Muốn chặn cả trường hợp này cần tín hiệu độc lập, chẳng hạn yêu cầu bấm nút duyệt. Cách đó sẽ mất khả năng gửi chỉ bằng giọng nói. Kết quả trên chỉ áp dụng cho bản nháp đang chờ duyệt, còn nhánh tự gửi nằm ngoài phép thử.

## Chạy lại trên Windows

Cần có commit PR trong Git, Node và môi trường build desktop (Rust, MSVC, Windows SDK, WebRTC). Từ gốc kho, dùng một thư mục mới cho mỗi lần thử. Kiểm tra dung lượng `desktop/target` trong bản trích xuất trước mỗi lần chạy Cargo theo `AGENTS.md`.

```powershell
New-Item -ItemType Directory .tools/mochi-31
git archive -o .tools/mochi-31/source.tar 8c4e189f68df623a7ed25fdcf5b7ac1fa380f6ca desktop server/cloudflare-api/qa/mochi-asr
tar -xf .tools/mochi-31/source.tar -C .tools/mochi-31
git apply --directory=.tools/mochi-31 docs/mochi-review/sample-31.patch
Push-Location .tools/mochi-31
node --input-type=module -e "import {score} from './server/cloudflare-api/qa/mochi-asr/score.mjs'; for (const t of ['Đừng gửi','gửi','Gởi!','Gửi đi?','Gửi đi','']) console.log(t,score(31,t))"
Set-Location desktop
cargo test --locked --features qa --bin spaceless sample_31
Pop-Location
git apply --directory=.tools/mochi-31 docs/mochi-review/explicit-send.patch
Push-Location .tools/mochi-31/desktop
cargo test --locked --features qa --bin spaceless -- workspace::mochi:: assistant::
Pop-Location
```

Lần chạy đối chứng ban đầu yêu cầu 0 lần gửi và thất bại với kết quả (0, 1) khi thiếu lệnh công cụ. Bản vá kiểm thử ghi lại hành vi gốc để chạy đối chứng (17/17 bài Mochi đạt khi chạy cả nhóm). Bản vá thứ hai đổi kỳ vọng cho hai câu một từ, kiểm tra lượt xác nhận tiếp theo và đã qua 32/32 bài Mochi và trợ lý.
