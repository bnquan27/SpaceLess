# Tối ưu truy vấn Cloudflare Hyperdrive

## Baseline

- Nguồn: main `7fc8fb2`; Worker trước thay đổi `f6afde87-2446-4ceb-918d-0e75073df021`.
- Hyperdrive `DB` tắt query cache, origin connection limit 5.
- Baseline kiểm chứng API public: tạo tài khoản, login/logout, chat kênh/DM, WebSocket, thao tác tin nhắn, voice join/leave đều qua.
- Không dùng tổng query 24 giờ làm benchmark trước/sau vì khoảng đó có cả QA và tác vụ nền.

## Bước 1: bỏ kiểm tra bị lặp trong thao tác chat

Các thao tác ghi dùng một lần `lock_write`, bao gồm xác thực phiên và kiểm tra quyền phòng. Read-state và danh sách reaction giữ nhánh đọc riêng. Không cache phiên hay quyền.

- Worker kiểm chứng: `74265806-e19f-43d8-8d03-28daea3652b9`.
- Kiểm chứng public API và WebSocket: đạt.
- Hồi quy bổ sung: token đã logout bị từ chối ngay; DM sau chặn là chỉ đọc: đạt.
- Đây là loại bỏ lượt gọi SQL lặp trong cùng giao dịch; chưa có kết luận phần trăm giảm query hoặc độ trễ thực tế.
