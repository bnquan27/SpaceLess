# Quyền thành viên phòng riêng

- Kiểm tra riêng vai trò trong kênh và trong phòng. `desktop/src/workspace/manage.rs` mở mục Phòng theo `Role::manages()` của kênh. `update_room` trong `server/cloudflare-api/src/channels.rs` còn có nhánh cho thành viên mang cờ `is_room_mod`, giới hạn các trường được sửa.
- Trong `desktop/src/workspace/rooms.rs`, kiểm tra `RoomForm.replace` và `changes`. Nếu giữ nguyên quyền thì bỏ qua các trường danh sách. Khi chọn lại, `member_ids` là toàn bộ danh sách cần giữ. `write_room_members` xóa những người vắng mặt khỏi danh sách phòng. Kiểm tra cả `room_mod_ids` và `denied_moderator_ids` khi đổi quyền.
- Khi kiểm thử, dùng hai thành viên thường có quyền từ trước, một người mới, một điều hành viên phòng và một điều hành viên kênh bị hạn chế. So sánh quyền truy cập của từng người sau khi chỉ sửa tên, sau khi thay danh sách và sau khi mở lại phòng.
