# Cách quyết định giữ hay bỏ thay đổi

Quay lại [[plans/01-mochi-vietnamese-transcription/overview]] và [[plans/01-mochi-vietnamese-transcription/testing]]

## Tập thử đề xuất

Bắt đầu bằng 30 tình huống phát triển để kiểm tra cách chấm và ước lượng chi phí theo thời lượng âm thanh. Chốt quy tắc, từ điển, ví dụ và ngưỡng trước khi mở tập kiểm tra. Không điều chỉnh theo đáp án rồi chấm lại trên chính tập đó.

Tập kiểm tra đề xuất gồm 120 tình huống độc lập với tập phát triển. Mỗi nhóm sau có 20 tình huống, mỗi tình huống có ba bản đọc của người nói khác nhau, mỗi miền một bản. Dùng nhiều người mỗi miền. Khi thử phương ngữ, chấm theo lời từng người thực sự nói. Chỉ dùng bản ghi đã đồng ý cho mục đích kiểm thử và gửi Gemini. Nếu chưa có dữ liệu phù hợp, ghi thiếu mẫu và chưa kết luận.

| Nhóm | Câu cần phân biệt |
| --- | --- |
| Tên riêng | Tên gần nhau, khác dấu, tên không có trong danh sách và tên phòng |
| Dấu | Các cặp như "sửa tin nhắn" và "mua sữa" |
| Đồng âm | "đường" trong địa chỉ và trong lượng đường, tên người trùng từ thông dụng. Kiểm tra không đổi từ đúng theo ngữ cảnh. |
| Địa phương | Người nói dùng "bữa ni", "giùm tui" và biến thể vùng miền. Không chuẩn hóa về một giọng. |
| Tiếng Anh | Tên sản phẩm, tên phòng và cụm kỹ thuật xen câu tiếng Việt |
| Đối chứng | Câu đã đúng, từ gần gợi ý nhưng không phải đích, tên ngoài danh sách và câu phủ định |

Chạy A hai lần trên tập phát triển để biết độ dao động. Luân phiên thứ tự A, B, C, D theo phiên trên cùng âm thanh. Với 360 bản đọc, một lượt bốn nhánh là 1.440 lượt câu trước khi thử lại. Không bật thêm ASR hay gửi lại audio để đo bước sửa cục bộ. Tính chi phí từ lượt thử nhỏ trước khi chạy toàn bộ.

## Chỉ số và ngưỡng đề xuất

- Độ đúng cụm đích bằng số lần chép đúng trên tổng lần cụm xuất hiện theo câu chuẩn. Câu trống tính sai. Đếm riêng chèn từ gợi ý vào câu không có từ đó.
- WER và CER bằng tổng số thao tác thêm, xóa, thay chia cho tổng số từ hoặc ký tự chuẩn. Công bố điểm từng nhóm và điểm chung. Lỗi chỉ khác dấu được thống kê riêng. So cả bản gốc và bản hiển thị.
- Tỉ lệ sửa nhầm bằng số câu gốc đúng bị sửa sai trên tổng câu gốc đúng. Đếm riêng số sai thành đúng và đúng thành sai. Không có mẫu đủ điều kiện thì ghi "chưa đo được".
- Đo P95 từ cuối âm thanh đến phần chữ cuối ở lượt có chữ, báo kèm số trống, quá hạn và lỗi kết nối. Đo riêng thời gian từ khi đóng dòng đến khi hiển thị bản sửa.
- Đề nghị giữ một biến thể khi độ đúng cụm đích tăng ít nhất 5 điểm phần trăm ở nhóm mục tiêu, vượt dao động đối chứng và không giảm ở nhóm khác. So ghép cặp theo tình huống, báo khoảng tin cậy 95% bằng lấy mẫu lại theo tình huống. Nếu chưa phân biệt được với mức không đổi, bổ sung mẫu độc lập.
- Không chấp nhận sửa sai câu đối chứng đã đúng, làm mất phủ định, đổi người nhận, phát sinh hành động mới hoặc làm tăng số lượt trống. Mức tăng P95 của Live đề xuất tối đa 100 ms. Bước hiển thị cục bộ đề xuất dưới 16 ms ở P95 với 100 dòng. Đây là tiêu chí thử nghiệm, không phải kết quả đã đo.

## Quyết định sau từng giai đoạn

1. Nếu từ điển không đạt, bỏ `customVocabulary` khỏi phiên thử. Giữ bộ đo. Bản người dùng vẫn dùng cấu hình gốc.
2. Nếu thêm ví dụ chỉ làm phản hồi hay hơn, loại ví dụ. Không đưa ví dụ vào prompt đang phát hành.
3. Nếu một quy tắc gây sửa nhầm, loại quy tắc đó. Nếu không xác định được nguyên nhân, hiển thị lại chữ gốc. Lịch sử không cần chuyển đổi.
4. Nếu phát hiện dùng sai tài khoản hoặc phạm vi, ngừng đọc và áp dụng cặp đã lưu. Giữ khả năng xóa dữ liệu. Kiểm tra mở lại sau khi xóa trước khi cân nhắc bật lại.
