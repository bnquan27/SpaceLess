# Living Chat V10.8.1

**Giữ V10.7.** Worker thử nghiệm riêng, mặc định tắt. Chỉ phát lại trên dữ liệu tổng hợp. Không thay mô hình, câu hỏi hay luật trong lúc đánh giá.

## Sửa báo cáo V10.8

audit.mjs đối chiếu từng lần ghi với tên đầy đủ từ danh sách độc lập, chuẩn hóa Unicode, chữ hoa và khoảng trắng, chấp nhận tiền tố quán hoặc nhà hàng. Tệp [audit.json](audit.json) lưu các giá trị đã ghi và so sánh theo họ. Hệ thống gốc V10.7 đúng cả trường được kiểm tra 298/400, ghi sai 32. Clef 2 đúng 324/400, ghi sai 15. Flash đúng 190/400, ghi sai 3. Chênh lệch 330 so với 305 chỉ xét nhóm và hành động. Kiểm định theo họ cho p ≈ 0,294. Bỏ nhóm đã chốt còn +3,85 điểm phần trăm. Đây là phân tích độ nhạy.

[Chẩn đoán](diagnosis.json) dùng lại đầu ra đã biết của V10.8, chỉ để kiểm tra hồi quy. Cả hai model đạt 10/10 địa điểm sau sửa. Bộ trích giữ nguyên phần tên sau giới từ, loại từ đệm ở cuối và từ chối một số trường hợp nhiều lựa chọn. Tên riêng kết thúc bằng từ giống từ đệm vẫn có nguy cơ bị cắt. Với họ 31, Flash đạt 4/10 và Clef 2 đạt 2/10, không có lần ghi sai trong họ này. Có 3 lượt trước do chính người trả lời gửi nhưng dùng “đơn bạn”. Chỉ dùng tham chiếu ngay trước trên thẻ còn hiệu lực, đối chiếu vai người nói, thứ tự trong phần của người gửi và dòng được dự đoán. Khi tín hiệu mâu thuẫn hệ thống có thể bỏ sót. Trong chat nhóm, từ “bạn” vẫn có thể nhắm đến người khác.

## Hiệu chỉnh

Chỉ dùng 80 ca validation cũ và đầu ra tương ứng. Giữ ngưỡng thấp và cao theo thao tác của V10.8. Tách direct_request khỏi phép lấy min, quét từ 0,05 tới 0,95 bước 0,05 cho từng model. Tối đa số lần đúng nhóm và hành động qua act, hòa thì ưu tiên ít ghi nhầm theo hành động, sau đó lấy ngưỡng cao hơn. Không dùng điểm trên test để chọn. Xem [đường quét](validation.json). Ở 0,50 và ngưỡng mới, Flash lần lượt đúng 42 và 62 (0,10), Clef 2 đúng 68 và 69 (0,60). Các số này chỉ so sánh trong chính sách mới. Validation không chấm nội dung trường, chưa đủ để đặt ngưỡng vận hành.

## Đối chứng mới

400 hội thoại tổng hợp, 40 họ × 10 biến thể, 4–5 tin mỗi ca. Có 150 ca người gửi là thành viên không sở hữu thẻ và 40 ca có thêm thẻ đã đăng. Một số cặp giữ câu cuối giống nhau để đổi chủ thể hoặc quyền. Các họ 0–3, 5, 12–13, 16–17, 24–25, 29, 36–37 dùng tham chiếu hoặc dữ kiện ở lượt trước. Không coi mọi lượt là cần thiết. Kiểm thử loại trùng câu cuối với validation sau chuẩn hóa tên, món, số, dấu câu và “ạ” theo từ điển. Không bảo đảm khác nghĩa tuyệt đối. Nhãn theo kịch bản, chưa có gán nhãn độc lập hoặc người thật.

V10.7 dùng BGE-M3 và bộ dự đoán cũ. Mỗi bản Clef dùng cùng một bộ câu trả lời Workers AI cho hai chính sách, cùng vai và trạng thái. Đầu ra lưu theo thứ tự cases.mjs, mỗi hàng gồm ms, token đầu vào, thao tác và xác suất, direct_request, trường và xác suất, thẻ và xác suất, đích và xác suất. Không diễn giải ms là độ trễ từ Việt Nam. Các cột ghi sai, bỏ sót và hỏi thừa không cộng thành tổng số lỗi. Đúng chi tiết kiểm tra thêm giá trị khi sửa, số lượng và thứ tự ly, bảo toàn dòng người khác. Nháp mới và câu hỏi chỉ kiểm tra nhóm và hành động. Tệp [chi tiết](results.jsonl) và [tổng hợp](summary.json) ghi riêng kết quả theo họ. Đảo dấu chính xác theo họ và bootstrap 50.000 lần theo họ cho điểm chi tiết. Các khoảng chỉ phản ánh biến động giữa các họ tổng hợp, không ước lượng hiệu quả trên người thật.

| Hệ thống | Nhóm và hành động | Đúng chi tiết | Ghi sai | Bỏ sót | Hỏi thừa | Đúng chi tiết khi không sở hữu thẻ |
|---|---:|---:|---:|---:|---:|---:|
| V10.7 | 249 | 231 | 28 | 42 | 99 | 110/150 |
| Flash V10.8 | 149 | 149 | 0 | 218 | 33 | 89/150 |
| Flash V10.8.1 | 257 | 257 | 0 | 107 | 36 | 107/150 |
| Clef 2 V10.8 | 255 | 237 | 20 | 66 | 77 | 97/150 |
| Clef 2 V10.8.1 | 330 | 330 | 0 | 68 | 2 | 132/150 |

Clef 2 V10.8.1 hơn V10.7 24,75 điểm phần trăm về điểm chi tiết, p = 0,00259, khoảng 95% [+10,25, +39,5]. So với chính sách cũ trên cùng dự đoán Clef 2, tăng 23,25 điểm, p = 0,00415. Đây là các p hai phía chưa điều chỉnh nhiều phép so sánh. Hiệu quả gắn với bộ xử lý và bộ câu đã chọn để tập trung vào lỗi đã biết. Một số họ còn chia sẻ câu cuối nên khoảng tin cậy theo họ vẫn có thể lạc quan. Không tách riêng đóng góp của ngưỡng với sửa trích xuất. Không ghi nhận ghi sai theo tiêu chí được chấm, chưa thể suy ra an toàn khi triển khai.

Clef 2 mới đúng 37/40 địa điểm, 37/40 ca đổi cỡ theo lượt trước (họ 0, 1, 2, 36). Bỏ sót cả 20 ca cần hỏi riêng (5, 9), 30 ca lấy tổng hoặc số người từ lượt trước (24, 25, 29) và 10 ca giờ ở họ 17. Cần ưu tiên ba nhóm này trước lần đánh giá mới. Chưa đạt mục tiêu 90% từng nhóm.

## Tái lập từ ZIP

Dùng Node 24 trong server/living/v108.1. Không cần tài khoản Cloudflare hoặc lịch sử Git. Tệp compare.mjs của V10.8 dựng thư mục tạm và dùng consent-617603c.rs để kiểm tra khóa cũ. Chạy compare trước để kiểm tra cả chuỗi phụ thuộc V10.7. Lệnh evaluate trong V10.8.1 kiểm tra frozen.json trước khi phát lại.

```sh
cd ../v108
node --test verify.mjs
node compare.mjs
cd ../v108.1
node --test verify.mjs
node calibrate.mjs --check
node audit.mjs
node diagnosis.mjs
node evaluate.mjs
node evidence.mjs
```
