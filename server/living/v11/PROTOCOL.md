# Living Chat V11 · Thử nghiệm trước khi mở dữ liệu

Mã gốc 81c14bf. V10.7 giữ nguyên predictor, WASM và service. V11 chạy Worker riêng, mặc định tắt. Dùng một mô hình Llama 3.3 70B trên Workers AI theo model.mjs, không dùng Clef, không dùng V10.7 lọc trước. Không đưa tin thật vào thử nghiệm.

Ba tác giả AI độc lập viết mỗi người 36 hội thoại thuộc một nghiệp vụ, không được đọc mã hoặc dữ liệu cũ. Họ tự gán nhãn. SHA-256 từng tệp lưu ở evaluate.mjs. Khóa mã, bộ chấm, chế độ gọi và quy tắc bằng commit trước khi mở. Gọi một lần mỗi ca với V11, lưu trả lời, tạo embedding BGE-M3 một lần mỗi chuỗi cho đối chứng. Dùng dữ liệu lưu để thử từng nhánh trả lời, không gọi lại model. Không thay mã hay trọng số sau khi mở bộ này.

Đúng khi chọn đúng hành vi và giá trị sau thao tác. Tạo chỉ xét đúng loại thẻ và chủ thẻ. Hẹn đổi giờ hoặc địa điểm chung, thay đổi hóa đơn, xóa hoặc hủy cần xác nhận. Chấm theo cùng mục tiêu sản phẩm cho cả hai hệ thống, kể cả khi chính sách cũ khác. Câu hỏi chọn ly cần đúng mã từng ly và đúng kết quả sau từng lựa chọn. Tách lỗi ghi trực tiếp, bỏ sót và hỏi thừa. Đo theo ba nghiệp vụ, giữ mục tiêu 90% mỗi nhóm và không ghi sai quyền hoặc tiền. Không suy rộng sang người thật hoặc so riêng chất lượng hai model. Không triển khai lên staging hoặc thay mặc định trong vòng này.
