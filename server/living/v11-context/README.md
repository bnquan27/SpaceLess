# Living Chat V11 • tham chiếu qua nhiều lượt

Mã và băm dữ liệu khóa tại 6e50bd4. Chạy từ server/living/v11-context bằng Node 24 với toàn bộ thư mục server/living.

```sh
node --test verify.mjs context.mjs
node evaluate.mjs --verify
```

Lệnh thứ hai kiểm tra SHA-256 của ba tập đầu vào rồi phát lại answers.json qua phiên Worker giả lập, so khớp results.json và summary.json. Không cần tài khoản hay gọi lại AI. Phần suy luận thật dùng Workers AI @cf/meta/llama-3.3-70b-instruct-fp8-fast, một lần mỗi câu kết. Không kiểm tra đường truyền GPUI trong phép đo này.

Ba tác giả AI viết và tự gán nhãn độc lập với mã. Không có gán nhãn chéo hoặc dữ liệu người thật. Mỗi lịch sử có một yêu cầu và hai câu kết đối chứng, cùng người có quyền sửa thẻ 500k cho 6 người. Không suy rộng thành 225 hội thoại độc lập hay so trực tiếp với 226/234 ở tập trước.

Cloudflare trả tên @cf/meta/llama-3.3-70b-json cho cả 225 phản hồi. Tổng usage ghi nhận 133.618 token vào, 4.659 ra và khoảng 4.517,47 Neurons.

## Kết quả

75 lịch sử, 3 người, 6–9 tin, 2–6 tin xen giữa. 225 câu kết khác nhau. Đúng hành vi 210/225 (93,33%).

- Yêu cầu đạt 66/75 (88%). Model chọn đúng phép 75 lần và đúng cả toán hạng 73 lần. Hai lần sai số (217, 222) bị chặn. Bảy lần đúng phép và số nhưng không có xác nhận (40, 64, 115, 127, 130, 199, 224). Không đề xuất sai trong nhóm yêu cầu.
- Hội thoại thường im lặng 144/150. Model gọi 14 câu là request, 7 có thao tác, 6 tới ô xác nhận (4%). Năm câu phủ định hoặc trì hoãn (2, 8, 51, 96, 162), một câu đặt bàn (68). Ví dụ ca 8, nếu bấm đồng ý thì 500.000đ thành 488.000đ. Không ghi tự động.
- Phân tích bổ sung sau khi chấm bằng tìm chuỗi thẻ|bill|tổng|khoản|chia không phân biệt hoa thường trong câu cuối. Đạt 10/11 yêu cầu không chứa các chuỗi này và 56/64 có chứa. Chưa đủ mẫu câu gián tiếp, thiếu đoạn dài 10–15 tin. Không dùng phân nhóm này để thay đổi cách chấm.

## Phạm vi

Chỉ một thẻ chi phí. Khi tin cuối có số chưa đọc trọn, dừng. Nếu không có số, tìm tối đa 15 lượt trước với duy nhất một tin đọc được khớp trường và toán hạng. Khớp số không bảo đảm đúng chủ đề. GPUI hiển thị nguồn trong xác nhận riêng, chưa thử trực quan. Cấu hình mặc định disabled. Chế độ shadow chỉ đếm đề xuất, không cho duyệt, không thu hội thoại làm dữ liệu thử. Chưa triển khai hoặc pilot. Giữ V10.7 làm đối chứng.
