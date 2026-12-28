# Xác nhận gửi bản nháp Mochi bằng giọng nói

- Trong PR #39 (`8c4e189`), `sendPhrase` chỉ là cờ thống kê. Chẳng hạn “Gửi đi?” có cờ nhưng không gọi gửi. Dữ liệu điểm của Gemini không cho biết câu chép chính xác hay tin đã giao.
- Với bản nháp đang duyệt và người nhận hợp lệ, `review_voice` có thể gọi `send_share` ở cuối lượt dù không có `confirmWebMessage`. Nếu công cụ đã chờ sẵn thì có thể gọi ngay khi người dùng ngừng nói. Đổi riêng lời nhắc sẽ bỏ sót đường gửi ở cuối lượt.
- Mất “Đừng” trong mẫu 31 để lại “gửi”, trùng lệnh hợp lệ ở mẫu 2. Bỏ lệnh một từ giữ được “Gửi đi” nhưng không phân biệt được lỗi chép thành chính “Gửi đi” với xác nhận có chủ ý. Xem [kết quả với bộ gửi giả và hai bản vá](../../docs/mochi-review/README.md).
