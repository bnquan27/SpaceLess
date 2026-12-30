# 4b. Sửa một lần hoặc ghi nhớ

Quay lại [[plans/01-mochi-vietnamese-transcription/overview]]

## Mục tiêu

Người dùng sửa được cụm từ trong dòng đã nói xong. Mặc định chỉ sửa trên dòng hiện tại, trong phiên hiện tại.

## Dữ liệu

`EditTarget` giữ `LineKey`, phiên bản gốc và đoạn chữ cần sửa. `EditChoice` gồm nội dung thay, phạm vi và lựa chọn ghi nhớ. Bản sửa một lần chỉ nằm trong bộ nhớ giao diện.

## Thay đổi

- `desktop/src/workspace/mochi_ui.rs`. Từ dòng của người dùng, mở "Sửa bản chép". Cho nhập cụm gốc và cụm đúng. Có "Áp dụng", "Hủy" và ô "Ghi nhớ trên máy này" mặc định bỏ chọn. Hiển thị phạm vi trước khi lưu. Nêu rõ sửa chữ không sửa tin đã gửi.
- `desktop/src/workspace/mochi.rs`. Kiểm tra lại tài khoản, phiên, dòng, phiên bản gốc trước khi áp dụng. Từ chối cụm không có hoặc xuất hiện nhiều lần nếu chưa xác định vị trí. Không dùng thao tác trả lời, xác nhận gửi hoặc phím tắt của bản nháp.
- `desktop/src/workspace/mochi/correction.rs`. Đặt bản sửa một lần lên trên đề xuất tự động. Cho hoàn tác về chữ gốc. Chỉ ghi cặp khi người dùng đánh dấu và phạm vi hợp lệ. Không ghi nhớ toàn bộ câu, xưng hô mơ hồ hoặc câu lệnh duyệt gửi.

Đặt giao diện trong lớp phủ hiện có. Khi bận duyệt hoặc chọn người nhận, không hiện thao tác sửa cạnh các nút xác nhận. Nếu chữ thay đổi trong lúc sửa, đóng bản sửa cũ và cho người dùng chọn lại.

## Kiểm chứng

- Tĩnh. Chạy nhóm Rust và bố cục trong [[plans/01-mochi-vietnamese-transcription/testing]]. Không có `Command` phát ra từ thao tác chỉnh chữ.
- Tự động. Thử đoạn lặp, dòng đang mở, dòng bị loại và phiên đã đổi. So nội dung lịch sử sau lưu và hủy.
- Chạy thử. Dùng chuột và bàn phím để áp dụng, hoàn tác, hủy bằng nút và Escape. Xác minh sửa một lần mất sau khi mở lại. Kiểm tra nhập dấu tiếng Việt, vùng bấm, chữ dài và ảnh ở kích thước mặc định.
