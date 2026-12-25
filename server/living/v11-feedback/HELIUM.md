# Gemini Helium · staging Shadow

Khóa mã 20dcdd9 trước khi đánh giá. Cùng lịch sử, tin cuối, thẻ, prompt, schema, bộ đọc số và chính sách. Llama dùng 225 phản hồi sẵn có của v11-context. Gemini gọi generateContent với thinkingLevel minimal. Không gửi nhãn. Không dùng --veto. Sau khi khóa, chỉ thay nhịp gọi API, kiểm tra chỉ mục và bổ sung thống kê lỗi. Không đổi luật hay model.

## Kết quả ngày 25/12/2026

- Llama đạt 217/225. Đúng 73/75 yêu cầu và im lặng đúng 144/150 ca thường.
- Gemini thu được 8/225 phản hồi, ID 1–8, thuộc ba lịch sử. Google trả 429 theo ngày, 20 yêu cầu/ngày, 5/phút trên dự án này. Các lần thử có lỗi 503 và timeout. 217 ca chưa có đáp án Gemini. Chưa thể so sánh toàn bộ.
- Trên đúng 8 ca trùng nhau, Gemini đạt 8/8, Llama 6/8. Cả hai xử lý đúng 3 yêu cầu. Llama hỏi sai ca 2 và 8. Thời gian 8 lượt thành công từ 61,7 tới 109,5 giây. Không suy rộng từ mẫu này.
- Cloudflare Worker spaceless-staging-living-v11-feedback, phiên bản 3c002ec6-f0e7-407c-9cbf-62fc2ebe503b. API staging, LIVING_MODEL=shadow, LIVING_PROVIDER=gemini-helium. GEMINI_API_KEY là secret. Chỉ bật cho GEMINI_QA_ROOM và danh sách ID GEMINI_QA_MEMBERS đã sắp xếp dạng chuỗi, nối bằng dấu phẩy. Chỉ dùng tin giả lập trong phòng QA với toàn bộ thành viên đồng ý và người trả tiền bật đánh giá. Không chuyển sang Llama nếu Gemini lỗi.
- Hai tài khoản staging dùng GPUI thật. Tạo thẻ 500.000 đ, 6 người, gửi phí ship từ tài khoản khác rồi gửi yêu cầu cộng tiền. Hai lượt GPUI và ba lượt kiểm tra API đều lỗi suy luận. Không thấy gợi ý, không có phiếu. HTTP 503 từ Worker không đủ xác định lỗi gốc. Bản bổ sung có inferenceByCode nhưng báo cáo thực tế chưa trả trường này. Thành viên thường đọc báo cáo nhận 403. Sửa tay lên 530.000 đ đồng bộ ở cả hai máy khách. manualEdits=1, editsAfterError=1, withoutSuggestion=0. Cửa sổ 120 giây trên cùng phiên bản và đăng ký chỉ là chỉ báo. Đã tắt phòng, dọn hai tài khoản. Worker vẫn chạy, cần đặt lại danh sách cho phòng thử tiếp theo.

## Kiểm tra ngoại tuyến

Chạy trong server/living/v11-feedback bằng Node 24.

```sh
node --test verify.mjs context.mjs roundtrip.mjs feedback.mjs pilot.mjs helium.mjs
node evaluate.mjs --verify
node evaluate.mjs --helium --partial
```

Khi có hạn mức, lệnh sau tiếp tục từ tệp JSONL và chỉ gọi ID còn thiếu. Dùng đường dẫn đến tệp cấu hình cục bộ chứa khóa. Không đưa tệp đó vào Git hoặc ZIP.

```sh
node --env-file=../../../.env.staging.local evaluate.mjs --helium --collect --partial
```

Khi đủ 225 kết quả, chạy node evaluate.mjs --helium một lần để ghi tổng hợp, sau đó thêm --verify để kiểm tra lại.
