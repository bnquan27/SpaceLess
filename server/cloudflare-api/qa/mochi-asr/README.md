# Đối chiếu nhận diện tiếng Việt của Mochi

Đây là thử nghiệm tách biệt với API dùng chung. Chỉ bản desktop có tính năng Cargo `qa` và đủ hai biến `MOCHI_TRIAL_URL`, `MOCHI_TRIAL_TOKEN` mới gửi thêm âm thanh micro tới Worker thử nghiệm. Bật hai biến này đồng nghĩa với việc chia sẻ âm thanh với Cloudflare. Chỉ dùng khi có sự đồng ý của người nói. Worker phải ở tên miền con của `whgaming200.workers.dev`. Desktop đệm một giây trước khi Gemini báo bắt đầu nói, bỏ đoạn dài hơn 10 giây và bỏ qua lượt mới nếu yêu cầu cũ còn đang chạy. Đóng cuộc gọi hoặc tắt mic sẽ hủy yêu cầu đang chờ. Bản thử nghiệm chỉ ghi số từ và thời gian phản hồi. Không dùng kết quả này để ra lệnh.

## Bộ đo độc lập

Chạy từ thư mục gốc bằng Node 24. Dùng một thư mục riêng cho mỗi lần đo. Giải nén bộ âm thanh đã đóng băng vào thư mục đó, bao gồm `manifest.json` và `1.wav` đến `150.wav`. Mỗi tệp là WAV PCM mono 16 bit 16 kHz, đầu tệp 44 byte. Tệp `vi.txt` trong kho chứa câu tham chiếu theo thứ tự. Các chương trình kiểm tra SHA-256 của PCM và chỉ ghi số liệu. Chạy lại các dịch vụ đám mây có thể phát sinh phí.

- **Cloudflare**. Triển khai riêng `whisper.mjs` với binding Workers AI tên `AI`, biến `EXPIRES_MS` là thời điểm hết hạn Unix tính bằng mili giây, `TOKEN_HASH` là SHA-256 dạng hex của chuỗi token. Tạo token ngẫu nhiên 32 byte dạng hex chữ thường. Không lưu token vào kho. Nếu thiếu token, chương trình đo tự tạo token trong RAM, in giá trị băm và chờ tối đa khoảng 7 phút để cấu hình Worker. Chạy `node server/cloudflare-api/qa/mochi-asr/cloudflare.mjs <thư-mục> <URL-Worker>`. Gỡ Worker thử nghiệm khi đo xong.
- **Gemini**. Dùng cấu hình QA staging hiện có và quyền dọn tài khoản thử. Chạy `node server/cloudflare-api/qa/mochi-asr/gemini.mjs <thư-mục>`. Mỗi phiên tối đa 5 câu, một câu từ mỗi nhóm. Câu sau không chia sẻ phiên nếu câu trước chưa kết thúc. Phát âm thanh theo thời gian thực, nối 700 ms im lặng cho bộ phát hiện tiếng nói. Thời gian chờ kết thúc lượt là 6,5 giây và thêm 250 ms để nhận phần văn bản cuối. Có thể tiếp tục các ID chưa đo nếu kết nối gián đoạn.
- **PhoWhisper**. Đặt bản [CTranslate2 Small](https://huggingface.co/vudang449/PhoWhisper-small-ct2) trong `<thư-mục>/ct2` với `tokenizer.json` đa ngôn ngữ từ [Systran](https://huggingface.co/Systran/faster-whisper-small). Python cần faster-whisper 1.2.1, CTranslate2 4.9.5, NumPy và psutil. Chạy `node server/cloudflare-api/qa/mochi-asr/local.mjs <thư-mục>`.
- **Tổng hợp**. Chạy `node server/cloudflare-api/qa/mochi-asr/summarize.mjs <thư-mục>` để kiểm tra đủ 450 phép đo và xuất `summary.json`, `measurements.csv`. Cột `send_phrase` chỉ đánh dấu một số cụm từ gửi ngắn để rà soát. Bộ đo không gọi công cụ gửi tin nhắn.

Kiểm tra Worker cục bộ bằng `node --test server/cloudflare-api/qa/mochi-asr/check-whisper.mjs`.

## So sánh từng cặp trên Gemini

Từ thư mục gốc, kiểm tra dữ liệu và số giây âm thanh trước khi gọi dịch vụ.

```text
node server/cloudflare-api/qa/mochi-asr/paired-run.mjs data results A --repeat 2
node server/cloudflare-api/qa/mochi-asr/paired-run.mjs data results B --vocabulary data/vocab.json
node --test server/cloudflare-api/qa/mochi-asr/check-paired-score.mjs server/cloudflare-api/qa/mochi-asr/check-paired-run.mjs
```

Mặc định chỉ kiểm tra cục bộ. Thêm `--live` để tạo tài khoản thử trên staging, gửi âm thanh tới Gemini và dọn tài khoản khi kết thúc. Chỉ dùng dữ liệu được phép gửi. Dịch vụ có thể tính phí cả đầu ra. Số giây dự kiến đã cộng 700 ms im lặng mỗi câu, chưa tính chạy lại.

Trong `data`, dùng WAV cùng định dạng với bộ cũ. Mỗi phần tử trong mảng `manifest.json` có dạng sau. `sha256` là mã băm của phần PCM sau 44 byte đầu.

```json
{"id":1,"sha256":"…","ms":1400,"reference":"Gọi An rồi gọi Ân","target":{"start":4,"end":5},"group":"names","speaker":"s01","family":"call","split":"dev"}
```

Đếm từ từ 0, bỏ dấu câu, không tính từ ở vị trí `end`. Có thể thêm `aliases` là mảng cách viết đã duyệt và `brand: true` để đo hoa thường. Cụm chỉ xuất hiện một lần có thể ghi thẳng bằng chuỗi. Dùng `null` cho câu đối chứng không có cụm đích. Điểm cụm chấp nhận cách viết tương đương, lỗi từ và ký tự luôn so với câu chuẩn. Chia người nói và họ câu theo tập trước khi tách thư mục. Khai báo `family` để kiểm tra chéo trong cùng tệp. Từ điển là mảng tối đa 100 chuỗi lấy từ dữ liệu thử độc lập với đáp án.

Mỗi câu và mỗi lần lặp dùng một kết nối mới để chữ đến muộn và lịch sử không ảnh hưởng đến câu sau. Chương trình phát theo thứ tự tệp, đợi tối đa 6,5 giây sau âm thanh khi đo nhận diện hoặc 30 giây khi thử hành vi, rồi đợi thêm 250 ms để phát hiện chữ đến muộn. Mặc định chương trình báo tắt mic sau khi chờ. Với `--legacy`, chương trình báo tắt mic ngay sau 700 ms im lặng rồi mới chờ. Cả hai chế độ chỉ đo một câu mỗi phiên.

Kết quả nằm trong `results/isolated/A/continuous` hoặc `results/isolated/A/legacy`, tách khỏi các phiên nhiều câu trước đây. Chạy lại cùng lệnh để bỏ qua câu đã đo xong và thử lại câu gặp lỗi kết nối, quá hạn hoặc ranh giới lượt mơ hồ. Đổi mã cấu hình khi thay dữ liệu hoặc thiết lập. Không dùng `summarize.mjs` cho các tệp này.

Mặc định dùng chỉ dẫn ngắn để đo nhận diện. Với phép thử hành vi, truyền `--setup export.json` chứa `appVersion` theo Cargo và đối tượng `setup` do kiểm thử Rust xuất với lịch sử bật. Chương trình kiểm tra model, phiên bản và danh sách công cụ, gửi lịch sử giả cố định và trả `ignored` cho mọi yêu cầu công cụ. Không thực thi lệnh. Kết quả chỉ chứa mã, điểm, trạng thái và thời gian, không lưu bản chép.

## Tách tác động của từ điển và ví dụ

Dùng cùng một thư mục dữ liệu cho bốn cấu hình. Bốn lệnh đầu vẫn chỉ kiểm tra cục bộ khi chưa thêm `--live`. Chạy A hai lần để ước lượng dao động. Dùng cùng số lần lặp cho các nhánh còn lại nếu muốn ghép đủ từng lượt.

```text
node server/cloudflare-api/qa/mochi-asr/paired-run.mjs data results A --repeat 2
node server/cloudflare-api/qa/mochi-asr/paired-run.mjs data results B --vocabulary data/vocab.json
node server/cloudflare-api/qa/mochi-asr/paired-run.mjs data results C --examples server/cloudflare-api/qa/mochi-asr/examples.vi.json
node server/cloudflare-api/qa/mochi-asr/paired-run.mjs data results D --vocabulary data/vocab.json --examples server/cloudflare-api/qa/mochi-asr/examples.vi.json
node server/cloudflare-api/qa/mochi-asr/paired-report.mjs data results
node --test server/cloudflare-api/qa/mochi-asr/check-paired-report.mjs
```

Chỉ dùng bộ ví dụ tổng hợp đã duyệt trong `examples.vi.json`. C và D thêm một phần văn bản vào cuối chỉ dẫn trước khi kết nối. Không thêm lượt trò chuyện. Nếu dùng tên tệp từ điển khác, truyền cùng `--vocabulary` cho báo cáo. Với phép thử hành vi hoặc chế độ cũ, dùng thư mục kết quả riêng và truyền cùng `--setup` hoặc `--legacy` cho mọi lệnh đo và báo cáo.

Đọc `results/isolated/report.json` hoặc `report-legacy.json`. `expected` đếm số cặp mã mẫu và lần lặp dự kiến, `complete` đếm số cặp có đủ bốn kết quả. Mặc định số lần lặp lấy theo lần cao nhất đã ghi. Dùng `--repeat` để tính cả lần chưa bắt đầu. `missing` liệt kê từng kết quả thiếu và nguyên nhân. Mỗi so sánh chỉ dùng các lượt hoàn tất ở cả hai nhánh liên quan.

- Đọc `BvsA` và `DvsC` để đo từ điển, `CvsA` và `DvsB` để đo ví dụ. Chỉ chấm chữ đầu vào. `accuracyDelta` là chênh lệch tỉ lệ đúng cụm đích, `null` nghĩa là chưa đo được. `controlRepeat` so các lần A chạy lại với lần đầu. Nếu cải thiện không vượt dao động, chưa có căn cứ giữ ví dụ. Khi tương đương, ưu tiên gửi ít dữ liệu hơn.
- `gained` và `lost` theo cụm đích. `fixed` và `harmed` theo cả câu. Kiểm tra thêm `newBlanks`, WER, CER và P95 của lượt có chữ. Xem riêng `byGroup`, `bySpeaker`, `bySplit` và `bySeen` để tìm nhóm giảm điểm. Khai báo `seen` là giá trị boolean trong từng mẫu nếu biết tên đã xuất hiện trong tập phát triển hay chưa. Thiếu thông tin được xếp vào `unknown`.

## Chấm bản hiển thị

Thêm `--display-exe <đường-dẫn-tệp-Rust-QA>` vào cả lệnh đo và lệnh báo cáo, dùng thư mục kết quả mới. Chỉ chọn chương trình QA tin cậy. Mỗi lượt hoàn tất truyền nguyên văn bản chép UTF-8 qua stdin đúng một lần, đóng stdin và đọc bản hiển thị UTF-8 từ stdout. Chương trình Rust không được thêm dòng mới hay ghi nhật ký. Nếu chương trình báo lỗi, ghi stderr, trả UTF-8 không hợp lệ, trả rỗng cho câu có chữ hoặc chạy quá 5 giây, phép đo dừng. Mã băm SHA-256 của tệp thực thi phải khớp khi chạy tiếp.

Trong báo cáo, `display` so bản gốc với bản hiển thị trên cùng lượt của từng cấu hình. P95 vẫn là thời gian nhận chữ gốc. Không gửi âm thanh lần hai và không lưu hai bản chép. Không thể chấm lại từ báo cáo cũ.

Biên dịch bộ sửa thử nghiệm từ gốc dự án bằng Rust 2024. Chương trình này dùng cùng hàm sửa cụm từ với desktop và chỉ bật quy tắc mẫu trong `QA_RULES`.

```text
rustc --edition=2024 --cfg 'feature="qa"' server/cloudflare-api/qa/mochi-asr/display.rs -o display.exe
node server/cloudflare-api/qa/mochi-asr/paired-run.mjs data results-display A --display-exe ./display.exe
```

## Kiểm tra trên desktop

Để thử đồng thời từ điển và ví dụ với micro thật, đóng phiên desktop cũ rồi chạy `desktop/Mochi-QA.cmd` sau khi build bản debug có tính năng `qa`. Tệp này bật `MOCHI_QA_CONTEXT=1` và staging cho tiến trình mới. Mỗi cuộc gọi gửi sáu ví dụ từ `examples.vi.json` cùng danh sách gợi ý nhận diện tới Gemini. Nếu đã đặt `MOCHI_VOCABULARY_USER_ID`, giới hạn tài khoản đó vẫn có hiệu lực.

- Gọi từ Tổng quan, Khám phá hoặc tin nhắn riêng để thử lớp toàn cục. Lớp này lấy tên và biệt danh bạn bè, tên các kênh đã tham gia, GitHub và LiveKit.
- Gọi trong kênh để thêm tên phòng và thành viên mà tài khoản nhìn thấy trong kênh đó. Hai lớp lấy xen kẽ, bỏ trùng và giới hạn tổng cộng 32 mục. Người bị chặn và chính người dùng bị loại khỏi danh sách người.
- Khi mở kênh giữa cuộc gọi toàn cục, danh sách vẫn giữ nguyên. Gọi lại trong kênh để lấy thêm ngữ cảnh. Rời kênh khi đang gọi theo kênh sẽ kết thúc phiên thử. Kiểm tra `Mochi QA vocabulary scope` và `Mochi QA vocabulary count` trong log. Không ghi nội dung danh sách.

Dùng bản có tính năng Cargo `qa`, tài khoản thử nghiệm và thư mục `SPACELESS_QA_DATA` riêng. Tạo kênh với tên phòng thử nghiệm rồi mở kênh đó trước khi gọi Mochi. Bản desktop thực thi được lệnh nên chỉ dùng âm thanh đã kiểm tra và tài khoản tách biệt. Bộ đo Node phản hồi `ignored` cho lệnh.

| Biến môi trường | Tác dụng trong phiên QA |
| --- | --- |
| `MOCHI_VOCABULARY_USER_ID` | Chỉ bật từ điển cho tài khoản thử có mã trùng khớp. Dùng riêng biến này để thử từ điển mà không thêm ví dụ. |
| `MOCHI_QA_PCM` | Đường dẫn đến PCM mono 48 kHz, s16le, không tiêu đề. Phát vào đường âm thanh khi phiên sẵn sàng. Phép thử bỏ qua micro vật lý và khâu xử lý tín hiệu của thiết bị. |
| `MOCHI_QA_CORRECTIONS` | Dùng `1` cho quy tắc mẫu hoặc `cụm gốc\|cụm thay thế` cho một cặp thử. Chỉ quan sát trên dòng đã kết thúc. |
| `MOCHI_QA_SETUP` | Đường dẫn tệp xuất của kiểm thử Rust `export_mochi_qa_setup` khi chạy với `--ignored`. Dùng tệp đó cho `--setup`. |

Tách phép thử chủ động thay chữ để kiểm tra giao diện khỏi phép đo độ chính xác. Giữ nguyên danh sách từ giữa các lượt và ghi rõ từ nào có sẵn trong danh sách. Để đánh giá khả năng nhận tên lạ, cần thêm nhóm tên chưa thấy và câu không nhắc đến từ gợi ý.
