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

## Bước 2: giảm truy vấn nền

Cron dùng thời điểm tick được Cloudflare cung cấp. Mỗi phút vẫn kiểm tra voice và thử lại outbox; chỉ mỗi 10 phút mới quét dọn tệp. Bỏ nhánh drain song song bị lặp vì maintenance đã gọi wake sau khi hoàn tất. Luồng gửi sự kiện ngay sau commit giữ nguyên.

- Kiểm thử lịch một giờ và tick đến muộn/thử lại: 2/2 đạt.
- Worker kiểm chứng: `3c8fbc78-ab75-4543-8e2a-3bf460f5aa7a`.
- Hồi quy API, quyền truy cập và thu hồi phiên: đạt.
- LiveKit Cloud: nhận âm thanh hai chiều, video chia sẻ màn hình, sự kiện bắt đầu/dừng và rời phòng: đạt; dữ liệu thử đã dọn.

## Bước 3: cache lịch sử chat có phiên bản

Binding `DB` giữ cache tắt cho phiên đăng nhập, quyền phòng, read-state, bootstrap và voice. Binding `DB_CACHED` dùng Hyperdrive `spaceless-staging-history-cache` (`0ecc51d213b3438daefc8d1110fe2ff2`), TTL 60 giây, stale-while-revalidate 0. Mỗi cấu hình có origin connection limit 5; tổng giới hạn hai pool là 10, không tăng pool hiện có.

Vai trò cache `spaceless_history_cache_495d89db6b` chỉ được đọc các cột nội dung lịch sử và stream revision. Không đọc được `auth_sessions`, không có quyền ghi tin nhắn. Khi tạo lại môi trường, tạo một LOGIN role riêng bằng trình quản lý bí mật, áp dụng `history-cache-role.sql` với biến psql `history_cache_role`, rồi cấp thông tin kết nối đó cho Hyperdrive. Không dùng vai trò auth cho binding cache.

Mỗi request vẫn mở snapshot Repeatable Read trên binding fresh để xác minh phiên, quyền phòng và lấy room revision. Query cache gồm user, room, revision, cursor và giới hạn; `my_reaction` không chia sẻ giữa người dùng. Nếu revision trên kết nối cache lệch snapshot, query trả sentinel và ứng dụng đọc nội dung từ snapshot fresh. Thiếu binding hoặc cache lỗi cũng fallback. Mọi chỉnh sửa/xóa/reaction qua API phát room event trong cùng giao dịch, làm đổi revision; thao tác SQL trực tiếp cần cập nhật revision tương ứng.

Query nội dung chạy ngoài giao dịch trên binding cache. JSON được dựng trong Rust vì `jsonb_build_object` và `jsonb_agg` là STABLE; `array_agg` và `count` dùng trong query là IMMUTABLE. Xem [quy tắc query caching của Cloudflare](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/).

- Worker kiểm chứng: `4dbd9357-6355-4df1-bb5b-9081c28a256c`.
- 23/23 kiểm thử Rust đạt; build WASM release đạt.
- Bộ đếm `extensions.pg_stat_statements` của role cache xác nhận có query cold tới origin; 5 request lặp sau warm tạo 0 query nội dung mới tới origin. Đây là kiểm chứng cache trong fixture riêng, không phải tỷ lệ giảm tổng query hoặc benchmark độ trễ.
- Kiểm chứng trực tiếp: sửa/xóa và reaction mới xuất hiện ngay; reaction tách theo user; phiên đã logout bị từ chối dù lịch sử đã warm. Đăng ký, đăng nhập, WebSocket, chat kênh/DM, voice join/leave đạt. Phân trang trước/sau, reply/forward và metadata đính kèm tổng hợp đạt.
- Chạy lại bằng `verify-public-client.mjs` với `SPACELESS_VERIFY_HISTORY_CACHE_ROLE=spaceless_history_cache_495d89db6b`. Bộ kiểm chứng dùng DB admin để đọc bộ đếm và tạo metadata đính kèm tổng hợp, không tạo blob R2 giả. Mọi fixture được dọn sau chạy.

## Đánh giá sau triển khai

Cache-hit của lịch sử nằm ở Hyperdrive mới; biểu đồ `spaceless-staging-api-postgres` vẫn có Cache-disabled cho các luồng bắt buộc fresh. So sánh hai khoảng 24 giờ có lượng sử dụng tương đương, loại traffic QA và đối chiếu tổng origin query của cả hai cấu hình. Không đặt mục tiêu nâng cache-hit bằng cách cache phiên, quyền hay voice. Mức tiết kiệm thực tế phụ thuộc số lần đọc lại cùng trang lịch sử trước khi room revision thay đổi.
