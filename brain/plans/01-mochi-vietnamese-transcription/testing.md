# Kiểm chứng và điều kiện phát hành

Quay lại [[plans/01-mochi-vietnamese-transcription/overview]]

## Kiểm tra từ thư mục gốc

Dùng Node 24.22 trở lên và Rust MSVC. Chạy lệnh phù hợp với tệp thay đổi. Các tệp `paired-*` và `check-paired-*` là sản phẩm dự kiến của giai đoạn 1 và 2.

| Nhóm | Lệnh và điều kiện |
| --- | --- |
| Node | Chạy `node --check` trên từng tệp JavaScript mới. Kiểm tra kiểu đầu vào bằng kiểm thử cấu trúc dữ liệu. Chạy từng tệp kiểm tra đã có theo mẫu bên dưới. |
| Rust | Trước **mỗi** lệnh Cargo kiểm tra `du -sh desktop/target` hoặc thư mục đích thực tế. Nếu trên 10 GB, dọn sản phẩm biên dịch cũ trước. |
| Định dạng và lint | `cargo fmt --manifest-path desktop/Cargo.toml -- --check` và `cargo clippy --manifest-path desktop/Cargo.toml --locked --features qa --bin spaceless --tests`. Đối chiếu cảnh báo cũ, không sửa ngoài phạm vi. |
| Kiểu và kiểm thử | `cargo check --manifest-path desktop/Cargo.toml --locked --bin spaceless`, sau đó `cargo test --manifest-path desktop/Cargo.toml --locked --features qa --bin spaceless -- mochi assistant::`. |
| Bố cục | `node --test desktop/check-workspace-layout.mjs` và `git diff --check`. Kiểm tra cả tệp mới. |
| Bản chạy | `cargo build --manifest-path desktop/Cargo.toml --locked --features qa --bin spaceless`. Dùng hướng dẫn trong [[codebase/desktop-windows-build]] nếu thiếu môi trường MSVC. |

Ví dụ sau khi đã thêm đủ tệp kiểm tra.

```text
node --test server/cloudflare-api/qa/mochi-asr/check-whisper.mjs server/cloudflare-api/qa/mochi-asr/check-paired-score.mjs server/cloudflare-api/qa/mochi-asr/check-paired-run.mjs server/cloudflare-api/qa/mochi-asr/check-paired-report.mjs
```

## Bằng chứng về luồng công cụ

1. Với cùng lịch sử và cấu hình mặc định, so JSON `setup` với bản trước thay đổi. Với biến thể QA, chỉ cho phép trường từ điển và đoạn ví dụ đúng theo nhánh. Không thay `tools`, token, VAD, giọng hay cách chuyển lượt.
2. Phát lại cùng chuỗi sự kiện khi tắt và bật sửa hiển thị. Đặt `Event::Tool` cả trước và sau chữ. So ID, tên, đối số, thứ tự, hủy, phản hồi, lịch sử, trạng thái bản nháp, đích và số lần gửi. Yêu cầu giống hệt với cùng đầu vào.
3. Giữ `forwards_tool_ids_and_cancellations_in_order`, `voice_change_resumes_the_current_conversation`, `transcript_keeps_speaker_boundaries_and_handles_incremental_and_cumulative_input` và `vietnamese_review_commands_keep_negations_and_ambiguous_words_safe`. Thử xác nhận mới, phủ định, đổi ảnh, xác nhận muộn và nhánh tự gửi trên dữ liệu giả.
4. Với âm thanh thật, so cả kết quả đầu vào duyệt gửi và hành động thực tế. Nếu tên bị thay, mất phủ định hoặc có hành động ngoài dự kiến, dừng cấu hình đó. Mã xử lý giống nhau không đảm bảo Gemini sinh cùng kết quả.

## Desktop thật

- Chạy trên Windows với tài khoản tách biệt, dữ liệu giả tạo qua ứng dụng hoặc API và kết nối Gemini dùng được. Để trống `MOCHI_TRIAL_URL` và `MOCHI_TRIAL_TOKEN`. Dùng micro, thao tác thật và một tài khoản nhận thử. Không gửi tới người dùng thật.
- Mở ở kích thước mặc định và tỉ lệ màn hình thường dùng trước. Không dùng cờ ép kích thước hoặc tỉ lệ. Xem ảnh gốc ở kích thước đầy đủ, ghi kích thước từng ảnh. Dùng giao diện với dữ liệu giả để kiểm tra vị trí, bấm, hủy và xác nhận. Không lưu âm thanh, nội dung chat, chữ nhận diện hay thông tin đăng nhập của phiên Live trong bằng chứng.
- Kiểm tra bổ sung bằng `node desktop/.agents/skills/verify/drive.mjs doctor`, `node desktop/.agents/skills/verify/local.mjs mochi` và `python desktop/.agents/skills/verify/proof.py <thư-mục-kết-quả>`. Chạy doctor trước mỗi lượt kiểm tra. Bộ local ép kích thước và từ chối token. Nó chỉ kiểm tra giao diện và lỗi kết nối.
- Dọn tài khoản và dữ liệu thử sau khi kết thúc. Nếu thiếu micro, quyền staging hoặc Gemini, ghi rõ ca chưa chạy. Không kết luận về chất lượng giọng thật từ bộ local.

## Đo chất lượng và quay lui

Xem [[plans/01-mochi-vietnamese-transcription/metrics]] để chọn cấu hình. Không triển khai đồng thời cả bốn giai đoạn. Lưu phiên bản cấu hình và số liệu đối chứng trước mỗi lần thử.
