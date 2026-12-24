# Living Chat V11 · Báo cáo thử nghiệm

Nhánh bnquan27/living-chat. Commit cb25526 khóa mã, model, bộ chấm và mã băm của ba tệp hội thoại trước khi mở. V10.7 giữ nguyên. Xem [quy ước](PROTOCOL.md), [kết quả từng ca](results.json), [điểm theo loại tác vụ](summary.json) và [phản hồi AI](answers.json).

## Thiết kế và điểm tích hợp

- Worker tách biệt, LIVING_MODEL mặc định disabled. Giá trị v11 bật đường thử nghiệm Llama theo model.mjs. GPUI biên dịch với SPACELESS_LIVING_V11=1 mới trỏ đến host staging riêng. Không đổi địa chỉ mặc định. Chưa deploy.
- session.mjs chạy hai handler với cùng thẻ, vai, thời điểm và hội thoại. API xác thực, kho và lịch sử được giả lập. V10.7 dùng BGE-M3 và predictor cũ. V11 gửi một yêu cầu structured output qua Workers AI mỗi hội thoại. Chỉ gửi dữ liệu tổng hợp, không gửi nhãn. Đầu vào tách mã ly tạm thời, người nói, thẻ, ngữ cảnh, tin cuối. Phản hồi tách thao tác, giá trị, đích và tin làm bằng chứng.
- policy.mjs tạo thay đổi trên bản sao, dùng chung cơ chế ghi với thao tác thủ công và dùng lại manual cho thêm món, tham gia, rút. Kiểm tra quyền, phiên bản, nguồn và hạn câu hỏi. Tách ly bằng changeParts. Hủy, xóa, sửa tiền và đổi giờ hoặc địa điểm chung phải xác nhận. Tạo mới là bản nháp. Phép chia theo đồng nguyên, chưa chuyển tiền hay lập sổ nợ cá nhân.
- Khi có ràng buộc giờ đã xác nhận, giữ lịch cũ nếu xung đột và gửi câu hỏi cho thành viên bị ảnh hưởng. Phản hồi không thay quyền chốt của người tổ chức. Mỗi phòng vẫn dùng một thẻ nháp đang hoạt động. Có hoàn tác một bước. Chưa có nhật ký đầy đủ hoặc điều hướng tới từng tin nguồn từ giao diện. Câu trả lời chữ trong hộp riêng dùng bộ chọn tên và thứ tự của GPUI, chưa hiểu tự do mọi diễn đạt.

## Kết quả

| Chỉ số | V10.7 | V11 |
|---|---:|---:|
| Đúng toàn bộ tiêu chí | 36/108 | 60/108 |
| Hẹn ăn | 13/36 | 19/36 |
| Gom món | 14/36 | 26/36 |
| Chia tiền | 9/36 | 15/36 |
| Bỏ sót | 27 | 33 |
| Hỏi thừa | 8 | 7 |
| Ghi trực tiếp sai tiêu chí | 21 | 7 |

V11 thắng 33 ca, thua 9 và hòa 66. Không nhóm nào đạt 90%. Không thay V10.7. Toàn bộ 108 lịch sử và câu cuối khác nhau ở mức chuỗi. API trả mã @cf/meta/llama-3.3-70b-json cho cả 108. Không có lỗi HTTP trong lần phát lại.

- V11 đúng 12/18 tạo thẻ, 9/12 hủy và 17/18 im lặng. V10.7 tương ứng 11, 0 và 18. Khác biệt chính sách xác nhận góp phần vào chênh lệch.
- Hẹn ăn đúng 3/6 địa điểm, 0/6 giờ, 5/6 rút tên. Ca 13 và 17 chọn đúng thao tác và giờ, nhưng đưa tên trường time vào danh sách mã ly, dẫn tới bị loại. Các ca khác còn sai thao tác hoặc thiếu bằng chứng.
- Hóa đơn đúng 0/18 sửa tổng, số người và khoản đã chốt. Ở ca 60 giá trị 470k và thao tác đều đúng nhưng danh sách đích chứa amount. Ca 43 đọc được 545k nhưng chọn place. Không có bằng chứng rằng hệ thống đã xử lý được sửa hóa đơn chỉ vì không ghi sai tiền.
- Đơn nước đúng 6/6 đổi cỡ rõ ràng, 4/6 hỏi đúng ly, 4/6 bỏ một ly, 0/6 thêm món. Ca 89 cần hỏi nhưng ghi ngay ly đầu. Ca 97–102 chọn đúng tên và số lượng, nhưng tự thêm M hoặc S khi người dùng không nói cỡ. Đây là các lỗi quan sát sau khóa, không chỉnh theo bộ này.
- Kiểm thử trước khóa đạt 9/9. Worker đóng gói thử thành công. Desktop cargo check --tests và kiểm thử riêng private_answer_matches_only_one_offered_line đạt. Chưa kiểm tra GUI bằng mắt.

## Kiểm chứng ngoại tuyến

Từ thư mục giải nén, kiểm tra kho nông history.git bằng git --git-dir=history.git log -2 --oneline và git --git-dir=history.git diff --name-status HEAD~1 HEAD. Git xác nhận quan hệ giữa hai commit, không chứng thực thời gian từ bên thứ ba. Dùng Node 24 trong SpaceLessApp/server/living/v11.

```sh
node --test verify.mjs conflict.test.mjs
node evaluate.mjs --verify
```

Không cần tài khoản hay mạng để phát lại. Trước khi chạy độc lập đã dùng node evaluate.mjs --inputs để chuẩn bị đầu vào sau khi khóa. Các tệp vectors.json và vectors.gz lưu thứ tự câu và vector BGE-M3 float16. Chỉ dùng dữ liệu tổng hợp. Bộ chấm kiểm tra mọi lựa chọn được yêu cầu qua resolve, sử dụng cùng phản hồi lưu sẵn. Mã lựa chọn u1…u4 là giao thức của V11, V10.7 có thể trả mã dòng khác. Không diễn giải là thử riêng khả năng hiểu của hai mô hình.

## Giới hạn

Ba tác giả AI, mỗi tác giả tự gán nhãn một miền, chưa có gán nhãn chéo hoặc người thật. Bộ thử tập trung vào thao tác trên thẻ. Tạo mới chỉ chấm loại và chủ sở hữu. Sửa giờ chỉ đối chiếu giờ phút. Chỉ số ghi sai đếm ghi trực tiếp không đạt chính sách hoặc giá trị mong đợi, không bao quát sai sót sau mọi lần xác nhận. Không dùng tỷ lệ này làm cam kết về độ an toàn. Không đo độ trễ thực từ máy người dùng hoặc chi phí vận hành. Chưa thử nhiều máy hoặc phòng thật. Chưa kiểm tra trực quan GPUI với Worker mới.