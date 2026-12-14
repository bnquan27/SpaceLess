# Máy trạng thái trong frontend

Danh mục các luồng có trạng thái (state machine) trong `src/`, kèm chỗ code và cách biểu diễn. Đọc trước khi thêm cờ `useState(false)` mới cho một luồng async hoặc một hộp thoại.

## Quy ước

- Một luồng có nhiều giai đoạn dùng **một** union có tên (`'idle' | 'saving' | 'saved'`, hoặc `{ kind: ... }` khi mỗi giai đoạn mang dữ liệu riêng), không dùng nhiều cờ boolean đi kèm nhau. Union làm cho các tổ hợp vô nghĩa (vừa `confirming` vừa `deleting`) không thể biểu diễn được.
- Một thao tác async chỉ được chạy một lần mỗi lúc (gửi form, thả biểu cảm, kết bạn): dùng `useExclusiveTask()` trong `src/lib/use-exclusive-task.ts`. Hook này gộp cặp "ref chặn bấm đúp + state `busy` cho UI" mà trước đây phải viết tay ở từng component.
- Thông báo hiển thị cho người dùng: một giá trị `{ tone, message } | null`, không dùng hai chuỗi `error` và `notice` song song.

## Đã tường minh

| Luồng | Trạng thái | Vị trí |
| --- | --- | --- |
| Phiên ứng dụng | `signed-out { notice }` → `authenticated` → `signing-out { reason: manual \| expired \| password-changed }` → `signed-out` | `src/main.tsx` (`AppSession`, `signedOutNotice`) |
| Kiểm tra khởi động (desktop) | `checking` \| `ready` \| `ConnectionIssue` | `src/main.tsx` (`startup`) |
| Đăng nhập | `mode`: `login` \| `reset` \| `register`; `pending`: `form` \| `google` \| `null`; `feedback`: `{ tone: error \| notice }` \| `null` | `src/components/ui/space-login.tsx` |
| Đăng ký | `useExclusiveTask` (idle ⇄ đang tạo tài khoản) | `src/components/ui/space-signup.tsx` |
| Xóa tin nhắn | `idle` → `confirming` → `deleting` → `idle` | `src/components/ui/workspace/message-actions.tsx` (`deletion`) |
| Thả biểu cảm | `useExclusiveTask` | `message-actions.tsx` (`reactionTask`) |
| Lưu hồ sơ | `idle` → `saving` → `saved` \| `idle` (lỗi) | `src/components/ui/workspace/user-settings-view.tsx` (`profileSave`) |
| Thêm/tham gia kênh | `view`: `create` \| `join` \| `null`; gửi bằng `useExclusiveTask` | `src/components/ui/workspace/add-channel-dialog.tsx` |
| Kết bạn theo tên | `useExclusiveTask` | `src/components/ui/workspace/direct-message-view.tsx` (`addFriendTask`) |
| Kết nối thoại | `VoiceConnection` (`kind: idle` …) | `src/lib/use-backend-voice.ts` |
| Quyền thiết bị | `loading` \| `unsupported` \| `error` \| `ready` | `src/lib/device-permissions.ts` |
| Hàng đợi gửi tin | `status` của từng dòng (`queued` → `uploading` → `sending` → `confirmed` …) | `src/lib/message-outbox.ts` |
| Tải lịch sử phòng | `request.state`: `loading` \| `loaded` \| `error` | `src/lib/workspace-backend.tsx` |
| Chia sẻ màn hình | `phase`: `capture` \| `publish` \| `undefined` | `src/components/ui/workspace/share-picker.tsx` |
| Kết nối workspace (hiển thị) | `ready` \| `reconnecting` \| `ConnectionIssue` | `src/lib/use-api-workspace.ts` |

## Còn ngầm (cố ý chưa đổi)

| Luồng | Biến đang ghép thành trạng thái | Lý do chưa đổi / hướng đi |
| --- | --- | --- |
| Vòng kết nối WebSocket | `socketOpen`, `recovering`, `degraded`, `attempts`, `syncing`, `dirty`, `generation` (biến cục bộ trong effect) | Lõi realtime, nhiều nhánh tranh chấp. Nên tách thành reducer thuần (`event → state`) và mô hình hóa bằng TLA+ trước khi đổi. `src/lib/use-api-workspace.ts` |
| Phân trang tin cũ | `hasMore`, `loadingOlder`, `olderError`, `pagination.detached`, `tail` | Gắn chặt với snapshot và sự kiện đang chờ; cần test hồi quy riêng. `src/lib/workspace-backend.tsx` |
| Lớp phủ của workspace | `serverDropdownOpen`, `notifDropdownOpen`, `inviteModalOpen`, `settingsModalOpen`, `userSettingsOpen`, `toolDialog`, `channelPanel`, `createChannelModal`, `quickPopupType` | Có thể gộp thành một `overlay` union nếu xác nhận các lớp này loại trừ nhau. `src/components/ui/space-workspace.tsx` |
| Sao chép lời mời | `copiedInviteLink`, `inviteCopyError` | Ứng viên cho `idle \| copied \| failed`. `space-workspace.tsx` |
| Sửa tin nhắn DM | `edit: { busy, error }` | Đã gom trong một object; đủ dùng. `direct-message-view.tsx` |
| Xử lý lời mời kết bạn | `requestInFlight` (Set) + `busyRequests` | Bận theo từng lời mời (theo khóa), không phải một tác vụ đơn. `direct-message-view.tsx` |
| Danh sách nguồn chia sẻ | `loading`, `notice`, `selected` | Nhỏ, ít rủi ro. `share-picker.tsx` |
| Chọn tên sau đăng nhập Google (GPUI) | `Stage::ChoosingName { confirm }` → nhập tên → xem lại → lưu → `SignedIn`. Esc khi xem lại giữ tên để sửa. Đăng xuất hoặc đóng app trước khi lưu giữ `needs_username` cho lần tới. | `desktop/src/account.rs`, `server/cloudflare-api/src/auth.rs` |
| Đăng nhập Google (Tauri) | `pending: Option<(u64, CancellationToken)>`, `session: Option<Session>` | Phía Rust. `src-tauri/src/auth.rs` |
