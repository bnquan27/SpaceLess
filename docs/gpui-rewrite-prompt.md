# Nhiệm vụ: viết lại SpaceLess desktop bằng GPUI (Rust thuần)

Thay toàn bộ client hiện tại (React trong `src/`, Tauri trong `src-tauri/`) bằng một ứng dụng Windows native viết bằng Rust và GPUI. Giữ nguyên chức năng, thiết kế lại giao diện theo tông trắng kèm đen, đóng gói bằng Inno Setup. Backend chỉ còn Cloudflare Worker; bỏ server Rust local. Khi bản mới đạt đủ chức năng, xóa client cũ khỏi nhánh.

Người dùng là người Việt, dùng app để nhắn tin, gọi thoại và chia sẻ màn hình. Mở app lần đầu, họ phải biết ngay cần bấm nút nào và nút đó làm gì.

## Quyết định đã chốt

1. **Backend:** giữ `server/cloudflare-api/`, `server/cloudflare-probe/` và `server/migrations/`, không đổi đường dẫn của chúng. Bỏ server Axum local (`server/src/`, `server/Cargo.*`, `server/test/`, `server/tests/`). Không đổi hành vi API, schema hay cấu hình Cloudflare. Nếu thấy buộc phải đổi, dừng lại và hỏi.
2. **Nền tảng:** ứng dụng chỉ chạy trên Windows x64. Không dùng WebView, JavaScript hay npm trong ứng dụng.
3. **Trang web còn lại:** `spaceless.whgaming200.workers.dev` đang phục vụ `/invite/<mã>`, `/reset-password` và `/reset-password/members`. Thay bằng trang HTML/CSS/JS tĩnh tối giản trong `web/`, cùng tông trắng đen, giữ nguyên URL và hành vi: mở app qua liên kết sâu, và trả token về `127.0.0.1` khi đặt lại mật khẩu. Các trang web khác bỏ hết.
4. **Màu:** giao diện chỉ dùng trắng, đen và các mức xám, nền trắng là chủ đạo. Phân biệt trạng thái bằng icon, hình dạng, độ đậm và nhãn. Nội dung của người dùng (avatar, ảnh, video, nét vẽ, emoji) giữ màu gốc.
5. **Theme:** bỏ bộ chọn 10 theme cũ. Giữ các tùy chọn thu gọn, chữ chat lớn, giảm chuyển động và tương phản cao.
6. **Bảng trắng:** viết lại bằng GPUI. Giữ định dạng phần tử, quy tắc gộp, topic và các giới hạn trong `src/lib/voice-collaboration.ts`, `voice-board-scene.ts`, `voice-board-images.ts`, để client cũ và mới vẽ chung được.
7. **Đóng gói:** Inno Setup với file `.iss` và một script PowerShell build một lệnh. Tham khảo cách Zed tổ chức, nhưng tự viết: crate `zed` và `livekit_client` của Zed dùng giấy phép GPL, không chép mã từ đó.

## Chuẩn bị

1. Trên nhánh `bnquan27/Redesign-UI`, commit các thay đổi đang dở trong `src/`, `src-tauri/`, `server/` và `docs/`. Không commit `so-do-chuong3/` và các file báo cáo `.docx`.
2. Tạo nhánh `bnquan27/gpui-rewrite` từ commit đó, trong một git worktree riêng có đường dẫn ngắn (ví dụ `D:\sl-gpui`). `cl.exe` lỗi khi đường dẫn header WebRTC quá dài. Không đụng vào thư mục làm việc gốc sau bước này.
3. Gỡ `AGENTS.md` khỏi `.gitignore`, tạo `AGENTS.md` ở gốc repo với đúng nội dung trong Phụ lục, rồi tuân theo nó trong suốt nhiệm vụ.
4. Đọc `CLAUDE.md`, `docs/architecture.md`, `docs/rust-server-api.md`, `docs/cloudflare-staging-builds.md`, `docs/state-machines.md`, `docs/desktop-qa.md` và `docs/desktop-release.md`. `CLAUDE.md`, `scripts/` và `.env.staging.local` bị git bỏ qua nên chỉ có ở thư mục gốc: đọc tại đó, không commit và không in ra giá trị bí mật. Khi tài liệu và mã khác nhau, lấy mã trong `server/cloudflare-api/` làm chuẩn cho API.

## Các giai đoạn

Làm lần lượt. Chỉ sang giai đoạn sau khi đạt điều kiện của giai đoạn trước. Commit sau mỗi phần chạy được. Không push, không mở PR, không merge, không deploy lên Cloudflare.

### 1. Lập danh mục chức năng

Đọc toàn bộ `src/` và `src-tauri/src/`, rồi ghi `docs/gpui-parity.md`: mỗi dòng là một hành vi người dùng thấy được, file nguồn cũ, cách kiểm chứng và trạng thái. Đây là định nghĩa của "không thay đổi chức năng", đồng thời là sổ theo dõi tiến độ nếu phiên bị ngắt. Tối thiểu phải có:

- **Tài khoản:** đăng ký, đăng nhập bằng tên đăng nhập và mật khẩu, Google OAuth, quên/đặt lại/đổi mật khẩu, làm mới phiên, hết phiên, đăng xuất.
- **Hệ thống:** kiểm tra kết nối khi mở app, màn hình bảo trì/mất mạng, chỉ chạy một phiên bản, liên kết `spacelessapp://` và `spacelessmembers://`.
- **Kênh:** tạo, tham gia, lời mời, nhóm phòng, phòng chữ/thoại, phòng riêng tư, sắp xếp, vai trò, khai trừ, chuyển quyền, ảnh kênh.
- **Bạn bè và tin riêng:** tìm người, kết bạn, chặn, biệt danh, trạng thái trực tuyến.
- **Tin nhắn:** lịch sử và phân trang, hàng đợi gửi và gửi lại, giới hạn tốc độ gửi, sửa, xóa, biểu cảm, trả lời theo ngữ cảnh, định dạng, xem trước liên kết, tệp và ảnh, bản nháp, mốc đã đọc, thông báo.
- **Thoại:** vào/rời/chuyển phòng, micro, camera, chọn thiết bị, quyền thiết bị, chỉ báo đang nói, âm báo, chat trong phòng, bảng trắng.
- **Chia sẻ màn hình:** chọn nguồn có ảnh thu nhỏ, chất lượng, âm thanh, xem người khác chia sẻ.
- **Cài đặt:** hồ sơ, ảnh đại diện, tùy chọn cá nhân.
- **Trang web:** link mời kênh và link đặt lại mật khẩu.

**Đạt khi:** mọi file giao diện, mọi lệnh Tauri và mọi endpoint mà client gọi đều khớp với ít nhất một dòng.

### 2. Gọn backend về Cloudflare

1. Chạy build và `verify-local.mjs` của Worker, ghi lại kết quả làm mốc.
2. Chuyển những gì Worker và probe đang mượn vào `server/cloudflare-api/`, rồi sửa đường dẫn tham chiếu:
   - `server/src/sql/*.sql`
   - `server/src/password_policy.rs`, `file_content.rs`, `link_preview_content.rs`
   - `server/test/accounts.mjs`, `channels.mjs` và `fixtures/`
3. Tìm lại toàn repo để chắc không còn tham chiếu nào khác, rồi xóa server local trong một commit riêng.
4. Tạo một lệnh chạy Worker tại máy bằng Miniflare với PostgreSQL loopback riêng và giữ nó chạy để app kết nối vào. Tái sử dụng phần dựng môi trường của `verify-local.mjs`.

Chỉ xóa file trong worktree. Không dừng, không xóa server hay cơ sở dữ liệu đang chạy trên máy tôi (cổng `55440`).

**Đạt khi:** Worker build được, `verify-local.mjs` cho kết quả như mốc ban đầu, và client cũ đăng nhập được vào Worker chạy tại máy.

### 3. Thử các điểm rủi ro

Viết các bản thử nhỏ nhất chạy được trên Windows để trả lời:

- **Bộ crate:** `gpui` chính thức (0.3.0) hay `gpui-component` (0.13.0)? `gpui-component` có sẵn nhiều thành phần nhưng phụ thuộc `gpui-pre` và `gpui-fast`, không phải `gpui` chính thức, nên không trộn hai bên. Ghim phiên bản chính xác và ghi lý do chọn.
- **Gõ tiếng Việt:** Telex và VNI qua UniKey/EVKey và bộ gõ của Windows, trong ô một dòng và ô soạn tin nhiều dòng.
- **Media:** crate `livekit` liên kết được với GPUI trong cùng một file exe (lưu ý `crt-static`), thu phát âm thanh được, và vẽ được video từ xa mượt trong cửa sổ GPUI.
- **Bảng trắng:** vẽ nét tự do và đồng bộ hai chiều với client cũ.

**Đạt khi:** cả bốn mục có bằng chứng chạy thật. Nếu một mục không làm được, dừng lại, báo bằng chứng cùng các phương án, rồi hỏi tôi.

### 4. Thiết kế

Agent chính dùng skill `taste-skill` với loại `app`. Bảng màu trắng/đen ở trên được ưu tiên hơn màu mà skill đề xuất. Viết `PRODUCT.md` và `DESIGN.md`, khai báo mọi màu, cỡ chữ, khoảng cách và bo góc tại một module Rust duy nhất.

Yêu cầu bắt buộc:

- Chữ đạt tương phản ít nhất 4.5:1, icon và viền của thành phần điều khiển ít nhất 3:1. Chữ giao diện không nhỏ hơn 12 px.
- Font hiển thị đúng dấu tiếng Việt; Be Vietnam Pro là lựa chọn sẵn có của dự án.
- Mỗi màn hình có một hành động chính nổi bật nhất.
- Dùng icon thay chữ khi nghĩa của nó phổ biến (gửi, tìm, micro, camera, cài đặt, đóng), luôn kèm tooltip tiếng Việt. Giữ chữ cho hành động khó đoán hoặc không hoàn tác được (xóa, rời kênh, chuyển quyền).
- Mọi thành phần điều khiển có đủ trạng thái: thường, rê chuột, nhấn, focus, vô hiệu hóa, đang xử lý. Mọi màn hình dữ liệu có trạng thái trống, đang tải và lỗi.
- Dùng được bằng bàn phím: Tab đúng thứ tự, Esc đóng hộp thoại và trả focus về chỗ cũ.
- Khi đang trong cuộc gọi, nút tắt micro và rời phòng luôn thấy được ở mọi màn hình.
- Bố cục không vỡ từ 760×700 đến toàn màn hình, ở tỉ lệ Windows 100%, 125% và 150%.

**Đạt khi:** màn hình đăng nhập và màn hình chat chạy bằng GPUI và qua vòng giám khảo.

### 5. Xây dựng theo từng luồng

Thứ tự: tài khoản → khung chính và kênh → tin nhắn → bạn bè và tin riêng → thoại và camera → chia sẻ màn hình → bảng trắng → cài đặt → trang web tĩnh.

- Tái sử dụng phần Rust native trong `src-tauri/` (xác thực, WebSocket, tải tệp, thu màn hình, liên kết sâu) bằng cách tách khỏi Tauri, thay vì viết lại từ đầu.
- Giữ các quy tắc chuyển trạng thái trong `docs/state-machines.md`, biểu diễn bằng `enum`.
- Không chạy mạng, đọc ghi đĩa hay giải mã ảnh trên luồng giao diện.
- Viết test Rust cho logic thuần: hàng đợi gửi, gộp bảng trắng, phân tích liên kết mời, định dạng tin.
- Thử mỗi luồng với Worker chạy tại máy từ giai đoạn 2.
- Những gì chỉ staging mới có (media qua LiveKit Cloud, tệp trên R2, Google, email đặt lại mật khẩu): hỏi tôi một lần trước khi dùng staging lần đầu, chỉ dùng tài khoản thử, và dọn dữ liệu thử sau khi xong.

**Đạt khi:** mọi dòng của luồng đó trong `docs/gpui-parity.md` đã được kiểm chứng trên app đang chạy, và luồng đó qua vòng giám khảo.

### 6. Đóng gói

Bộ cài Inno Setup cài theo người dùng (không cần quyền quản trị), có lối tắt Start Menu, icon, đăng ký hai giao thức liên kết, nâng cấp đè bản trước và gỡ sạch những gì đã cài. Bản phát hành trỏ mặc định tới Worker staging như client cũ. Nếu phát hiện bản Tauri cũ, báo cho người dùng thay vì tự gỡ. Nếu máy chưa có Inno Setup, hỏi tôi trước khi cài. Không ký số, và ghi rõ điều đó trong tài liệu.

**Đạt khi:** cài mới, mở bằng liên kết mời, cài đè và gỡ cài đặt đều đã chạy thử bằng bộ cài thật.

### 7. Dọn codebase cũ

Chỉ bắt đầu khi mọi dòng trong `docs/gpui-parity.md` đã đạt. Trình danh sách file sẽ xóa và chờ tôi đồng ý. Sau đó:

- Xóa `src/`, `src-tauri/`, `public/` và toàn bộ cấu hình npm/Vite/TypeScript ở gốc repo, sau khi đã chuyển tài nguyên còn dùng sang chỗ mới.
- Trỏ `wrangler.jsonc` ở gốc repo sang `web/`.
- Giữ các script kiểm tra Worker. Chỉ xóa những script điều khiển app Tauri qua WebView2, sau khi luồng tương ứng đã có cách kiểm chứng mới.
- Cập nhật README và `docs/` cho kiến trúc mới. Xóa tài liệu chỉ nói về server local; chuyển phần hướng dẫn migration còn đúng sang `docs/cloudflare-staging-builds.md`.

**Đạt khi:** app, Worker và test đều chạy được từ một bản checkout sạch, và ngoài các script kiểm tra Worker không còn tham chiếu nào tới React, Tauri hay server local.

## Vòng giám khảo

Sau giai đoạn 4 và cho từng luồng của giai đoạn 5, phân công **một giám khảo phụ trách xuyên suốt các vòng**. Agent chính ghi lại luồng và ID hoặc tên tác vụ của giám khảo để gọi lại đúng người.

1. Ở lần chấm đầu, chỉ cung cấp skill `impeccable`, `PRODUCT.md`, `DESIGN.md`, ảnh chụp app đang chạy và cách mở app. Để giám khảo tự đánh giá, tránh dẫn dắt bằng lý do thiết kế.
2. Sau mỗi lần chấm, giám khảo trả báo cáo gồm điểm, lỗi và đề xuất sửa, rồi kết thúc lượt và chờ. Agent chính giữ giám khảo ở trạng thái có thể gọi lại.
3. Agent chính sửa, kiểm thử và chụp lại các trạng thái liên quan. Chỉ khi có bằng chứng mới, dùng `followup_task` với đúng ID hoặc tên tác vụ đã lưu để gọi lại giám khảo của luồng đó.
4. Giám khảo đối chiếu từng lỗi và đề xuất trước với bản mới, ghi rõ đã sửa, sửa một phần, còn lỗi hoặc chưa đủ bằng chứng. Nêu bằng chứng, lỗi mới, điểm mới và lý do thay đổi điểm. Đánh giá theo kết quả thực tế kể cả khi cách sửa khác đề xuất ban đầu.

Chỉ phân công người thay thế khi giám khảo cũ không còn khả dụng hoặc người dùng yêu cầu đổi. Khi đó, ghi rõ lý do và chuyển báo cáo, đề xuất cùng bằng chứng các vòng trước cho người thay thế.

Giao cho giám khảo:

> Dùng skill `impeccable`, chạy `critique` rồi `audit` trên giao diện này. Hãy khó tính: mặc định là chưa đạt cho đến khi có bằng chứng. Chấm theo thang 40 điểm của skill. Mỗi lỗi ghi mức P0–P3, ảnh hoặc vị trí cụ thể, ảnh hưởng tới người dùng và cách sửa. Với mỗi màn hình, trả lời: người dùng lần đầu có biết bấm gì tiếp theo không? Có icon nào không đoán được nghĩa? Có cặp màu nào thiếu tương phản (ghi tỉ lệ đo được)? Công cụ `detect.py` không đọc được mã Rust, nên hãy đánh giá bằng ảnh chụp và app đang chạy. Không sửa mã.

**Qua vòng khi:** từ 32/40 trở lên, không còn P0 hoặc P1. Nếu sau 3 vòng vẫn chưa đạt, dừng lại và cho tôi xem các lỗi còn lại. Bản React cũ từng được chấm 20/40.

## Khi nào hỏi tôi

Hỏi khi: một chức năng không thể giữ nguyên, cần đổi hành vi API hoặc schema, cần deploy hay ghi dữ liệu lên staging, cần cài phần mềm lên máy, hoặc sắp xóa client cũ. Các lựa chọn kỹ thuật khác thì tự quyết và ghi một dòng lý do.

## Báo cáo

Cuối mỗi giai đoạn, báo ngắn gọn bằng tiếng Việt: đã xong gì, bằng chứng (kết quả test, ảnh chụp), điểm giám khảo, và điều gì chưa làm hoặc chưa kiểm chứng. Không ghi "đạt" cho mục chưa chạy thử.

**Hoàn thành khi:** mọi dòng trong `docs/gpui-parity.md` đã đạt, mọi luồng qua vòng giám khảo, bộ cài đã thử thật, Worker vẫn qua bộ kiểm tra và codebase cũ đã được dọn.

## Phụ lục: nội dung `AGENTS.md`

Chép nguyên văn phần dưới đây:

````markdown
Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- No comment in the codebase.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.
````