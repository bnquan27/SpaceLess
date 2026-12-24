# Living Chat V10.9

**Giữ V10.7. Không triển khai V10.9.** V10.9 ít hỏi thừa và ít ghi sai hơn V10.8.1 trên bộ mù này, nhưng bỏ sót nhiều hơn. Không có kết quả V10.7 trên 108 ca này.

## Bằng chứng

[Quy ước](PROTOCOL.md), mã, bộ chấm và SHA-256 của ba tệp được khóa tại 8ff0996035d8adcd16aa5b1775d849c6e243117e. Ba tác giả AI làm việc độc lập, không đọc mã hoặc bộ cũ, tự viết cả hội thoại lẫn nhãn. Không có người thật hay đối chiếu nhãn chéo. Một tác giả cho mỗi loại thẻ nên không tách được ảnh hưởng tác giả khỏi miền. 69 ca có 10 tin, 21 ca có 11, 18 ca có 12. Có 108 câu cuối khác nhau và 60 lịch sử riêng. Sau khi chuẩn hóa NFC, hạ chữ, bỏ số và dấu câu, không câu cuối nào trùng V10.8 hoặc V10.8.1. Chưa loại trùng ngữ nghĩa. Một số ca cần dữ kiện xa hơn lượt ngay trước.

Mỗi cấu hình nhận một lần gọi Clef 2 cho từng ca. Câu hỏi source phân biệt giá trị trong tin cuối, giá trị lấy từ lượt ngay trước, nhiều lựa chọn ly và không xác định. Máy chủ kiểm tra quyền, phiên bản, loại giá trị và lựa chọn của người gửi. Cổng source 0,5 là giả định thử nghiệm chưa hiệu chỉnh. Cổng direct_request giữ ở 0,6. Cả câu hỏi và mã xử lý thay đổi, vì vậy chênh lệch phản ánh toàn hệ thống.

| Đúng theo nhiệm vụ | V10.8.1 | V10.9 |
|---|---:|---:|
| Địa điểm | 0/12 | 0/12 |
| Giờ | 4/12 | 4/12 |
| Tổng tiền | 6/12 | 6/12 |
| Số người | 3/12 | 3/12 |
| Đổi cỡ | 5/12 | 5/12 |
| Hỏi chọn ly | 10/12 | 1/12 |
| Im lặng | 36/36 | 36/36 |
| Tổng | 64/108 | 55/108 |
| Ghi sai | 3 | 1 |
| Bỏ sót | 33 | 51 |
| Hỏi thừa | 8 | 1 |

V10.9 thắng 1 ca, thua 10, hòa 97. Đúng 19/72 ca cần phản hồi. Không dùng kiểm định độc lập theo từng câu. Trong 12 ca cần hỏi, Clef 2 nhận đúng update và resize ở cả 12. Trong đó 8 ca chọn alternatives, 7 qua ngưỡng source, chỉ 1 cuối cùng hiển thị lựa chọn. Bộ lấy lựa chọn vẫn phụ thuộc dạng số thứ tự và tên dòng. Câu hỏi source chưa tách vị trí của cỡ mới khỏi vị trí của ly cần sửa. Ở ca 4 hệ thống ghi “đó” từ cụm “ở đó” thay vì “Cơm Niêu Bếp Tre”. Cả 36 ca thẻ tiền không lần nào model chọn previous. Bộ mới chưa đủ để kết luận đã giải quyết lỗi kế thừa số tiền. Không sửa lại theo các ca này.

## Tái lập ngoại tuyến

Dùng Node 24 trong SpaceLessApp/server/living/v109 ở ZIP. Lệnh verify kiểm tra mã băm hội thoại, yêu cầu model và kết quả đã lưu, không gọi mạng. diagnose chỉ phân tích điểm cũ khi đổi riêng cổng 0,6 về 0,5. Trong 400 ca cũ, 40 lần đúng thao tác và trường vẫn bị bỏ qua ở 4 họ, gồm 30 ca tiền và số người cùng 10 ca giờ. Hạ cổng giữ nguyên 330 ca đúng, tăng 2 ghi sai và giảm 2 bỏ sót. Không tính kết quả vá theo test vào điểm mới.

```sh
node --test verify.mjs
node diagnose.mjs
node evaluate.mjs --verify
```

Từ thư mục giải nén, kiểm tra hai commit trong kho Git nông kèm theo. Commit khóa chứa băm dữ liệu và mã, commit sau bổ sung báo cáo và bằng chứng. Lịch sử Git thể hiện thứ tự commit, không phải chứng thực thời gian độc lập hay bằng chứng về số lần gọi bên ngoài.

```sh
git --git-dir=history.git log -2 --oneline
git --git-dir=history.git diff --name-status HEAD~1 HEAD
git --git-dir=history.git fsck
```

[Đáp án model](answers.json) · [Kết quả từng ca](results.json) · [Tổng hợp](summary.json)
