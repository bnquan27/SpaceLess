# Dùng Noodle và Brainmaxxing trong SpaceLessApp

## Làm việc trực tiếp trong Codex

- Mở phiên mới trong SpaceLessApp. Codex đọc `brain/index.md` theo `AGENTS.md` và ghi lại phát hiện có thể kiểm chứng sau khi làm việc.
- Gọi `$brain` để tra cứu hoặc thêm ghi chú. Gọi `$reflect` để đúc kết phiên hiện tại. Nếu có nhiều skill cùng tên, chỉ rõ `.agents/skills/reflect/SKILL.md`.
- Dùng `$meditate` khi cần rà soát ghi chú. Xem lại diff trước khi giữ các thay đổi. `$ruminate` dành cho lịch sử Claude Code và chỉ chạy khi bạn yêu cầu.

## Chạy backlog trên Windows

1. Dùng `todos.md` ở gốc SpaceLessApp. Trong `## Inbox`, thêm mỗi việc trên một dòng và dùng ID mới, ví dụ `5. [ ] Kiểm tra hướng dẫn cài đặt`. Giữ nguyên ID và nội dung của việc đã liên kết PR.
2. Chạy `.\noodle-dual.cmd start` từ gốc dự án. Launcher dùng hai tài khoản, cập nhật bản sao riêng `.tools/noodle-pr` từ GitHub main bằng fast-forward, rồi đọc backlog gốc. Bản sao cũ `.tools/noodle-main` không còn được dùng. Xem dashboard tại URL trong terminal. Dừng bằng Ctrl+C để tránh tốn quota khi nhàn rỗi.
3. Worker kiểm thử và ghi kết quả vào trailer `Noodle-Checks` của commit cuối. Launcher kiểm tra worktree sạch, diff và trailer trước khi đẩy nhánh `noodle/task-<id>` và mở PR vào main. Trailer là báo cáo của worker. Người duyệt cần đọc diff và kiểm tra CI trên GitHub trước khi merge. Nếu không thể gửi PR, kiểm tra worktree còn giữ trong `.tools/noodle-pr/.worktrees`.
4. Noodle kiểm tra GitHub mỗi phút khi chạy. Khi Noodle tắt, dùng `.\noodle-dual.cmd sync`. Chỉ đánh dấu x khi GitHub xác nhận PR đã merge đúng repo, số PR và hai nhánh đã liên kết. PR đang mở, đóng không merge, lỗi API hoặc thông tin không khớp đều giữ ô trống. Task đã liên kết được loại khỏi hàng chờ để không giao lại. Mở lại PR bị đóng nếu cần tiếp tục.
5. Liên kết được lưu dưới `.tools/noodle-pr/.git/noodle-prs`. Hai PR cứu từ phiên cũ dùng nhánh đích riêng vì dựa trên PR #38. Task 1 là #40 từ `rescue/noodle-1-mochi`, task 2 là #41 từ `rescue/noodle-2-search`, cùng đích `codex/workspace-icon-controls`. Nếu GitHub đổi nhánh đích, kiểm tra lại liên kết trước khi đồng bộ.

## Cấu hình

- Launcher dùng `.tools/noodle-src/noodle-pr-core.exe`, bản Noodle v0.1.5 tại `eaa1d5c` đã áp dụng `adapters/noodle-v0.1.5.patch`. Bản gốc có thể tự merge local ngay cả trong chế độ supervised và thoát khi fsnotify tràn bộ đệm. Bản sửa chuyển việc sang chờ PR và tiếp tục kiểm tra sau lỗi tràn. Khi thay đổi cấu hình, đồng bộ bản sao của `.agents/skills`, `.noodle.toml` và các adapter backlog trong `.tools/noodle-pr`. Các file này được loại khỏi Git bằng `.git/info/exclude`.
- Scheduler dùng A, hai worker chia nhau A và B. B dùng CODEX_HOME riêng, sandbox Windows unelevated và auto-review chỉ qua launcher. Trình khởi chạy tìm codex.exe trong PATH, gói Windows hoặc npm. Kiểm tra cả dashboard sau khi scheduler chuyển sang idle vì status.json có thể cũ.
- Dùng `node --test adapters/check-github-pr.mjs` để kiểm tra logic đồng bộ. Test Go `TestPRWorkflowWaitsForGitHub` trong bản vá kiểm tra chặn merge local và giữ trạng thái chờ GitHub.
- Không đưa log hay thông tin đăng nhập vào brain.
