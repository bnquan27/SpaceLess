> Báo cáo lịch sử. Phần tích hợp này đã được gỡ.

# Gemini 4 Live trên staging · 25/12/2026 (Asia/Ho_Chi_Minh)

## Lần triển khai trước bản vá v3

WebSocket từ Durable Object từng gặp 1007-location. Bản này giữ quyền, trạng thái, giới hạn, kiểm tra đề xuất và phiếu trong Worker chính. Chỉ chuyển dữ liệu đầu vào của model qua service binding GEMINI_LIVE đến Worker riêng mở WebSocket. Placement gcp:asia-southeast1 là gợi ý vùng Singapore, không xác nhận vị trí thực tế của từng kết nối.

| Worker | Version (100%) |
| --- | --- |
| spaceless-staging-living-live-sg | d75e3bd6-148a-4dac-97ea-95680ab644ec |
| spaceless-staging-living-v11-feedback | 9efc8d3a-bb29-439e-8eda-b6f1e0741594 |


## GPUI với hai tài khoản QA và gemini-4-live thật

- Chủ phòng bật phản hồi và tạo thẻ 500.000 đ, 6 người. Thành viên báo phí giao hàng 30k. Yêu cầu của chủ phòng không nhắc lại con số. Chỉ chủ phòng thấy gợi ý 530.000 đ và hai tin nguồn.
- Gửi lại yêu cầu, sửa tay rồi chọn Đúng. Hai máy khách cùng thấy 530.000 đ.
- Thành viên báo tiền nước 40k. AI chọn 40k dù còn 30k trong lịch sử. Sau sửa tay thành 570.000 đ, GPUI tự đóng bảng nhập để hiện đủ nút phản hồi ở cửa sổ nhỏ. Bấm Đúng, cả hai vẫn thấy 570.000 đ và 6 người.
- Hai lần gửi “Khoan trừ 40k tiền nước, để mình hỏi lại đã” đều có gợi ý sai 530.000 đ. Bấm Sai ở lần sau. Thẻ giữ 570.000 đ. Luật phủ định chỉ ghi thống kê.
- Báo cáo chủ phòng HTTP 200, thành viên HTTP 403. Có 3 đề xuất cộng, 2 trừ, 2 phiếu đúng, 1 sai, 2 sửa tay, withoutSuggestion bằng 0. Cả 5 lượt đều có đề xuất, không gặp lại 1007. Có lặp câu và hai lần đóng cửa sổ trước khi bỏ phiếu. Không suy ra độ chính xác hay độ ổn định dài hạn.
