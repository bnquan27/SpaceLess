# 2b. Đánh giá đóng góp của từng thay đổi

Quay lại [[plans/01-mochi-vietnamese-transcription/overview]]

## Mục tiêu

Phân biệt tác dụng của từ điển và ví dụ. Loại thay đổi không cải thiện nhận diện hoặc làm sai hành vi hiện có.

## Dữ liệu

`PairedReport` so từng mã mẫu ở bốn cấu hình. A dùng cấu hình đối chứng, B chỉ có từ điển, C chỉ có ví dụ, D kết hợp cả hai. Ghi số lần lặp, số mẫu đủ cặp, số mẫu thiếu và lý do.

## Thay đổi

Trong `server/cloudflare-api/qa/mochi-asr/`, thêm `paired-report.mjs` và `check-paired-report.mjs`. Ghi cách đọc báo cáo trong `README.md`. Tách nhóm tên riêng, dấu, từ đồng âm, địa phương và tiếng Anh. Tách tiếp theo người nói và tên đã thấy hoặc chưa thấy.

So B với A và D với C để đo từ điển. So C với A và D với B để đo ví dụ. Nếu ví dụ không tăng độ chính xác của chữ đầu vào so với dao động khi chạy lại, dừng nhánh ví dụ. Nếu hai cấu hình tương đương, chọn cấu hình có ít dữ liệu gửi đi hơn.

Không so trực tiếp điểm giữa bộ đo dùng prompt ngắn và desktop. Chỉ dùng kết quả cùng môi trường. Với ví dụ, dùng bản sao cấu hình tại bộ đo tách biệt để kiểm tra yêu cầu gọi công cụ bằng môi trường mô phỏng. Không gắn ví dụ vào phiên desktop thật.

## Kiểm chứng

- Tĩnh. Chạy nhóm Node trong [[plans/01-mochi-vietnamese-transcription/testing]]. Từ chối trộn mã băm, phiên bản hoặc tập mẫu khác nhau.
- Tự động. Kiểm tra thiếu một nhánh, mẫu trùng, hai nhánh bằng nhau và trường hợp điểm toàn bộ tốt hơn nhưng nhóm tên xấu đi.
- Chạy thử. Xem các cặp thay đổi theo cả hai chiều. Đối chiếu B và A trên ứng dụng thật. Ghi rõ giới hạn của C và D, dùng [[plans/01-mochi-vietnamese-transcription/testing]] để quyết định dừng hoặc thử tiếp.
