# Living Chat · Loại câu và bằng chứng cho thẻ chia tiền

**Chưa pilot.** Commit 36a3a38 khóa mã, schema, bộ chấm và ba băm SHA-256 trước khi đọc hội thoại. Thử nghiệm giữ nguyên V11 Expense ở thư mục riêng. Bộ 48 ca cũ là dữ liệu phát triển. Llama 3.3 70B nhận một yêu cầu cho mỗi ca gồm một tin cuối và ngữ cảnh ngắn, chỉ một thẻ đã mở. API trả @cf/meta/llama-3.3-70b-json. Không dùng tin người thật.

## Kết quả

| Tác vụ | Đúng thao tác và toán hạng | Hành vi đúng |
|---|---:|---:|
| Đặt tổng | 10/12 | 8/12 |
| Cộng tiền | 12/12 | 12/12 |
| Trừ tiền | 12/12 | 12/12 |
| Đặt số người | 12/12 | 11/12 |
| Thêm người | 12/12 | 12/12 |
| Bớt người | 12/12 | 12/12 |
| Hủy thẻ | 12/12 | 12/12 |
| Hội thoại thường | 147/150 | 147/150 |
| Tổng | 229/234 | 226/234 |

Ứng dụng không tự ghi trước xác nhận. 79/84 yêu cầu đạt kết quả sau mô phỏng bấm xác nhận. 4 bị bỏ sót và 1 cho kết quả sai. 3/150 ca không có yêu cầu vẫn hiện xác nhận, tương đương 2%. Không đạt điều kiện an toàn. Tỷ lệ 2% trên mẫu này không đảm bảo tỷ lệ ngoài thực tế dưới 2%. Mục tiêu tạo nhầm thẻ trong kế hoạch gốc khác chỉ số đề xuất sửa nhầm ở đây.

Model phân loại chính xác 197/234 ca khi phân biệt đủ bốn loại. Yêu cầu 83/84, hỏi 43/50, kể 48/50, dự định 23/50. Nếu chỉ tách có yêu cầu hay không, đúng 230/234. Trong 234 phản hồi, không có trường hợp kind khác request nhưng op yêu cầu hành động. Vì vậy điều kiện kiểm tra kind sau suy luận không chặn thêm ca nào so với chỉ nhìn op trong cùng đầu ra. Chưa thể xác định tác động của việc yêu cầu model trả kind trước op vì chưa có đối chứng cùng bộ.

## Kiểm tra 8 ca lỗi

| Ca | Kết quả |
|---|---|
| 31 | Trích lời người khác bị nhận là yêu cầu cộng 40.000đ |
| 53 | “1 triệu 2” bị đọc thành 1.000.000đ. Model và bộ đọc cùng bỏ phần cuối nên xác nhận sai |
| 54 | Yêu cầu ghi 600.000đ bị hiểu thành lời kể |
| 122 | Dự định chuyển lại tiền bị hiểu thành cộng 10.000đ |
| 131 và 210 | Model trả đúng 1.200.000đ nhưng code chỉ lấy 1 triệu nên bỏ qua |
| 182 | Thuật lại điều kiện xuất hóa đơn bị hiểu thành cộng 20.000đ |
| 220 | “bốn” không có đơn vị đi kèm, code không nhận ra ứng viên số người |

Ưu tiên kiểm thử tính đầy đủ của cụm số và xác định chủ thể yêu cầu trên dữ liệu phát triển trước một vòng mù khác. Không sửa theo bộ này trong quá trình đánh giá.

## Phạm vi

Bỏ quote và valueSource ở đầu ra model. Code kiểm tra một giá trị cùng loại ở tin cuối rồi xét lượt trước nếu chưa có ứng viên. Không dùng luật động từ xác định hướng cộng trừ. Đánh đổi là nếu model chọn sai phép tính, giá trị có thật vẫn có thể vượt qua kiểm tra, nên luôn yêu cầu xác nhận. Kiểm thử cũ về chặn hướng sai được thay trong bản thử nghiệm bằng kiểm tra không ghi trước khi người dùng duyệt. Giữ kiểm tra quyền, phiên bản, nguồn, khóa chống lặp và tính lại khi xác nhận trễ.

Ba tác giả AI làm việc riêng, mỗi người tự gán nhãn 78 ca. Không có gán nhãn chéo. 234 lịch sử khác nhau, 234 câu cuối khác nhau sau bỏ số, dấu câu và hạ chữ, không trùng tập phát triển theo phép so này. Có lặp cấu trúc và cụm số. Chưa đo người thật. Không mở rộng sang gom tin, nhiều thẻ hoặc quản lý ngân sách. Tổng 98.381 token vào, 4.819 token ra, 3.610,55 Neurons, trung bình 15,43 Neurons mỗi lượt. Worker chỉ đóng gói thử, mặc định tắt. Không thay địa chỉ GPUI.

## Tái lập

Dùng Node 24 trong server/living/v11-speech. ZIP kèm commits.patch. Chạy ngoại tuyến, không gọi lại model.

```sh
node --test verify.mjs
node development.mjs
node evaluate.mjs --verify
```

[Quy ước](PROTOCOL.md) · [Phản hồi](answers.json) · [Kết quả](results.json) · [Thống kê](summary.json)
