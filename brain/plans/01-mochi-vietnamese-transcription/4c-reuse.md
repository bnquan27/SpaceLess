# 4c. Áp dụng lại và xóa cách viết đã nhớ

Quay lại [[plans/01-mochi-vietnamese-transcription/overview]]

## Mục tiêu

Mochi chỉ áp dụng lại cách viết đã xác nhận cho dòng mới trong đúng phạm vi. Người dùng có thể xem và xóa từng cặp.

## Dữ liệu

Dùng `CorrectionBook`, `LineKey` và ngữ cảnh tại lúc dòng xuất hiện. Lưu mã phạm vi cục bộ trong phiên. Không suy ra phạm vi của dòng cũ từ kênh đang mở. Thiếu dữ liệu thì giữ chữ gốc.

## Thay đổi

- `desktop/src/workspace/mochi/correction.rs`. Ưu tiên sửa một lần, sau đó quy tắc cá nhân cùng phạm vi, cuối cùng quy tắc chung. Nếu tên gốc hợp lệ, đích đã đổi tên, mất quyền hoặc có nhiều ứng viên, bỏ qua tự sửa. Không áp lại vào lịch sử cũ.
- `desktop/src/workspace/mochi.rs`. Chỉ ghi khi người dùng chọn ghi nhớ. Không tự học từ phản hồi của Gemini, thao tác gọi công cụ hoặc kết quả gửi. Khi xóa, bỏ bản lưu và mọi đề xuất dựa riêng trên mục đó. Ngăn thao tác muộn từ cửa sổ cũ ghi lại sau khi quên.
- `desktop/src/workspace/mochi_ui.rs`. Trong `mochi_settings`, cho xem cặp từ và phạm vi, xóa từng mục. Cập nhật lời xác nhận xóa bộ nhớ Mochi để nói rõ các cách viết đã nhớ cũng sẽ bị xóa. Khi hủy, giữ nguyên tất cả.

Không chuyển cặp cá nhân sang `customVocabulary` hoặc `systemInstruction`. Mở rộng phạm vi dữ liệu ra ngoài máy cần một quyết định riêng.

## Kiểm chứng

- Tĩnh. Chạy nhóm Rust và bố cục trong [[plans/01-mochi-vietnamese-transcription/testing]]. So payload phiên mới trước và sau ghi nhớ trên cùng lịch sử.
- Tự động. Kiểm tra trùng tên ở hai kênh, đổi tên hoặc mất quyền, tài khoản khác và sự kiện lưu muộn sau xóa.
- Chạy thử. Ghi nhớ một mục, khởi động lại, nói lại trong đúng kênh rồi đổi kênh. Xóa từng mục và kiểm tra lại. Với xóa toàn bộ, thử hủy trước khi xác nhận. Kiểm tra sau lần mở tiếp theo.
