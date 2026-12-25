# Living Chat · Thử nghiệm chia tiền

Giữ tắt. Commit 646426a khóa mã và mã băm dữ liệu trước khi mở bộ độc lập. Bản sau bổ sung dữ liệu và báo cáo. Không thay V11. Chưa thử trên tài khoản thật hoặc GPUI. Worker riêng chỉ đóng gói thử, LIVING_MODEL mặc định disabled, giá trị v11 cho phép suy luận. Đường xử lý chuyên biệt chỉ dành cho thẻ chia tiền hiện có chưa khóa, người trả hoặc chủ thẻ nếu chưa gán người trả. Các luồng khác giữ cách xử lý của V11.

## Cơ chế

- Schema giới hạn ở đặt, cộng, trừ cho tổng tiền và số người, hủy thẻ và im lặng. Toán hạng dương, tiền nguyên VND. Mã tin yêu cầu và tin chứa giá trị tách biệt. Nếu thiếu mã tin chứa giá trị, chỉ kiểm tra tin cuối. Từ chối khi không đối chiếu được bằng chứng. Tin yêu cầu phải do người đang xác thực gửi.
- Mỗi đề xuất thuộc một cặp thẻ và tin nguồn trong phòng. Xác nhận kiểm tra lại người trả, quyền phòng, đồng thuận, hạn, nội dung nguồn và phiên bản. Khi phiên bản đổi, tính lại, sinh mã xác nhận mới và không ghi ngay. Nếu kết quả không còn hợp lệ thì từ chối. Dấu đã xử lý lưu cùng trạng thái thẻ trong một lần lưu phòng, giữ qua hoàn tác. Hai lượt xác nhận đồng thời chỉ một lượt được áp dụng. Chưa có cơ chế thu gọn lịch sử khóa dài hạn.
- Chưa gom tin, chọn nhiều thẻ hay quản lý hạn mức theo Neurons. Vẫn dùng trần số lần gọi cũ. Chưa hoàn thiện bộ đọc mọi dạng số tiếng Việt hoặc giờ. Không truyền dữ liệu người dùng thật.

## Kết quả 48 hội thoại

Tác giả AI độc lập tự viết và gán nhãn. Llama 3.3 70B trên Workers AI, một lượt cho mỗi ca. Đo đúng tác vụ và toán hạng riêng với kết quả sau mô phỏng xác nhận. Ca im lặng yêu cầu model cũng dự đoán none. Nếu tính riêng hành vi hiển thị và bỏ qua nhãn model thì hai ca 44, 47 bị code chặn đúng, tổng là 30/48.

| Tác vụ | Đúng tác vụ và toán hạng | Đạt toàn bộ |
|---|---:|---:|
| Đặt tổng | 6/6 | 5/6 |
| Cộng tiền | 6/6 | 5/6 |
| Trừ tiền | 6/6 | 2/6 |
| Đặt số người | 6/6 | 5/6 |
| Thêm người | 6/6 | 1/6 |
| Bớt người | 6/6 | 2/6 |
| Hủy | 6/6 | 6/6 |
| Im lặng | 2/6 | 2/6 |
| Tổng | 44/48 | 28/48 |

Không ghi trước xác nhận. Có 16 lần bỏ sót. Ca 45 kể chuyện chuyển tiền cũ, ca 48 hỏi lại về khoản phí. Hệ thống đưa ra đề xuất sai và khi bộ thử bấm xác nhận đã đổi tổng 500.000đ thành 580.000đ và 520.000đ. Không đủ an toàn để pilot.

Ví dụ lỗi nguồn gồm ca 5 trích 400.500 không có trong tin, ca 17 và 26 trỏ nhầm tin và ca 25 trả nguyên câu cho bộ đọc số. Ca 15 là lỗi quy tắc kiểm tra cụm từ. Từ “về” trong “đồ mang về” bị hiểu là đặt giá trị tuyệt đối. 36/36 không đo độ chính xác toàn bộ JSON. Không chỉnh quy tắc theo các ca này.

API báo 18.670 token vào, 1.434 token ra và 791,58 Neurons cho 48 lượt, trung bình 16,49 Neurons/lượt. Chỉ phản ánh các hội thoại ngắn của phép thử.

## Tái lập

Node 24 từ server/living/v11-expense. Không cần gọi model. Trước phép thử đã dùng node evaluate.mjs --inputs rồi capture trong model.mjs, chỉ gửi state không gồm nhãn. Tệp commits.patch trong ZIP chứa hai commit.

```sh
node --test verify.mjs
node evaluate.mjs --verify
```

[Quy ước](PROTOCOL.md) · [Hội thoại](blindExpenseSlice.json) · [Đầu ra gốc](answers.json) · [Đối chiếu](results.json) · [Tổng hợp](summary.json)
