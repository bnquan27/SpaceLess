# Quy ước đánh giá trước khi mở dữ liệu

Ba tác giả AI độc lập, mỗi tác giả nhận một mô tả trạng thái thẻ, vai và loại yêu cầu. Mỗi người tự viết 36 hội thoại tổng hợp dài 10–14 lượt và nhãn. Không đọc mã, ví dụ cũ hoặc dữ liệu của nhau. Băm SHA-256 từng tệp theo kết quả tác giả gửi, đối chiếu trong evaluate.mjs. Không sửa nhãn, không loại ca và không thêm từ khóa sau khi mở.

So sánh hai hệ thống Clef 2 V10.8.1 và V10.9 trên cùng hội thoại. Mỗi cấu hình được gọi một lần mỗi ca. Chỉ gửi trạng thái và câu hỏi, giữ nhãn trên máy. Dùng capture.mjs với Workers AI qua connector Cloudflare. Lưu đáp án để kiểm tra lại ngoại tuyến. Không điều chỉnh ngưỡng sau khi xem kết quả. Tệp kết quả chỉ được tạo mới, lệnh --verify chỉ đối chiếu. Mỗi lần kiểm tra lại không gọi API.

Chỉ số chính là số ca đúng hành động và giá trị trên 108 ca. Hỏi chỉ đạt khi có ít nhất hai lựa chọn, chưa chấm từng nhãn nút. Thời gian chỉ kiểm tra giờ phút. Báo riêng ghi sai, im lặng khi cần hành động và hỏi thừa. Các lượt có thể dùng chung lịch sử, mỗi nhóm chỉ có một tác giả. Không kiểm định độc lập từng câu. Bộ này nhắm vào chỉnh sửa thẻ, không đại diện toàn bộ lưu lượng. Giữ V10.7 đang chạy.
