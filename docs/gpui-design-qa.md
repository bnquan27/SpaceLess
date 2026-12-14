# Kiểm tra giao diện GPUI trên Windows

Ngày 12/12/2026. Hai màn hình phục vụ đánh giá thiết kế. Chỉ nhập dữ liệu mẫu. Bản này chưa gửi thông tin đăng nhập cho Worker. Tin nhắn, thành viên và trạng thái cuộc gọi trong chế độ xem trước chỉ nằm trong bộ nhớ của cửa sổ. Đóng cửa sổ để xóa.

## Chạy

Từ `desktop/` trong worktree riêng, chạy một trong các lệnh sau.

```powershell
cargo run --locked --bin spaceless
cargo run --locked --bin spaceless -- --chat
cargo run --locked --bin spaceless -- --chat --small --members --call --draft
```

`--small` mở 760 × 700, `--maximized` mở cửa sổ phóng to. Mặc định là 1100 × 790. Khi xem chat, dùng riêng từng tùy chọn `--empty`, `--loading`, `--error` để xem phòng trống, đang tải hoặc lỗi. `--call` mô phỏng cuộc gọi đang tắt micro.

## Ảnh và phím

Tính năng `qa` dùng bộ vẽ D3D11 của GPUI để xuất nội dung ứng dụng, không chụp màn hình nền hoặc cửa sổ khác. EXE tự đóng khi lưu xong. Không bật tính năng này trong bản phát hành.

```powershell
cargo build --locked --bin spaceless --features qa
$dir = New-Item -ItemType Directory -Force ..\docs\qa\gpui
$env:SPACELESS_SCREENSHOT = Join-Path $dir.FullName 'check.png'
$env:SPACELESS_QA_SCALE = '125'
$env:SPACELESS_QA_KEYS = 'enter'
Start-Process .\target\debug\spaceless.exe -ArgumentList '--chat --small --draft' -Wait -WindowStyle Normal
Remove-Item Env:SPACELESS_QA_KEYS, Env:SPACELESS_QA_SCALE, Env:SPACELESS_SCREENSHOT
```

Windows chạy ở 150%. Hai tỉ lệ còn lại dùng Window::set_scale_factor của GPUI sau khi tạo cửa sổ. Tệp .scale cạnh từng ảnh ghi tỉ lệ tại thời điểm vẽ. Mỗi hàng đã xuất ảnh riêng cho đăng nhập và chat ở cả hai cỡ. Chưa kiểm tra thay đổi DPI trên nhiều màn hình vật lý.

| Tỉ lệ | Cửa sổ nhỏ, pixel ảnh | Phóng to, pixel ảnh |
| --- | --- | --- |
| 100% mô phỏng | 760 × 700 | 1707 × 889 |
| 125% mô phỏng | 950 × 875 | 2133 × 1112 |
| 150% Windows | 1140 × 1050 | 2560 × 1334 |

Ảnh cục bộ trong `docs/qa/gpui/`, được git bỏ qua. `tab.png` cho thấy Tab từ tên sang mật khẩu. `send.png` cho thấy Enter gửi nháp vào cuối cuộc trò chuyện mẫu và ô nhập trống. `esc.png` cho thấy Esc đóng danh sách thành viên khi gọi, vẫn thấy mic và nút rời phòng. Thử phím dùng Window::dispatch_keystroke và sự kiện KeyUp, cách nhau một khung hình giữa các phím. Chưa xác nhận toàn bộ chuỗi Tab hoặc trình đọc màn hình.

`cargo test --locked --offline --features qa` qua 4/4, gồm tương phản, đối chiếu chuỗi nhập và hai bài thử nét vẽ.

## Đánh giá độc lập

Vòng 1 chấm 24/40. Hai lỗi P1 liên quan đến hội thoại bị thu hẹp khi đang gọi và cách xử lý bản nháp nếu tải phòng lỗi. Không phát hiện P0. Tỉ lệ đo từ ảnh là 17,93:1 cho chữ chính trên trắng, 6,54:1 cho chữ phụ trên nền danh mục, 3,90:1 cho viền nhập trên trắng, 5,11:1 cho icon gửi bất hoạt. Vạch đen cạnh phòng đã chọn có tương phản 13,97:1.

Đã thay danh sách phòng bằng danh sách thành viên dưới 940 px khi mở, giữ nguyên bề rộng chat, mic và nút rời. Đưa nút đóng về tiêu đề thành viên, ghi hành động mic, chỉ cách gửi ở phòng trống. Hiện lỗi cạnh cả hai trường đăng nhập. Đưa lý do chặn gửi và nút Thử lại đến gần nháp.

| Cửa sổ | SPACELESS_QA_KEYS | Ảnh cục bộ và quan sát |
| --- | --- | --- |
| `--small` | `tab tab tab tab enter` | login-btn.png hiện hai lỗi, focus ở tên |
| `--chat --small --error --draft` | `tab enter` hoặc `tab space` | retry-enter.png và retry-space.png giống nhau, hiện lại lịch sử và giữ nháp |
| `--chat --small --members --call --draft` | `escape` | esc.png hiện lại phòng, giữ nháp và trạng thái tắt micro |

Bài thử trước đây chỉ mô phỏng nhấn phím và gửi liên tiếp nhiều sự kiện trong cùng khung hình. Đã bổ sung thả phím để kiểm tra thao tác kích hoạt nút.

Vòng 2 chấm 25/40. Hai lỗi P1 liên quan đến mất focus khi mở danh sách thành viên bằng bàn phím và trạng thái micro bật ngoài dự kiến. Bản xem trước giờ báo trước sẽ vào phòng với mic tắt. Nút mở và đóng danh sách dùng chung focus. Khi rời cuộc gọi mẫu, focus về ô soạn. Các nút tài khoản hiện giới hạn bản mẫu ngay cạnh thao tác. Lỗi tải phòng và nút Tải lại tin nhắn ở cùng một hàng trên ô nhập, chỉ nói giữ nháp khi đã có chữ.

| Cửa sổ | SPACELESS_QA_KEYS | Ảnh cục bộ và quan sát |
| --- | --- | --- |
| `--chat --small` | `shift-tab enter` rồi thêm `escape` | mem-in.png và mem-out.png mở rồi đóng danh sách, focus về nút Thành viên |
| `--chat --small` | `tab tab tab tab enter` | voice-join.png cho thấy micro đang tắt |
| `--chat --small --call --draft` | `shift-tab enter` | voice-leave.png cho thấy rời phòng mẫu, vẫn giữ chữ và con trỏ |
| `--small` | `shift-tab enter` | signup-preview.png cho thấy thông báo ngay dưới Đăng ký |

Các tình huống thoại trong đánh giá giao diện không tạo phiên LiveKit. Việc thu phát dùng tín hiệu tổng hợp được thử riêng trong [bản kiểm chứng](gpui-probes.md).

## Xác nhận sau vòng 2

Trên EXE từ `59cf9fe`, đã thử lại thao tác bằng phím trong cửa sổ 760 × 700. Các tỉ lệ sau được mô phỏng bằng GPUI trên máy đang dùng Windows 150%.

| Tình huống | Tỉ lệ | Phím từ ô soạn | Kết quả |
| --- | --- | --- | --- |
| `--chat --small` | 100%, 125% | Shift+Tab, Enter, Esc | Đóng danh sách và trả focus về Thành viên. Ảnh `check-esc100.png` và `check-esc125.png`. |
| `--chat --small --call --draft` | 100% | Shift+Tab, Enter, Tab 5 lần, Enter | Vào lại Phòng chung với micro tắt, không mất nháp. Ảnh `check-rejoin.png`. |
| `--chat --small --error --draft` | 125% | Tab, Enter | Tải lại cuộc trò chuyện mẫu và trả con trỏ về cuối nháp. Ảnh `check-reload125.png`. |

Khi có nháp, nút gửi tham gia thứ tự Tab. Sau khi rời phòng cần thêm một lần Tab để tới Phòng chung so với lúc ô soạn trống.

## Kết quả vòng 3 ngày 12/12/2026

Giám khảo độc lập chấm **29/40** cho hai màn hình trên bản `59cf9fe`. Các vòng trước lần lượt 24/40 và 25/40. Cần ít nhất 32/40 và không còn P0, P1. Kết quả hiện tại có 0 P0, 1 P1, 4 P2 và 1 P3. Đã dừng tại giai đoạn 4 theo [yêu cầu](gpui-rewrite-prompt.md). Chưa nối luồng tài khoản và chưa nghiệm thu hành vi nào của giai đoạn 5.

| Mức | Vấn đề còn lại | Hướng sửa do giám khảo đề xuất | Ảnh trong docs/qa/gpui |
| --- | --- | --- | --- |
| P1 | Đăng nhập yêu cầu dữ liệu mẫu nhưng không cung cấp cách vào chat. Google, đăng ký và quên mật khẩu chỉ cho biết giới hạn sau khi chọn. | Thêm nút dùng tài khoản mẫu, báo trước những thao tác chưa dùng được. | login-small.png, signup-preview.png, j3g-google.png |
| P2 | Tab đến nút mắt làm sáng cả viền ô mật khẩu và nút mắt. | Chỉ làm nổi điểm focus và hiện gợi ý hành động. | j3g-hide.png |
| P2 | Mở danh sách thành viên ở cửa sổ hẹp làm mất tên nhóm và không rõ đang xem ai. | Giữ tên nhóm, ghi rõ phạm vi danh sách và cách trở về các phòng. | mem-in.png, chat-call.png |
| P2 | Icon micro mô tả trạng thái hiện tại nhưng nhãn nút mô tả hành động kế tiếp. | Đặt icon cạnh trạng thái, để lời gọi hành động riêng. | voice-join.png, j3g-open.png |
| P2 | Khi hiện lỗi hai trường, nút chính dịch 41 pixel ở 150%. | Neo biểu mẫu và chừa chỗ cho lỗi ngay từ đầu. | login-small.png, login-btn.png |
| P3 | Khi phóng to, tin cuối và ô nhập cách nhau hơn 300 pixel. | Giới hạn bề rộng cuộc trò chuyện và đưa ô soạn gần tin cuối. | j3g-max.png |

Trong mười tiêu chí, trợ giúp tại chỗ 2/4, chín tiêu chí còn lại 3/4. Audit riêng được 12/16 cho bốn nhóm quan sát được, chưa chấm hiệu năng. Các mẫu chữ và điều khiển được đo đều đủ tương phản. Chưa thử trình đọc màn hình, tên dài, chuột và dịch vụ thật trong vòng chấm này. Bộ công cụ cho HTML không áp dụng với EXE. Giám khảo đã đọc hai tài liệu thiết kế trực tiếp do launcher không ghi được cache.

Có thể chạy thẳng chat mẫu bằng `cargo run --locked --bin spaceless -- --chat` từ thư mục `desktop`. Đây là cách mở cho QA. Đến hết vòng 3, màn hình đăng nhập chưa dẫn tới chat.

## Vòng 4 theo yêu cầu tiếp tục

Bản `5b6c684` chạy trên Windows x64, với hai đường vào cùng một cuộc trò chuyện mẫu. Bấm “Dùng tài khoản mẫu” hoặc dùng tên `baoan` và mật khẩu `banmau`. Hai chuỗi này chỉ dùng trong bộ nhớ để thử giao diện. Nút “Thoát” trở về biểu mẫu trống.

| Tình huống | Cờ và phím QA | Ảnh cục bộ |
| --- | --- | --- |
| Vào thẳng chat | `--small`, Enter | r4-demo.png |
| Nhập tay | `--small`, `tab b a o a n tab b a n m a u enter` | r4-typed.png, SHA-256 giống r4-demo.png |
| Kiểm tra lỗi và focus | `--small`, `tab enter` hoặc `tab tab tab` | r4-error.png, r4-eye.png. Hai trường dùng lại dòng gợi ý để báo lỗi. |
| Thoát về đăng nhập | `--small`, `enter tab tab tab tab tab enter` | r4-return.png |
| Xem thành viên trong cuộc gọi | `--chat --small --members --call --draft` | r4-call.png. Giữ tên nhóm, nhãn phạm vi, nút trở về danh sách phòng. Icon micro nằm bên trạng thái. |
| Phóng to | `--chat --maximized` | r4-chat-max.png. Cột giữa rộng tối đa 904 px, tin cuối nằm ngay trên ô soạn. |

Đã chạy cả `cargo test --locked --offline` và cùng lệnh có `--features qa`. Mỗi cấu hình qua 4/4.

### Phán quyết vòng 4

Ngày 12/12/2026, giám khảo độc lập chấm **28/40**, còn 2 P1, 3 P2 và 1 P3. Chưa đạt ngưỡng 32/40 và không còn P0, P1. Phần audit quan sát được là 10/16 trên 4 nhóm, chưa chấm hiệu năng. Chưa chuyển sang giai đoạn 5. Bản mẫu chỉ dùng dữ liệu trong bộ nhớ.

Giám khảo đã xem 18 ảnh và thử thêm nhập sai, đổi phòng, thao tác khi gọi, tin dài và đăng xuất. Nút mẫu và đường tự nhập đều hoạt động. Khi báo lỗi, nút đăng nhập không dịch chuyển. Tên nhóm và trạng thái mic đã rõ hơn. Không phát hiện chữ thiếu tương phản trong các mẫu đo.

| Mức | Tình huống và ảnh cục bộ trong docs/qa/gpui | Hướng khắc phục |
| --- | --- | --- |
| P1 | Khi đang có nháp, chọn Thoát rồi vào lại làm mất nội dung mà không hỏi. So sánh judge4spbefore.png và judge4spafter.png. | Đổi nhãn thành Đăng xuất. Hỏi trước khi bỏ nháp của bất kỳ phòng nào và cho phép quay lại soạn. |
| P1 | Trong cuộc gọi có nháp, Tab sau Phòng chung tới Thoát rồi Thành viên trước khi tới mic. Xem judge4spca.png, judge4sptaborder.png và judge4spcallfocus.png. | Xếp mic và Rời phòng ngay sau Phòng chung, trước Đăng xuất. |
| P2 | Khi mở ứng dụng, Enter kích hoạt nút mẫu dù chưa thấy vòng focus. So sánh r4-login.png và r4-return.png. | Đảm bảo focus ban đầu dễ nhận biết. |
| P2 | Bảng thành viên ở cửa sổ rộng có nút đóng nằm riêng dưới tên nhóm. Xem judge4spwide.png. | Đặt nút đóng ngay cạnh tiêu đề danh sách và hiện nhãn khi focus. |
| P2 | Ô soạn một dòng che phần đầu tin dài. Xem judge4splong.png và judge4splongsend.png. | Tăng chiều cao theo nội dung đến 3–4 dòng rồi cuộn. |
| P3 | Vòng focus phòng được chọn có tương phản 2,80:1 với nền trong và 3,35:1 với nền ngoài. Xem judge4spfocus.png. | Làm đậm viền focus. Chưa kết luận vi phạm AA. |

Đã tái hiện lỗi mất nháp trong cửa sổ nhỏ bằng `--chat --small` với `SPACELESS_QA_KEYS` là `x i n space c h a o shift-tab shift-tab enter enter`. Ảnh sau khi vào lại giống hệt ảnh chat trống nháp ban đầu. Chuyển phòng trong cùng phiên vẫn giữ nháp.

Đã xuất lại 12 ảnh `matrix4-*.png`. Hai lượt 125% ban đầu bị Windows đưa về 150%, đã chụp lại và kiểm tra từng tệp .scale cùng kích thước ảnh. Commit `b794e35` thêm bước đối chiếu ngay trước khi ghi ảnh. Đã thử lại cỡ nhỏ 100%, 125% và phóng to 125%. Chưa đánh giá NVDA, thao tác chuột, tooltip, giảm chuyển động hay ghép dấu trong chính ô soạn của bản mẫu.

## Vòng 5

Ngày 12/12/2026, commit `87476d0`. Giữ xác nhận trong vùng hội thoại để người đang gọi luôn thấy nút micro và Rời phòng. Dùng Textarea của GPUI để tận dụng khả năng tự ngắt dòng và xử lý Enter của thư viện. Các ảnh dưới đây nằm trong `docs/qa/gpui/` trên máy thử. Chế độ QA nhận thêm phím `shift-enter`.

| Phép thử | Quan sát trên EXE |
| --- | --- |
| Đăng nhập | `r5-login.png` có viền quanh hành động mẫu ngay khi mở. `r5-bad.png` báo lỗi tại hai trường. `r5-typed.png` dùng tên và mật khẩu mẫu để vào chat. |
| Gõ `x i n space c h a o shift-tab shift-tab enter enter` trong `--chat --small` | `r5-return.png` giữ “xin chao” và đưa con trỏ về cuối nháp. |
| Gọi với nháp, chọn Đăng xuất | `r5-confirm.png` báo mất nháp và rời cuộc gọi, chọn sẵn Ở lại. Esc trả focus về Đăng xuất, vẫn có nháp và cuộc gọi trong `r5-esc.png`. Tab rồi Enter tại xác nhận mới trở về đăng nhập trong `r5-discard.png`. |
| Đổi phòng | `r5-other.png` ghi Nháp bên cạnh phòng cũ. `r5-two.png` báo tên cả hai phòng có nháp khi đăng xuất. |
| Tab từ ô soạn trong `--chat --small --call --draft` | `r5-tab5.png` đến `r5-tab8.png` lần lượt chọn Phòng chung, Bật micro, Rời phòng, Đăng xuất. |
| Soạn tin | `r5-wrap.png` tự ngắt dòng, vẫn hiện trọn tin mới nhất. `r5-sent.png` gửi hai dòng trong một tin bằng Shift+Enter rồi Enter. |
| Khi không tải được lịch sử | Enter giữ nguyên nháp trong `r5-error.png`. Tab, Enter để tải lại rồi Enter để gửi một lần trong `r5-retry.png`. |
| Danh sách thành viên | `r5-members.png` có đường về danh sách phòng. `r5-wide.png` có dấu đóng cùng hàng với tiêu đề. |

Đo trên `r5-group.png` tại x = 88, y từ 158 đến 162. Viền focus #7c7c7c đạt 3,25:1 trên #e3e3e3 và 3,90:1 trên #f7f7f7. Giá trị màu đầu vào của vòng focus là đen vì GPUI vẽ vòng này với độ trong suốt.

Đã đối chiếu kích thước và tệp .scale của 12 ảnh `matrix5-*.png`, gồm đăng nhập và chat đang gọi có nháp. Cửa sổ nhỏ lần lượt là 760 × 700, 950 × 875 và 1140 × 1050 pixel. Khi phóng to là 1707 × 889, 2133 × 1112 và 2560 × 1334 pixel. Windows đang ở 150%, hai tỉ lệ 100% và 125% đặt trong GPUI.

`cargo +stable fmt --check` và `git diff --check` không báo lỗi. Cả `cargo test --locked --offline` và biến thể `--features qa` qua 4/4 kiểm thử mỗi cấu hình. Các kiểm thử Rust này kiểm tra tương phản, văn bản và bảng trắng. Bằng chứng thao tác giao diện đến từ EXE riêng.

Thử thêm với `verify5-*.png`. Sau khi chọn Ở lại, trở về phòng ban đầu vẫn thấy nháp và dấu Nháp ở phòng thứ hai. Trong bước xác nhận vẫn bật được micro mẫu. Rời phòng thoại giữ bản nháp. Khi nhập sáu dòng từ a đến f, ô soạn hiển thị bốn dòng cuối và thanh cuộn, gửi xong thấy đủ sáu dòng trong một tin.

### Phán quyết vòng 5

Giám khảo độc lập chấm 26/40, audit 9/16 trên bốn chiều quan sát được. Chưa đạt. Cả hai lỗi P1 vòng 4 đã được kiểm tra lại. Vòng này bổ sung kiểm tra cây Windows UI Automation (UIA).

- P0. UIA chỉ thấy 9 nút và 1 ô nhập ở chat đang gọi có nháp. Thiếu sáu tin, tên, giờ và bốn thành viên khi mở danh sách.
- P1. UIA thiếu gợi ý và lỗi từng trường đăng nhập, giải thích lỗi tải tin và hậu quả đăng xuất.
- P1. Ở ô trống hoặc khi đang tải, lỗi tải, Enter chèn dòng mới. `before6-blocked-sent.png` tái hiện tin bị đổi nội dung sau khi tải lại.
- P2. Thanh cuộn ô soạn 11 dòng chỉ đạt 1,76:1 trong ảnh giám khảo.
- P3. Cùng thao tác hủy đăng xuất có hai nhãn Ở lại và Quay lại.

Chưa kiểm tra NVDA, IME trong ô soạn, rê chuột hay hiệu năng. Giám khảo dùng trực tiếp hướng dẫn critique và audit do trình khởi chạy không tạo được cache. Không chạy detector web.

## Vòng 6

Ngày 12/12/2026. Hai commit `fd4a6b8` và `0c76b58` sửa các lỗi phát hiện khi kiểm tra Enter và trợ năng. Giao diện vẫn chạy hoàn toàn bằng dữ liệu mẫu. Từ PowerShell 7.7 ở thư mục `desktop`, chạy lại bằng hai lệnh sau.

```powershell
cargo build --locked --offline --features qa --bin spaceless
.\verify-accessibility.ps1
```

Script chỉ đọc cây UIA của từng cửa sổ do nó mở, so sánh tên và loại điều khiển, rồi đóng cửa sổ đó. Khi có `SPACELESS_QA_KEYS` mà không đặt `SPACELESS_SCREENSHOT`, EXE có tính năng QA giữ cửa sổ mở sau khi gõ để UIA có thể kiểm tra.

| Phép kiểm | Kết quả |
| --- | --- |
| UIA đăng nhập và lỗi từng trường | 14 phần tử ở mỗi lượt. Tên truy cập ô nhập có kèm gợi ý hoặc cách sửa. |
| UIA chat gọi mẫu, có nháp | 28 phần tử. Có danh sách tin, cả sáu mục đúng tên, giờ và nội dung. Có trạng thái mic, nút Bật micro và Rời phòng. |
| UIA thành viên | 31 phần tử. Danh sách thành viên có đủ bốn tên. |
| UIA xác nhận đăng xuất | 20 phần tử. Windows đọc được hai hậu quả. Chỉ còn một nút Ở lại. |
| UIA lỗi tải và thử lại | Cảnh báo giữ nháp và nút Tải lại tin nhắn. Nhập `a b c enter enter x tab enter enter` gửi đúng một tin “abcx”. So sánh `before6-blocked-sent.png` với `r6-blocked-sent.png`. |
| UIA gửi nhiều dòng và đọc tin | Shift+Enter giữ ngắt dòng trong một tin. F6 rồi ↑ chuyển sang đọc tin và có gợi ý Esc. |

Cả 9 lượt kiểm tra UIA đều qua. Kiểm tra riêng trên EXE cho thấy F6 vào tin cuối, ↑ chọn tin liền trước, Home cuộn về đầu, End đi tới cuối và Esc trả focus về ô soạn. Xem `r6-focus.png`, `r6-home.png` và `r6-end.png`. Enter ở ô trống, khi đang tải và khi báo lỗi không thêm dòng. `r6-restore.png` cho thấy con trỏ nằm sau nháp mẫu khi tải lại.

GPUI chuyển tiếp thao tác Enter sau khi phát sự kiện gửi. Ô soạn giờ dừng chuyển tiếp thao tác này để tránh chèn thêm dòng. Trình xử lý gửi cũng bỏ qua lúc đang ghép chữ. Dùng thanh cuộn luôn hiện khi nội dung vượt bốn dòng để tránh mờ trong lúc đọc. Trên `r6-scroll.png`, x từ 677 đến 682 tại y = 620 có màu #818181, đạt 3,90:1 trên trắng.

Đã xuất 34 ảnh `r6-*.png`. Cả hai cấu hình Rust qua 4/4 kiểm thử mỗi cấu hình. Kiểm tra định dạng và khoảng trắng đều qua.

Đối chiếu 12 ảnh `matrix6-*.png` với tệp .scale cho hai màn hình ở cỡ nhỏ và phóng to. Kích thước trùng với vòng 5. Đã thử thêm UIA InvokePattern trên cùng một phiên mẫu, từ Dùng tài khoản mẫu đến Phòng chung, Bật micro, Tắt micro, Thành viên, Danh sách phòng, Rời phòng và Đăng xuất. Sau nút thứ tám, tìm lại được Dùng tài khoản mẫu. Chưa thử NVDA hoặc một bộ gõ thật trong ô soạn mới.

### Phán quyết vòng 6

Giám khảo độc lập chấm **31/40**, chưa đạt. Các phần audit quan sát được là trợ năng 2/4, màu 3/4, quy ước nền tảng 3/4 và thích ứng 3/4. Chưa chấm hiệu năng. Giám khảo thử bàn phím và xem ảnh, không kiểm tra lại UIA. Kết quả UIA ở trên do agent chính chạy.

- P1. Với tin 30 dòng tại 760 × 700, F6 đưa về đầu tin, sau đó ↓ và End không cho thấy dòng cuối. Đã tái hiện trong `before7-tall-end.png`.
- P2. Lịch sử thiếu chỉ báo vị trí, mốc Hôm nay có thể bị cắt khi cuộn. Xem `r6-wrap.png`, `r6-retry.png`.
- P3. Nhiều tin gửi liên tiếp lặp ảnh, tên và giờ, làm tin ngắn chiếm nhiều chỗ. Xem `r6-end.png`.

Không ghi nhận cặp chữ hay điều khiển chính nào dưới ngưỡng tương phản. Phần đánh giá không dùng detector web.

## Vòng 7

Ngày 12/12/2026. Commit `faafa19` cuộn trong tin dài trước khi chuyển tin, hỗ trợ PageUp và PageDown, ghim ngày, thêm vị trí đọc và gộp tiêu đề các tin liên tiếp cùng người gửi cùng mốc giờ.

- Trong `--chat --small`, gõ a, 28 dòng z, kết thúc bằng end và gửi. `r7-tall-start.png` hiển thị đầu tin sau F6. Cả `r7-tall-down.png`, `r7-page.png` và `r7-tall-end.png` đều thấy end. Khi thêm tin next, ↓ lần đầu hiện end, lần thứ hai tới next như trong `r7-tall-between.png` và `r7-tall-next.png`.
- `r7-grouped.png` hiển thị tin thứ 9 trong 10. UIA đọc được đủ bốn mục từ a đến d với tên và giờ, dòng trạng thái báo Tin 9/10 sau F6 rồi ↑. Trong thử nghiệm riêng gọi SetFocus trên tin c, UIA trả về cửa sổ và chưa xác nhận được HasKeyboardFocus trên mục tin. Chưa kiểm tra NVDA.
- Đã tạo 43 ảnh `r7-*.png` và kiểm tra 12 ảnh `matrix7-*.png` cùng kích thước và tỉ lệ như vòng 5. Kiểm thử UIA qua 9/9, kiểm thử Rust qua 4/4 ở cả hai cấu hình. Mốc 100% và 125% đặt trong GPUI, Windows ở 150%.

### Phán quyết vòng 7

Giám khảo độc lập chấm **29/40**, audit 10/16, chưa chấm hiệu năng. Chưa đạt. Không có P0 hoặc lỗi tương phản chữ và icon thiết yếu đã xác nhận.

- P1. Khi xác nhận đăng xuất, Tab vẫn tới phòng thoại và nút bật mic. Thử `--chat --small --draft` với Shift+Tab hai lần, Enter, Tab năm lần rồi Enter. `before8-confirm-nojoin.png` cho thấy cuộc gọi mới mở khi vẫn đang xác nhận.
- P1. Tên và giờ người gửi biến mất khi cuộn giữa nhóm dài. `before8-group-long.png` và `before8-group-bottom.png` tái hiện với 19 tin trong phòng trống.
- P2. Thanh cuộn hiện cả khi tải lỗi hoặc nội dung ngắn. Nháp 203 chữ liền lộ một phần dòng trước, xem `before8-word.png`.
- P3. Chưa gợi ý phím chuyển trang khi đọc tin.

## Vòng 8

Ngày 12/12/2026. Commit `55e9cf8` giữ tên và giờ người gửi khi cuộn, tách các thao tác gọi khỏi bước xác nhận đăng xuất và chỉ hiện thanh cuộn khi các tin thật sự vượt chiều cao khung.

| Tình huống | Kết quả trên EXE |
| --- | --- |
| 19 tin liên tiếp trong phòng trống | `r8-group-bottom.png` và `r8-group-long.png` giữ Bảo An và Vừa xong trong tiêu đề. Tin 18/19 có hướng dẫn phím chuyển trang. |
| Tin dài hơn khung | `r8-tall-between.png` thấy dòng end, tên người gửi và thời gian. ↓ tiếp tới tin thứ tám. |
| Đang xác nhận đăng xuất | Tab chỉ chuyển giữa Ở lại và nút xác nhận. `r8-confirm-boundary.png` chụp sau năm lần Tab. Lúc này Enter xác nhận bỏ nháp, không thể vào cuộc gọi mới. Esc trở về nút Đăng xuất. |
| Mic và rời phòng | `r8-mic-on.png` có nút tắt mic. Ctrl+Shift+M tắt mic và không cho bật lại trong bước xác nhận. Ctrl+Shift+L rời phòng. Xem `r8-mic-off.png`, `r8-mic-muted.png`, `r8-leave.png`. Không dùng thiết bị thật. |
| Vùng cuộn và ô soạn | `r8-error.png` và `r8-chat.png` không có thanh cuộn lịch sử dư. `r8-word.png` hiển thị bốn dòng trọn vẹn sau khi gõ 203 chữ w liền nhau. |

`desktop/verify-accessibility.ps1` qua 13/13 ca trên PowerShell 7.7. Bốn ca mới kiểm tra xác nhận đăng xuất, giữ tắt mic, tắt mic trong bước xác nhận và đọc tin 18/19. Chạy `cargo test --locked --offline` và thêm `--features qa` đều qua 4/4. `cargo +stable fmt --check` và `git diff --check` đều qua.

Đã xuất 50 ảnh `r8-*.png` và 12 ảnh `matrix8-*.png`. Hai màn hình đăng nhập và chat đều được kiểm tra ở cỡ 760 × 700 và phóng to. Kích thước và tệp .scale khớp với vòng 5. Windows ở 150%, 100% và 125% dùng tỉ lệ do GPUI đặt. Các ảnh thử nằm trong `docs/qa/gpui/` cục bộ, không đưa vào Git.

Thử bổ sung SetFocus qua UIA trên tin c của nhóm a, b, c, d. Từng tin đều có tên và được đánh dấu có thể nhận focus, nhưng FocusedElement vẫn trả về cửa sổ. Chưa xác nhận focus trực tiếp trên từng tin bằng cách gọi này.

### Phán quyết vòng 8

Giám khảo độc lập chấm **30/40**, audit 11/16 trên các phần quan sát được. Chưa đạt. Không phát hiện P0 hoặc lỗi tương phản ở các mẫu chữ, icon và viền đo được.

- P1. `--chat --small --call --draft`, Tab tám lần, Enter, Ctrl+Shift+L rồi Enter gửi nhầm nháp do rời cuộc gọi tự đóng bước xác nhận. Xem `before9-exit-leave.png` và `before9-exit-leave-enter.png`.
- P2. Rời thoại làm mất vị trí đọc. Tên ghim có lúc lặp hoặc là tên của tin đã khuất. Phím tắt tắt mic và rời phòng khó tìm trong khi gọi.
- P3. Viền dưới tin cuối đôi lúc nằm sát mép vùng đọc, xem `r8-tall-next.png`.

## Vòng 9

Ngày 12/12/2026. Commit `17231de` giữ bước xác nhận đăng xuất khi rời cuộc gọi và giữ vị trí đọc. Commit `4a1ace5` căn thẳng tên phòng và giữ tiêu đề phòng không nhảy khi tải. `c1-confirm.png` tái hiện đúng chuỗi phím P1 của vòng 8, nháp còn nguyên và không bị gửi.

`desktop/verify-accessibility.ps1` qua 17/17 ca. Kiểm thử Rust qua 4/4. Đã xuất 12 ảnh `c9m-*.png` ở cỡ 760 × 700 và phóng to, tỉ lệ 100%, 125% và 150%, kích thước khớp tệp .scale. Một ca UIA trượt một lần khi có nhiều cửa sổ thử mở cùng lúc, các lượt sau đều qua. Chưa rõ nguyên nhân chắc chắn.

### Phán quyết vòng 9

Giám khảo độc lập mới chấm **33/40**, không có P0 hoặc P1. **Đạt** ngưỡng 32/40. Phạm vi là màn hình đăng nhập và chat dùng dữ liệu mẫu. Cặp màu thấp nhất đo được là vòng focus trên phòng đang chọn, 3,25:1 so với ngưỡng 3:1.

| Lỗi | Xử lý |
| --- | --- |
| P2. Chữ nút phụ khoảng 12 px, quy chuẩn là 14 | Đã sửa cho màn hình chat |
| P2. Không báo thay đổi trạng thái cho trình đọc màn hình | Trạng thái mic, đang tải và lỗi tải dùng `LiveRegion` của gpui-component. Chưa nghe bằng Narrator |
| P2. Không thấy ai đang ở phòng thoại | Chưa sửa. Làm cùng dữ liệu thật ở luồng thoại |
| P3. Tải, trống và lỗi nằm ba chỗ, chữ đang tải lặp lại | Đã gộp vào giữa vùng hội thoại, thêm vòng quay khi tải |
| P3. Vị trí tin trong UIA lệch một, thiếu tổng số | Đã sửa, UIA đọc 1–6 trên 6 |
| P3. Thiếu tiêu đề trong cây trợ năng, danh sách thành viên lẫn nút | Đã sửa |
| P3. Nút Ở lại nhỏ, câu thừa khi xác nhận, lề thanh bên lệch, thiếu gợi ý Home/End | Đã sửa |
| P3. Lỗi nhập sai, vòng focus nút mẫu, tên gọi bản xem trước | Thay bằng màn hình đăng nhập thật |

Ảnh sau khi sửa là `c10-*.png`. Giám khảo chưa chấm lại các thay đổi sau vòng 9.

## Luồng tài khoản

### Vòng 1

Giám khảo độc lập chấm **27/40**, 0 P0, 2 P1. Chưa đạt.

| Lỗi | Xử lý |
| --- | --- |
| P1. Lỗi đăng ký không cho biết ô sai | Kiểm tra tên đăng nhập và số điện thoại tại ô theo đúng quy tắc máy chủ. Trùng tài khoản đánh dấu cả tên và email vì API không nói rõ trường nào. Không đổi API |
| P1. Trình đọc màn hình không có yêu cầu mật khẩu | Đưa yêu cầu vào tên ô, phần còn thiếu dùng LiveRegion. UIA đọc được cả hai |
| P2. Liên kết hết hạn là ngõ cụt | Thay bằng nút Yêu cầu email mới |
| P2. Lỗi đổi và đặt mật khẩu xa ô sai | Lỗi nằm dưới từng ô, lỗi chung nằm trong khung trên cùng |
| P2. Thứ tự Tab trái thứ tự đọc | Một thứ tự từ trên xuống cho mọi màn hình |
| P2. Lỗi ngày sinh sai nguyên nhân | Ngày đúng mẫu nhưng không tồn tại có câu riêng |
| P2. Nút Tạo tài khoản bị cắt khi có thông báo | Bớt một hàng ô. Ở 1100 × 790 nút hiện đủ |
| P2. Nhận số điện thoại quá ngắn, tuổi nhỏ | Giữ nguyên. Đây là quy tắc của máy chủ và bản cũ |
| P3 | Đã sửa Esc, tên nút quay lại, dòng Google thừa, gạch chân liên kết và nhãn xê dịch. Chưa sửa vòng focus ở màn mất kết nối và việc gõ lại mật khẩu sau đăng ký |

`desktop/verify-accessibility.ps1` qua 24/24 ca, kiểm thử Rust qua 32/32.

### Vòng 2

Giám khảo độc lập chấm **31/40**, 0 P0, 1 P1. Chưa đạt. Còn một vòng.

| Lỗi | Trạng thái |
| --- | --- |
| P1. Hết phiên ở Đổi mật khẩu nhưng không có nút đăng nhập | Đã sửa: về Đăng nhập kèm lý do. Đã thử trên app bằng cách thu hồi phiên thật |
| P2. Esc đăng xuất ngầm khi mở liên kết đặt lại lúc đang đăng nhập | Đã sửa: Esc hoặc Hủy trở lại trang đang dùng |
| P2. Thứ tự Tab sai | Đã sửa: bỏ mọi `tab_index` vì `Input` của thư viện không dùng giá trị này, Tab đi theo thứ tự trên màn |
| P2. Không có vòng focus ở màn mất kết nối | Đã sửa: luôn viền nút Thử lại khi app đặt focus |
| P2. Esc ở Đổi mật khẩu bỏ qua bước đóng thông báo | Đã sửa, khung có thêm nút × |
| P2. Nút phụ khi chờ quá mờ | Đã sửa: dùng chung #595959 |
| P3 | Đã sửa liên kết sai dạng, điền lại tên sau hết phiên, nút Gửi lại email, gợi ý mật khẩu mạnh hơn, kiểu nút quay lại, câu báo sai mật khẩu, khoảng cách và vùng đọc thông báo. Chưa làm: hủy yêu cầu đang chờ |

`desktop/verify-accessibility.ps1` qua 24/24 ca, kiểm thử Rust qua 35/35.

### Vòng 3

31/40, không có P0, còn 1 P1. **Chưa đạt sau 3 vòng**, dừng sửa luồng này và chờ chủ dự án quyết định.

| Lỗi | Vị trí | Hướng sửa |
| --- | --- | --- |
| P1. Mở lại app phải đăng nhập từ đầu | Bản cũ cũng vậy, xem `docs/desktop-release.md` | Lưu phiên bằng kho bảo mật của Windows, hoặc chỉ nhớ tên đăng nhập |
| P2. Lỗi mạng khi đăng nhập hiện rồi bị màn mất kết nối thay chỗ | `account.rs`, `signed_in` gọi thêm `check()` | Giữ biểu mẫu và thông báo, xóa thông báo khi nối lại |
| P2. Không hủy được yêu cầu đang chờ, kẹt tới 20 giây | `net.rs` | Nút Hủy và Esc khi đang chờ |
| P3 | Chờ kết nối 4 giây quá ngắn, không tự nối lại, gợi ý độ mạnh sai khi đã có chữ thường, lỗi chỉ hiện sau khi gửi, số điện thoại không có gợi ý, vòng focus sát dòng lỗi, hai kiểu vòng focus, màn chờ và màn lỗi lệch lề, lỗi khôi phục không chỉ bước tiếp, phải gõ lại mật khẩu sau đăng ký | |

Tương phản thấp nhất trong các cặp phải đạt là viền ô nhập 3,90:1 (ngưỡng 3:1). Chữ thấp nhất 6,86:1.

### Kiểm tra lại sau vòng 3, ngày 12/12/2026

Đã kiểm tra lỗi P1 bằng kho thông tin xác thực Windows dành riêng cho tài khoản QA. Lần mở thứ hai vào đúng không gian mà không gửi lại mật khẩu. Khi thu hồi phiên giữa lúc tải tin, app hiện tên đăng nhập và chuyển focus tới ô mật khẩu trống. Lần mở kế tiếp trở về biểu mẫu trống. Xem mục 010, 019 và 020 trong [bảng đối chiếu](gpui-parity.md).

### Vòng 1 sau khi tiếp tục, ngày 12/12/2026

Giám khảo độc lập chấm 28/40, không có P0, hai P1, bốn P2 và một P3. Đánh giá dựa trên 15 ảnh, chưa thao tác trực tiếp. Ảnh r-unknown được chụp trước khi bỏ nút dán liên kết. Viền ô nhập đo được 3,90:1 và chữ phụ trên trắng 7,00:1.

| Mức | Phát hiện và xử lý |
| --- | --- |
| P1 | Sau yêu cầu khôi phục, nút gửi lại dễ khiến người dùng gửi lặp. Đã thay bằng màn kiểm tra hộp thư, giữ cửa sổ mở, xem thư rác rồi kiểm tra lại địa chỉ nếu chưa nhận thư. Kiểm tra tại `v-inbox.png`, `v-reset.png`. |
| P1 | Tổng quan hướng dẫn kết bạn nhưng thiếu nút tìm người. Đã thêm nút Tìm bạn, mở đúng hồ sơ và gửi lời mời. Đã thử bằng bàn phím với hai tài khoản cục bộ, xem mục 056 và 057. |
| P2 | Ẩn nút Hủy đã bị vô hiệu hóa khi đang lưu mật khẩu. Bổ sung ví dụ tên và số điện thoại. Nhãn hiện mật khẩu nói rõ số ô sẽ hiện. Thay nút yêu cầu email mới bằng hướng dẫn nhập email để nhận liên kết mới. |
| P3 | Thống nhất câu báo thiếu trường mật khẩu và nhập lại mật khẩu. Xem `v-empty.png`, `v-register.png`, `v-spent.png`. |

### Vòng 2 sau khi tiếp tục, ngày 12/12/2026

Giám khảo chấm **30/40**, không có P0 hoặc P1, còn 5 P2 và 1 P3. Đã chuyển lời mời đang chờ từ thông báo che tiêu đề kênh sang danh sách trong Tổng quan, hiện mã số trên hồ sơ, bỏ thanh cuộn của danh sách kênh trống, phân biệt ví dụ với giá trị đã nhập và thêm mô tả trạng thái tài khoản. Khi độ trễ tính bằng mili giây bị làm tròn xuống 0, ứng dụng hiện dưới 1 ms. Đã bỏ câu lặp ở ô xác nhận mật khẩu và giảm độ đậm của viền ô trống.

### Vòng 3 sau khi tiếp tục, ngày 12/12/2026

**Dừng ở 30/40.** Ba vòng lần lượt đạt 28, 30 và 30 trên 40. Ngưỡng là 32 và không còn P0 hoặc P1. Giám khảo mới xem 19 ảnh, thử trực tiếp bằng Windows UI Automation ở 150%. Tab đi qua 7 ô đăng ký theo hàng, Enter mở đăng ký và Esc về tên đăng nhập. Không phát hiện P0 hoặc P1. Chưa thử NVDA, tương phản cao và hiệu năng trong vòng chấm này.

| Mức | Ảnh | Vấn đề còn lại |
| --- | --- | --- |
| P2 | x-search, x-wrong, x-person | Dấu chấm cuối ví dụ có thể là một phần tên. Cần làm rõ @ là tùy chọn và cho sao chép tên đăng nhập trên hồ sơ. |
| P2 | v-inbox | Chưa thấy địa chỉ nhận đã che bớt. Nút kiểm tra lại địa chỉ lấn át hướng dẫn mở hộp thư trên máy này. |
| P2 | x-empty, x-register | Bảy lỗi cùng lúc thay mất hướng dẫn định dạng khi sửa tên và điện thoại. |
| P2 | x-home, x-tab, x-sent | Chấm trạng thái và biểu tượng Wi-Fi khó hiểu nếu chỉ nhìn. Đã có chú thích khi rê và nhãn trợ năng, cần làm rõ độ trễ đến máy chủ. |
| P3 | x-sent | Nút “Xem” chưa nói rõ mở hồ sơ hoặc lời mời. |

Chữ chính trên trắng đạt 17,93:1, chữ phụ 7,00:1, viền ô 3,90:1 và vòng focus trên trắng 3,95:1. Vạch trống của thang mật khẩu chỉ đạt 1,35:1 nhưng đã có chữ “Chưa nhập”. Giám khảo không kết luận đây là lỗi.

## Luồng khung chính và kênh

Đã chạy trên Worker cục bộ bằng hai tài khoản, trạng thái từng dòng nằm trong [bảng đối chiếu](gpui-parity.md). Ba giám khảo độc lập, mỗi người chỉ nhận ảnh và app đang chạy.

| Vòng | Điểm | P0 | P1 | P2 | P3 |
| --- | --- | --- | --- | --- | --- |
| 1 | 27/40 | 0 | 3 | 7 | 10 |
| 2 | 27/40 | 0 | 2 | 7 | 10 |
| 3 | 30/40 | 0 | 1 | 6 | 11 |

**Chưa qua vòng.** Hết ba vòng nên dừng chấm. Các lỗi sửa sau vòng 3 chưa được giám khảo nào chấm lại.

### Đã sửa sau vòng 2, `c905348`

Chủ kênh rời kênh được dẫn sang chọn chủ mới. Tab đóng menu. Cài đặt chưa lưu được báo lại. Người mới có lối bắt đầu với kênh. Mạng chậm có chữ kèm theo.

### Đã sửa sau vòng 3, `214a810`

- P1: hàng nút của hộp Tạo phòng và Sửa phòng luôn nằm trong hộp, chỉ phần giữa cuộn. Đã thử ở 760×700 khi cảnh báo hiện ra (`u-private.png`, `u-far.png`, `u-sure.png`).
- P2: dòng đang chọn trong menu có vạch đen (`u-menu.png`). Người được đổi vai trò nhận thông báo (`u-role.png`). Ô tên báo khi đủ 100 ký tự. Mở hộp sửa tên thì tên cũ được chọn sẵn. Thẻ Thành viên có ô lọc (`u-filtered.png`). Hồ sơ đọc được các kênh chung.
- P3: Tổng quan giữ đủ kênh và đưa kênh mới mở lên đầu. Xóa kênh không phân biệt hoa thường. Ô liên kết trống, hộp Thông báo trống và câu xóa danh mục trống nói đúng việc.

### Còn lại

- P2: cửa sổ hộp thoại và chú giải của thư viện không có tên trong cây trợ năng.
- P3: "Mở chung" đọc như động từ, chữ tắt của kênh có thể khó nghe, tên dài bị cắt trên thanh trái, xóa xong thì focus về đầu trang, Esc bỏ biểu mẫu không hỏi, hộp Tạo phòng che một phần băng mất kết nối ở cửa sổ nhỏ, "(bạn)" bị cắt trong bảng thành viên, chấm trực tuyến của mình vẫn đen khi mất kết nối.

## Luồng tin nhắn

Vòng 1 chấm **27/40**, chưa đạt: P0 0, P1 3, P2 11, P3 7 nhóm.

Đã sửa sau vòng 1: mở phòng có tin chưa đọc thì dừng ở vạch "Tin chưa đọc" và giữ số chưa đọc; thông báo, trích dẫn và kết quả tìm kiếm đưa tới đúng tin; tin gửi lỗi còn sau khi mở lại app và có "Gửi lại"; không gửi được dấu định dạng rỗng; danh sách ngắn nằm sát ô soạn; dải ngày giờ không lặp; PageUp từ cuối trang đi được lên trên.

Ngày 13/12/2026 đã thử rê lên biểu cảm trên bản GPUI với Worker cục bộ ở 760×700 (`vm-hover.png`). Chú giải lấy tối đa ba tên theo emoji đang xem. Vẫn mở được danh sách đầy đủ qua menu. Bản `35f4f0f` hiện tên bên cạnh biểu cảm (`zn-hover.png`).

Vòng 2 ngày 13/12/2026 được **26/40** với 0 P0, 3 P1, 6 P2 và 1 P3. Ba lỗi P1 là khó nhận biết kết quả đang chọn, thông báo đè tên và giờ, cùng phạm vi xóa chưa rõ.

Sau vòng 2, Ctrl+F hiện vị trí, số thứ tự tin và vạch chọn. Thông báo nằm dưới trình soạn. Nút “Xóa với mọi người” nói rõ hậu quả, Hủy nhận focus trước. Bảng emoji có 32 lựa chọn phía dưới nháp. Xem `mn-search.png`, `mn-edit.png`, `mn-confirm.png`, `mn-hover.png`, `mn-emoji.png`. Khi soạn vẫn hiện dấu định dạng.

Vòng 3 ngày 13/12/2026 được **26/40** với 0 P0, 2 P1, 7 P2 và 1 P3. Dừng theo ngưỡng của prompt. Giám khảo đọc ảnh và tài liệu Impeccable trực tiếp do thiếu engine. Chưa kiểm tra lại với trình đọc màn hình.

- P1 ở `mn-confirm.png`. Dù hiện #7 và trích nội dung, các tin giống nhau vẫn khó phân biệt khi hộp thoại che hàng đang chọn. Cần tên phòng, tin liền kề và giữ dấu chọn.
- P1 ở `m3-files.png`. Ảnh từ lượt trước. Mã hiện tại vẫn cho phép nhóm tự tạo chứa cả phòng thoại và phòng chữ. Cần thêm nhãn “Thoại” để tránh vào nhầm, giữ cách sắp xếp của chủ kênh.
- P2 gồm menu hẹp che thanh cuộc gọi, Trả lời khó tìm, thiếu tên phòng khi bị ngắt, không có lối quay lại danh sách tìm, trạng thái đã đọc trong thông báo khó phân biệt, lỗi xem trước liên kết thiếu hướng dẫn và hàng đầu bị cắt khi đổi chiều cao ô soạn.
- P3 cần kiểm tra chú giải và tên trợ năng của nút mã nội tuyến.

## Thoại, camera và chat trong phòng thoại

Vòng 1 ngày 13/12/2026 được **24/40** với 0 P0, 3 P1, 6 P2 và 1 P3. Đã đưa chữ “Bạn” lên trước tên, tách nhãn đang nói, phân biệt mic và loa, hướng dẫn phiên chỉ đọc và ghi rõ đích khi chuyển phòng.

Vòng 2 được **27/40** với 0 P0, 2 P1, 5 P2 và 1 P3. Ở 760 × 700, nút rời nằm sát bên dưới camera. Khi một người rời phòng, ô video có thể đen và danh sách bên trái cập nhật chậm. Chữ chính đạt 17,93:1 trên nền trắng, chữ phụ 7:1. Nền nút chat đang mở chỉ đạt 1,48:1 so với nền trang.

Bản `35f4f0f` đổi vị trí camera và loa, bỏ nền đen nút rời và tăng khoảng cách. Danh sách trong kênh đối chiếu người còn kết nối LiveKit. Ô video báo đang chờ hình trước khung đầu tiên, giữ tỉ lệ video. Nhãn chat thay đổi khi mở, thêm hướng dẫn Enter và trạng thái chỉ đọc. Xem `ly1-video.png`, `ly1-chat.png`, `ly-alone.png`, `zn-quiet.png`.

Vòng 3 ngày 13/12/2026 được **27/40** với 0 P0, 1 P1 cần xác minh, 5 P2 và 2 P3. Dừng theo yêu cầu sau ba vòng. Giám khảo đối chiếu 18 ảnh với hướng dẫn Impeccable, chưa thử UI Automation, DPI cao hoặc thiết bị thật.

- P1 cần xác minh trạng thái camera khi chuyển sang phòng chữ. Ảnh `zn-chat.png` dùng camera tắt. Ảnh cũ `vs-small-bar.png` có hình thu nhỏ, chưa chứng minh bản hiện tại đủ rõ khi đang phát và có thể tắt ngay ở thanh gọi.
- P2 gồm thiếu thông báo khi còn một mình, tin phòng thoại thiếu giờ, nhãn phủ hình ở cửa sổ hẹp, nút về cuộc gọi kém nổi bật hơn nút rời và chat chỉ đọc hiện thanh cuộn dù trống.
- P3 gồm chấm trạng thái và biểu tượng mã khó hiểu, vòng focus của Đóng chat đạt 2,66:1 ở mép trong và 3,95:1 ở mép ngoài.

### Kiểm chứng ngày 13/12/2026

- 76 kiểm thử ứng dụng và 3 kiểm thử chương trình thử nghiệm đều qua với `cargo test --locked --offline --features qa`. `cargo check --locked --offline --bin spaceless` qua, có cảnh báo cũ về rustls ring.
- Worker cục bộ ở 760 × 700 và 1100 × 790. Sau khi xóa phòng thoại, số phiên giảm từ 1 xuống 0, phòng chữ vẫn mở và nháp còn nguyên. Đã thử Esc khi sửa, tìm và xóa đúng tin #7.
- LiveKit staging dùng hai tiến trình GPUI độc lập với thiết bị tổng hợp. Lượt `lw` bị ngắt sớm phía A, có nút Tham gia lại (`lw0-button.png`). Chưa biết nguyên nhân. Lượt `ly` cùng bản build thành công. Cả hai ACTIVE, có track mic và camera. A nhận 221 cửa sổ 50 ms ở 660 Hz, B nhận 328 ở 440 Hz. B nhận tin cũ trước khi gửi trả lời (`ly0-chat.png`, `ly-late.png`, `ly1-chat.png`). Sau khi B rời, A thấy một người ở cả hai danh sách (`ly-alone.png`).
- Cả hai lượt đều đóng hai app với mã 0, không còn phiên, phòng LiveKit hoặc tài khoản thử. Không dùng thiết bị cá nhân. Chưa kiểm chứng trên hai máy vật lý.

## Vòng 4 theo yêu cầu của chủ dự án ngày 13/12/2026

Bản `6f9fbb6` đã qua 78 kiểm thử ứng dụng và 3 kiểm thử chương trình thử nghiệm với `cargo test --offline --locked --features qa`. Bản chạy thường qua `cargo check --offline --locked --bin spaceless`. Còn cảnh báo cũ về rustls ring.

- Worker cục bộ ở 760 × 700 và 1100 × 790. Trong danh mục Học tập, Hoithoai có nhãn Thoại. Gõ không dấu, chọn tin #7 trong bốn kết quả giống nhau, hủy sửa và quay lại Ctrl+F vẫn chọn 2/4. Xóa có tên phòng, thời gian, tin #6 ngay trước và tin #7 cần xóa. Bản nháp giữ nguyên. Xem `mc4-search2.png`, `mc4-confirm.png`, `mw4-confirm.png`, `mc4-hover.png`.
- Cuộc gọi cục bộ với camera tổng hợp. Chuyển sang phòng chữ, dùng Tab và Enter để tắt camera ngay trên thanh gọi. Hình thu nhỏ biến mất và số phiên vẫn là 1. Xóa phòng thoại, số phiên về 0. Xem `cc4-stop.png`, `cc4-hover.png`, `cc4-after.png`.
- LiveKit staging với hai tiến trình GPUI. Hai phía ACTIVE và phát track camera và mic tổng hợp. A nhận 207 cửa sổ 50 ms ở 660 Hz, B nhận 328 ở 440 Hz. B thấy tin cũ trước khi gửi trả lời. Trạng thái “Chỉ có bạn trong phòng” hiện khi B rời. Cả hai thoát với mã 0, không còn phiên, phòng hay tài khoản thử. Xem `lk4-late.png`, `lk41-chat.png`, `lk4-echo.png`, `lk4-alone.png`.
- Giờ của tin trực tiếp lấy theo đồng hồ máy lúc gửi hoặc nhận. Tin từ lịch sử không kèm thời gian gốc nên dùng nhãn riêng. Giữ nguyên giao thức và giới hạn 100 tin.

### Kết quả chấm độc lập vòng 4

Hai giám khảo mới đọc tài liệu Impeccable và đo trực tiếp trên 21 ảnh mỗi luồng do launcher thiếu engine. Chưa kiểm tra UI Automation, DPI cao hoặc hiệu năng. Điểm dưới ngưỡng 32/40 và còn P1 ở cả hai luồng.

| Luồng | Điểm | P0 | P1 | P2 | P3 |
| --- | --- | --- | --- | --- | --- |
| Tin nhắn | 30/40 | 0 | 1 | 5 | 1 |
| Thoại và camera | 26/40 | 0 | 2 | 5 | 1 |

- Tin nhắn P1. Khi cuộn, phản ứng 👍 của tin đã khuất vẫn hiện ngay trên tin kế tiếp (`mc4-chat.png`, `mc4-found.png`, đối chiếu `mw4-chat.png`). Có thể nhầm phản ứng thuộc tin nào.
- Tin nhắn P2. Kết quả trùng thiếu trích đoạn lân cận, nền chọn chữ chỉ đạt 1,28:1 trên trắng, hướng dẫn xuống dòng và menu che vùng soạn, biểu tượng cần xác minh tên trợ năng, chưa nêu rõ cách tìm chủ kênh. P3 nên ưu tiên nội dung cần xóa trước trích dẫn.
- Thoại P1. Sau khi tắt camera, Rời phòng chiếm chỗ nút vừa bấm (`cc4-stop.png`, `cc4-hover.png`). Chưa thử nhấp đúp. Cần giữ vị trí các nút cố định và cho bật lại camera.
- Thoại P1. Người vào sau đọc được lịch sử nhưng ô soạn chưa giải thích điều đó (`lk40-chat.png`, `lk4-late.png`). Đây là rủi ro hiểu nhầm phạm vi người đọc, chưa thấy truy cập trái phép.
- Thoại P2. Thiếu giờ gửi gốc của lịch sử, hình nhỏ khi mở chat, khó phân biệt viền mic với focus, thiếu đường sang phòng chữ trong chế độ chỉ đọc, tương phản mép trong focus 2,66:1. P3 chấm trạng thái đè chữ trên avatar nhỏ.

Dừng tại vòng 4 theo phạm vi được cho phép.

## Vòng 5 theo yêu cầu của chủ dự án ngày 13/12/2026

Bản `6f15254` qua 79 kiểm thử ứng dụng và 3 kiểm thử chương trình thử nghiệm. Cargo check bản thường qua với cảnh báo rustls ring cũ. Hai giám khảo độc lập dùng hướng dẫn Impeccable trực tiếp do thiếu engine. Chấm trên ảnh, chưa đo hiệu năng hay kiểm tra UI Automation.

- Thoại **31/40**, không phát hiện P0 hoặc P1. Kiểm tra Worker cục bộ cho thấy nút camera giữ nguyên vị trí và focus khi dùng Enter tắt, bật, tắt, không rời cuộc gọi (`cr5-stop.png`, `cr5-off.png`, `cr5-again.png`). Còn hình nhỏ khi mở chat, thiếu giờ gốc trong lịch sử, thiếu lối sang phòng chữ khi chỉ đọc, hướng dẫn tìm chủ kênh và trạng thái camera khi chuyển phòng chưa rõ. Cần kiểm tra viền focus và tên trợ năng.
- LiveKit staging dùng hai tiến trình GPUI với mic và camera tổng hợp. Cả hai ACTIVE. A nhận 214 cửa sổ 50 ms ở 660 Hz, B nhận 328 ở 440 Hz. Người vào sau đọc được tin cũ và thấy cảnh báo về 100 tin gần nhất (`rk5-late.png`). Hai ứng dụng thoát mã 0. Không còn phiên, phòng hoặc tài khoản thử.
- Tin nhắn **27/40**, không có P0, còn một P1. Thanh ghim trích đúng tin có biểu cảm ở đầu vùng cuộn nhưng thay mất ngày giờ và vẫn chỉ tin đó khi người dùng chọn tin khác (`mr5-found.png`, `mr5-after.png`). Cần tách ngữ cảnh biểu cảm khỏi thanh ghim. Còn nền chọn truy vấn 1,28:1, menu che ô soạn, hướng dẫn phím quá ngắn, kết quả trùng thiếu ngữ cảnh, thông báo chưa rõ thao tác và thiếu mã tin sau xóa.
- Chưa đạt ngưỡng 32/40. Dừng sau vòng 5.

## Vòng 6 sau khi mở lại mục tiêu ngày 13/12/2026

Bản `3b2aadf` đưa trích đoạn về cạnh biểu cảm, khôi phục ngày giờ trên thanh ghim, ghi số tin đã xóa và thêm nút sang phòng chữ từ chat chỉ đọc. Hộp chuyển phòng nói rõ trạng thái camera và mic.

- 79 kiểm thử ứng dụng và 3 kiểm thử chương trình thử nghiệm qua. Cargo check bản thường qua, còn cảnh báo rustls ring. Worker cục bộ ở 760 × 700 và 1100 × 790. LiveKit staging với hai ứng dụng, thiết bị tổng hợp, cả hai ACTIVE với camera và mic. A nhận 214 cửa sổ 50 ms ở 660 Hz, B nhận 323 ở 440 Hz. Hai ứng dụng thoát mã 0, không còn phòng, phiên hay tài khoản thử.
- Tin nhắn **26/40** qua 17 ảnh. P1 ở `mr6-edit.png` do viền tin đang sửa giống viền focus của ô soạn. P2 gồm biểu cảm cắt một phần khi cuộn, menu che ô soạn, kết quả trùng và trạng thái hộp thư. P3 là biểu tượng khó đoán.
- Thoại **28/40** qua 15 ảnh. P1 ở `rk61-chat.png` do video bị thu nhỏ và nhãn che hình. P2 gồm giờ lịch sử, đường mời bạn, liên hệ chủ kênh và nút gửi khi trống. P3 thiếu xác nhận đã rời. Nút mở phòng chữ và trạng thái khi chuyển đã rõ ở `vq6-quiet.png`, `vq6-switch.png`.
- Cả hai giám khảo không thấy P0. Chưa kiểm tra UI Automation, hiệu năng và DPI cao. Dừng dưới ngưỡng 32/40.

## Vòng 7 đến 9 ngày 13/12/2026

Mỗi vòng có hai giám khảo độc lập chấm qua ảnh GPUI theo Impeccable. Chưa xác minh UI Automation, hiệu năng, DPI cao hay thiết bị vật lý. Không có P0 được ghi nhận.

| Vòng | Bản | Tin nhắn | Thoại | P1 sau chấm |
| --- | --- | --- | --- | --- |
| 7 | `04c1630` | 24/40 | 27/40 | Kết quả trùng thiếu ngữ cảnh và cụm điều khiển dịch khi mở chat |
| 8 | `8560c27` | 26/40 | 25/40 | Hướng dẫn Enter mâu thuẫn, menu xa nút, thiếu đường tới chủ kênh và giờ tin lịch sử |
| 9 | `fb3c49f` | 26/40 | 27/40 | Thông báo khi mất phòng chưa rõ ở cả hai luồng và thao tác sửa/xóa khó tìm |

- Vòng 7 dùng nền và vạch trái đánh dấu tin gốc, chỉ giữ viền focus ở ô sửa có nút Lưu (`mr7-edit.png`). Thu danh sách phòng khi mở chat hẹp để hai video đạt 320 × 180, tên và trạng thái ở dưới hình (`rv7-late.png`).
- Vòng 8 giữ nguyên vị trí điều khiển, phân biệt tin trùng bằng đoạn liền trước (`rv8-late.png`, `mr8-search.png`).
- Vòng 9 tách lời nhắc Enter theo focus, chuyển menu sang bên phải và thêm nút mở hồ sơ chủ kênh nếu có dữ liệu. Tin mới dùng trường tùy chọn sent_at theo đồng hồ máy gửi. Kiểm thử Rust đọc được lịch sử cũ thiếu trường này. Chưa kiểm tra với client Tauri chạy cùng.
- Worker cục bộ thử ở 760 × 700 và 1100 × 790. Khi xóa phòng, phiên giảm từ 1 xuống 0 và nháp còn nguyên (`mr9-after.png`). Chưa đo lúc thiết bị thực sự ngừng thu. LiveKit staging hai tiến trình với mic và camera tổng hợp, cả hai ACTIVE. Vòng 9 A nhận 208 cửa sổ 50 ms ở 660 Hz, B nhận 321 ở 440 Hz. Người vào sau thấy ngày giờ tin cũ (`rv9-late.png`). Tất cả lượt staging đều kết thúc với 0 phiên, 0 phòng thử và 0 tài khoản thử còn lại.
- 79 kiểm thử ứng dụng và 3 kiểm thử chương trình thử nghiệm qua. Cargo check bản thường qua với cảnh báo rustls ring. Còn vấn đề menu che nội dung, biểu cảm bị cắt khi cuộn, nhận biết tin chưa đọc, tên nhóm khi chat hẹp, trạng thái mic và xác nhận rời. Dừng sau ba vòng theo yêu cầu.

### Vòng 10

- Tin nhắn 29/40. P1 do chỉ tin cuối có nhãn Thao tác. Thoại 26/40, không thấy P0/P1. Cần làm rõ điều hướng khi mở chat, chia sẻ màn hình và cách xử lý khi mất phòng.
- Hai cửa sổ cục bộ thoát bình thường sau khi chuyển phép đọc vị trí ra ngoài hàm vẽ dòng. Xóa phòng giảm phiên từ 1 xuống 0, nháp vẫn còn. LiveKit staging hai máy khách tổng hợp nhận 211 và 319 mẫu âm thanh chéo, không còn phiên, phòng hay tài khoản thử. Ảnh mr10, wr10 và rv10.

### Vòng 11

- Tin nhắn 29/40, thoại 28/40. Đưa Thao tác tới tin đang trỏ hoặc chọn, bổ sung đường về danh sách phòng và hướng dẫn hỏi chủ kênh. Còn P1 ở màu chọn từ khóa và biểu tượng điều hướng.
- Ba lượt Worker cục bộ qua. Hai máy khách LiveKit nhận 213 và 328 cửa sổ âm thanh chéo, dọn sạch sau khi thoát. Ảnh mr11, wr11, cr11 và rv11.

### Vòng 12

- Tin nhắn 28/40, không có P0/P1. Thoại 26/40, P1 do không thấy Thành viên khi mở chat hẹp. Tách nút đóng khỏi điều hướng, tạm ẩn mục chia sẻ chưa triển khai, thêm trạng thái mic. Màu chọn văn bản #909090 qua kiểm thử tương phản với nền trắng và chữ #171717. Menu bàn phím mở phía trên tin khi có chỗ.
- Hai lượt cục bộ qua. LiveKit nhận 213 và 328 cửa sổ âm thanh chéo, dọn sạch. Ảnh mr12, wr12 và rv12.

### Vòng 13

- Tin nhắn 26/40 do tìm kiếm che điều khiển gọi. Thoại 29/40 do thiếu trạng thái mic khi im lặng. Bổ sung loa ở thanh thu gọn. Sau khi xóa, quay lại nháp thay vì tự chọn tin tiếp theo. Ảnh mr13, wr13, cr13, rv13.
- LiveKit hai máy nhận 219 và 328 cửa sổ âm thanh chéo rồi dọn sạch.

### Vòng 14

- Tin nhắn 26/40 do lặp nút gọi và hướng dẫn Enter không đổi khi menu mở. Thoại 28/40 do mic đổi vị trí khi mở chat. Ảnh mr14, mic14, wr14, cr14, rv14.
- Chạy lại riêng cửa sổ rộng thành công sau lượt thiếu ảnh. Hai máy khách staging nhận 210 và 329 cửa sổ âm thanh chéo rồi dọn sạch.

### Vòng 15

- Tin nhắn 27/40, thoại 27/40. Cố định vị trí điều khiển khi mở chat thoại, ghi tên phòng đang gọi trong hộp tìm, sửa hướng dẫn phím menu. P1 do dòng đầu bị cắt và cụm điều khiển còn đổi vị trí giữa gọi, nhắn tin và hộp thoại.
- Ctrl+Shift+M tắt mic khi tìm kiếm mà không đổi kết quả. LiveKit nhận 210 và 323 cửa sổ âm thanh chéo rồi dọn sạch. Ảnh mic15, wr15 và rv15.

### Vòng 16

- Tin nhắn 29/40, không thấy P0/P1. Thoại 28/40, P1 do trợ giúp che trạng thái phát. Dùng thanh điều khiển chung ở đáy cửa sổ kể cả tìm tin, xác nhận xóa và F1. Có trợ giúp phím gọi và thao tác tin. Tên phòng, trạng thái mic và camera xuất hiện trong tìm kiếm.
- Thử Ctrl+Shift+M trong lúc tìm tin, giữ nguyên kết quả đã chọn. Hai máy staging nhận 216 và 329 cửa sổ âm thanh chéo rồi dọn sạch. Ảnh mic16b, wr16b, cr16 và rv16. 79 kiểm thử app, 3 kiểm thử probe và cargo check qua.

### Vòng 17

- Tin nhắn 26/40, thoại 27/40. Kịch bản bàn phím để lộ lỗi chuyển focus về ô soạn thay vì mở thao tác. Ảnh mic17-edit cho thấy nháp thử đã gửi trên Worker cục bộ. Không dùng dữ liệu thật. Thoại thiếu cảnh báo về mic và camera khi chỉ còn một người. Hai máy khách staging nhận 215 và 327 cửa sổ âm thanh chéo rồi dọn sạch.

### Vòng 18

- Tin nhắn 29/40 và thoại 29/40. Không thấy P0/P1. Bỏ lớp bọc dòng và ổn định chiều cao phần trợ giúp. Ở 760 × 700 và 1100 × 790, sau khi hủy sửa và xác nhận xóa, GET lịch sử trả 1–6, 8, 9. Không có bản nháp đã gửi. Ảnh mic18b, wr18b.
- Thêm cảnh báo người vào sau sẽ nghe hoặc thấy gì, dự báo trạng thái khi vào lại, giữ nút chat tại chỗ. Staging hai máy nhận 216 và 328 cửa sổ âm thanh chéo rồi dọn sạch. Ảnh rv18.

## Luồng bạn bè và tin nhắn riêng

Vòng 1 chấm **26/40**, chưa đạt: P0 0, P1 3, P2 8, P3 9.

Đã sửa sau vòng 1: trang chủ báo tin riêng chưa đọc và lời mời; xử lý lời mời xong thì kết quả ở tại chỗ; có thẻ "Đã chặn"; hàng liên hệ xếp tên và giờ trên, tin cuối và số chưa đọc dưới; Ctrl+K tìm được bạn; tìm trong cuộc trò chuyện tự tải tin cũ hơn.

Còn lại: nút Hủy bị khóa khi đang tìm bạn, mã người dùng dài trong hồ sơ, menu "Thao tác khác" che thông tin.

Vòng 2 chấm **26/40**. Vòng 3 chấm **29/40**: P0 0, P1 0, P2 11, P3 13. Dừng sau ba vòng theo yêu cầu dù chưa đạt 32. Sau vòng 3 chỉ sửa thông báo nổi để không đẩy trang. Lỗi P2 còn lại:

- Chuông có tên "Thông báo và lời mời" nhưng không chứa lời mời.
- Tìm chung báo không tìm thấy khi chưa gõ, nếu tài khoản chưa có bạn hay kênh.
- Người bị chặn nhận câu lỗi mơ hồ khi gửi lời mời.
- Nút đen có lúc là hành động phá hủy, có lúc là an toàn.
- Mất focus sau khi gửi lời mời bằng bàn phím.
- Thẻ, tiêu đề và danh sách thiếu vai trò trợ năng, hộp thoại không có tên.
- Nút Gửi dính viền phải ở cửa sổ nhỏ.
- Tên và biệt danh mâu thuẫn khi mở hồ sơ qua Tìm bạn.
- Tổng quan đặt Tạo kênh trên bạn bè dù có tin chưa đọc.
- Một người hiện hai lần sau khi chấp nhận, hoặc nằm sai nhóm sau khi chặn.

## Luồng cài đặt

Vòng 1 chấm **27/40**: P0 0, P1 3, P2 10, P3 8.

Đã sửa: email trùng báo dưới ô Email và đưa focus về ô; lỗi lưu nằm cạnh nút Lưu; múi giờ, định dạng giờ và ngày có tác dụng trong tin nhắn và thông báo, lưu trên máy; đăng xuất hỏi khi hồ sơ chưa lưu; nhãn đang lưu đúng nút; lỗi ảnh nêu lý do; tìm cài đặt ghi tùy chọn khớp, Enter mở trang, Esc xóa chữ trước; hồ sơ tự tải lại khi có mạng (`y-taken.png`, `y-dirty.png`, `y-find.png`, `y-time.png`, `y-chat.png`, `y-kept.png`).

Bỏ lựa chọn English vì app cũ chỉ dùng nó cho mẫu xem trước, thay bằng thứ tự ngày tháng có tác dụng thật.

Vòng 2 chấm **29/40**: P0 0, P1 2, P2 6, P3 7.

Đã sửa: tìm cài đặt hiểu từ thông dụng như "cỡ chữ", "âm thanh", "avatar"; có nút thử micro, loa, camera ngay trong trang Thiết bị; hỏi trước khi đóng cửa sổ nếu còn nháp; tắt quyền thì danh sách thiết bị mờ đi và nói rõ hậu quả; gỡ được ảnh đại diện; thông báo nổi nằm dưới; mẫu xem trước theo định dạng giờ (`z-find.png`, `z-dev.png`, `z-off.png`, `z-close.png`).

Chưa sửa: độ dài số điện thoại và xác minh khi đổi email, vì cần đổi API.

## Luồng chia sẻ màn hình

Vòng 1 chấm **28/40**: P0 0, P1 1, P2 6, P3 5.

Đã sửa: lỗi chia sẻ hiện cả khi phóng to và có nút Chọn lại; bật tiếng lại giữ mức cũ; ô và tiêu đề của mình ghi đang chia sẻ gì, có âm thanh hay không; người chia sẻ rời đi thì báo và chuyển sang người còn lại; rãnh âm lượng đậm hơn; bố cục 760 × 700 không vỡ dòng; có dòng "Đang bắt đầu chia sẻ" (`z-bigfail.png`, `z-self.png`, `z-gone.png`, `z-small.png`).

## Kiểm tra lại sau 4ee7b50 · 14/12/2026

Ảnh trong docs/qa/gpui chỉ dùng hai kích thước cho lượt chấm cuối. Tiền tố std là cửa sổ mặc định 1100 × 790, max là cửa sổ phóng to 1707 × 889. Các số 52 và 53 là mã lượt chạy. Giám khảo độc lập GPT-6.2 Sol medium xem ảnh sau khi đã sửa và kiểm tra từng luồng.

| Luồng | Điểm Nielsen | Phát hiện còn lại |
| --- | --- | --- |
| Bảng trắng | 23/40 | P1 thiếu hướng dẫn đặt chữ và nút sửa xa đối tượng. P1 thiếu phản hồi sau lưu, hủy và đóng. P2 nhiều tùy chọn nét khi nhập chữ, nhãn Kéo và Khung dễ nhầm |
| Chia sẻ màn hình | 23/40 | P1 thiếu thông báo đã dừng. P2 cần chỉ dẫn chọn nguồn, trạng thái gần nút dừng và lỗi dễ thấy hơn |
| Tin nhắn | 25/40 | P1 khó khám phá thao tác từng tin trước khi rê hoặc chọn. P2 thiếu nút mở rõ trong tìm kiếm, thông báo ngắt cuộc gọi cạnh xác nhận xóa dễ gây nhầm |

- **Bảng trắng**. Bắt hành động Enter phụ của GPUI vì ô nhập đã nhận Ctrl+Enter trước trình xử lý phím của bảng. Xem trước cục bộ khi gõ, tránh che điểm đặt, thêm Hủy và Sửa chữ. Chuỗi 52-typing, text, rewrite, saved, cancel, closed cho thấy đặt “Hen nhom”, sửa thành “Hop 9h”, rồi hủy lần nhập mới và đóng bảng trong cuộc gọi.
- **Chia sẻ**. Thêm cảnh báo người vào sau, tên nguồn và âm thanh khi bắt đầu hoặc đang phát, nguồn lỗi và Chọn lại. Chuỗi 52-pick, chosen, starting, live, stopped, failed dùng nguồn dàn dựng.
- **Tin nhắn**. Căn giữa cột đọc, giữ dấu chọn khi mở menu, ghi nhãn thao tác và bỏ trích đoạn đã xóa khỏi thông báo. Chuỗi 53-chat, found, menu, edit, confirm, after. Worker cục bộ xác nhận đúng 8 tin còn lại, không gửi nháp.
- **Windows**. Dùng tham chiếu yếu trong bộ nhớ đệm của trình kiểm tra chính tả để giải phóng COM khi ô nhập cuối cùng đóng. Thêm thao tác bấm chuột trong tính năng qa để thử nút thật. Bốn tiến trình 52 và 53 thoát mã 0, số phiên thoại từ 1 về 0 sau khi xóa phòng thử ở mỗi lượt.
- cargo test --offline --locked --features qa qua 105 kiểm thử ứng dụng và 3 kiểm thử probe. Bỏ qua hai bài cần GPU và thiết bị âm thanh Windows. cargo check --offline --locked --bin spaceless qua với cảnh báo rustls hiện có. Chưa kiểm tra lại LiveKit thật, đồng bộ bảng giữa máy, UI Automation hay bộ cài trong lượt này.

## Chấm lại sau 334c75a · 14/12/2026

Ba giám khảo độc lập GPT-6.3 Astra medium chấm sau khi xác minh bản sửa. Cả ba luồng đạt 35/40 và không có P0/P1 trong ảnh mặc định 1100 × 790 và phóng to 1707 × 889.

| Luồng | Kiểm tra cục bộ | Điểm | Vấn đề còn lại |
| --- | --- | --- | --- |
| Tin nhắn | Menu có dấu ba chấm trên từng tin. Xóa đúng tin #7, giữ nguyên tám tin còn lại và bản nháp. Ảnh std55-chat và max55-found | 35/40 | P2 ở cửa sổ phóng to, dấu ba chấm cách xa nội dung. P3 menu che một phần cụm nút nhanh |
| Bảng trắng | Hướng dẫn đặt chữ, bấm nút Sửa chữ cạnh đối tượng, lưu, hủy rồi mở lại thấy chữ đã lưu. Ảnh std54-saved và max54-reopen | 35/40 | P2 nút nổi che một phần viền hình và thông báo hủy cũ còn khi mở lại |
| Chia sẻ màn hình | Chọn nguồn, bắt đầu, dừng và thử nguồn lỗi. Xác nhận đã dừng chỉ hiện sau khi nhận trạng thái Off. Ảnh std54-stopped và max54-stopped | 35/40 | P2 phạm vi âm thanh chưa rõ trước khi bật. P3 icon hủy và câu hướng dẫn Chọn lại |

108 kiểm thử Rust qua, 2 bài cần GPU hoặc thiết bị âm thanh Windows được bỏ qua. Build QA và cargo check qua. Bốn lượt ứng dụng kết thúc mã 0. Chia sẻ dùng nguồn giả, bảng trắng thử trên từng cửa sổ với Worker cục bộ. Chưa xác nhận nguồn thật, đồng bộ LiveKit hoặc UI Automation trong lượt này.

## LiveKit staging và kích thước khung chia sẻ · 14/12/2026

Hai tiến trình GPUI trên cùng máy Windows dùng hai tài khoản tạm trong phòng thoại riêng. Chỉ phát cửa sổ Windows dành cho QA đổi giữa hai màu tím. Bản QA chỉ liệt kê cửa sổ mang tên thử trong lượt staging. Phần lọc tạm đã được bỏ khỏi mã sau khi chạy. Các ảnh được chụp ở 1100 × 790 và 1707 × 889. Mic, camera và tùy chọn âm thanh nguồn đều tắt.

- Bảng trắng đồng bộ hai chiều qua LiveKit. Bình nhận lời mời và thấy “An - lich hop” khi mở bảng. Khi Bình thêm “Binh - dong y”, An thấy cả hai dòng. Dùng stg2-b-invited, stg2-b-received, stg2-b-second và stg2-a-cross. Lượt này chưa thử client React hoặc chỉnh sửa xung đột.
- Nguồn ngang với preset 1080p phát 1176 × 708 và có hai lớp video. LiveKit ghi nhận track ở 27 lần lấy mẫu trong khoảng 67,95 giây. Client nhận hiển thị cả hai màu và còn hình ở lần chụp muộn. Sau khi bên phát bấm Dừng, track biến mất. Dùng stg2-a-chosen, stg2-b-watch3, stg2-b-watch4, stg2-b-watchlate và stg2-a-stopped.
- Nguồn dọc với preset 720p phát 408 × 720 và có hai lớp video. Khi đóng cửa sổ nguồn, LiveKit gỡ track, bên nhận trở lại danh sách thành viên và bên phát có nút Chọn lại. Dùng stg3-a-preset, stg3-a-sourceclosed và stg3-b-ended.
- Khung xem trong phòng dựa vào tỷ lệ khung hình và chiều cao còn lại. Vùng video tối thiểu 320 × 180 và tối đa 960 × 540 px logic khi đủ chỗ. Nguồn cực dọc hoặc cực rộng dùng khoảng đệm để giữ nguyên hình. Sau khi dành chỗ cho thanh trạng thái, cả hai cửa sổ đều thấy chân khung và nút Phóng to. Dùng stg4-a-sharing và stg4-b-watch1. Bố cục nguồn ngang dàn dựng cũng đã kiểm tra ở cả hai cỡ (std57-landscape và max57-landscape). Sau mỗi lượt staging, kiểm tra không còn tài khoản thử, kênh, phiên thoại hoặc phòng LiveKit.
- 109 kiểm thử Rust qua, 2 bài cần phần cứng được bỏ qua. cargo check qua với cảnh báo rustls hiện có. Chưa kiểm thử âm thanh nguồn hoặc chia sẻ toàn bộ màn hình trong lượt này.

## Khung xem cố định trong phòng · 14/12/2026

Khung mới thay cách tính theo tỷ lệ nguồn ở lượt trước. Đo vùng hình 576 × 324 px ở cả 1100 × 790 (std58-live.png) và 1707 × 889 (max58-live.png). Chiều rộng thu lại khi chỗ trống hẹp hơn khung. Video giữ tỷ lệ gốc.

GPT-6.3 Astra medium chấm 35/40 qua 14 ảnh với nguồn thử cục bộ, không thấy P0/P1. P2 tên nguồn và âm thanh xa bản xem trước khi phóng tối đa. P3 nhãn Chia sẻ, icon hủy và góc ảnh. 108 kiểm thử qua, 2 bài phần cứng bỏ qua, cargo check qua. Đã bỏ kiểm thử công thức kích thước cũ cùng mã tính đó.

## Sửa tiếp bảng trắng và cài đặt · 14/12/2026

Hai giám khảo Opus 5.5 medium chấm bản `3e126ab`, trước các sửa đổi ở trên.

- **Bảng trắng, vòng 1: 25/40**, P0 0, P1 5, P2 9, P3 6. Đã sửa: thanh công cụ xuống dòng trong vùng bảng, chat và danh sách thành viên không mở cùng lúc khi đang ở bảng; đóng chat ở cửa sổ hẹp thì về lại bảng; nút Chat có số tin mới; dải người trong cuộc gọi kèm mic và dấu đang nói; chữ dài tự xuống dòng, lúc gõ và lúc đặt giống nhau; sửa chữ đã bị người khác xóa thì đặt lại thành chữ mới; kéo khung mang theo hình bên trong; nền không dùng được thì mờ; nút Xem hết khi mọi hình nằm ngoài vùng nhìn; màu tên con trỏ đậm hơn (`c1-*.png`, `c2-*.png`, `c3-typing.png`).
- Chưa sửa: không biết ai đang mở bảng và không gửi lại lời mời được, vì cần thêm sự kiện mới mà client cũ không hiểu; chưa có lệnh đưa hình ra sau; chưa đọc được từng hình bằng trình đọc màn hình.
- **Cài đặt, vòng 3: 28/40**, P0 0, P1 1, P2 8, P3 8. Đã sửa: số điện thoại cần ít nhất 8 chữ số, báo khi đủ 15 ký tự; tìm cài đặt cuộn tới và làm nổi đúng phần; nhãn "Chưa lưu" ở mục Hồ sơ; nút Mở lại khi rời Cài đặt còn nháp; chừa chỗ cho thông báo nổi; hàng lựa chọn thiết bị cao hơn, nút quyền có viền (`e1-*.png`, `e2-*.png`).
- Chưa sửa: hỏi mật khẩu khi đổi email vì cần đổi API; nút Lưu và đăng xuất; múi giờ khác ngoài bốn lựa chọn.

## Bảng trắng và Cài đặt · 14/12/2026

Tiếp nối `e5877ef`. QA bằng Worker cục bộ, PostgreSQL tạm, thiết bị giả, app GPUI ở 1100×790 và 1707×889. Ảnh nằm trong `docs/qa/gpui/`, tiền tố `std` và `max`. Build QA, 111 kiểm thử đạt, 2 bỏ qua, cargo check bản thường thành công. Còn cảnh báo rustls trong net.rs.

- Bảng trắng · gọi lại `/root/astra54board`, **35/40**, P0 0, P1 0. Ảnh 61 front, back, undo, text, reopen. Chỉ đổi chỉ số lớp của nhóm chọn và nhãn đi kèm để tránh ghi lại hình của người khác. Thử nút Ra sau ở cửa sổ mặc định và Ctrl+[ khi phóng to, rồi Ctrl+Z. Đã xóa thông báo cũ khi mở lại bảng. Ảnh 62 chat, members, full kiểm tra chuyển bảng bên. P2 còn lại là khó nhận ra hình đang chọn khi bị che kín và nút sửa chữ có thể che hình khác. Chưa kiểm chứng thao tác xếp lớp giữa hai máy hoặc trình đọc màn hình từng hình.
- Cài đặt · `/root/settings_gpui` tiếp nhận báo cáo của Opus bên Claude Code vì không gọi lại được giám khảo đó trong phiên Codex. Vòng 4 **30/40**, P0 0, P1 1. Chưa có xác thực lại khi đổi email trong PATCH /users/me. Ảnh 61 zone, invalid, saved, stay và 62 devices, display, warn, left. Hai múi giờ mới dùng độ lệch theo phút để hỗ trợ UTC+05:30, giữ nguyên chỉ số các lựa chọn đã lưu. Nút Lưu và đăng xuất chỉ dành cho thông tin hồ sơ khi không có ảnh mới chờ lưu. Sau khi máy chủ trả hồ sơ hợp lệ, app vẫn hỏi trước khi rời cuộc gọi hoặc bỏ tin chờ gửi.
- Sau vòng 4 đã sửa ba P2 và kiểm tra ở hai cỡ (ảnh 63 profile, search, zone, invalid, saved, stay). Hiện quy tắc số điện thoại trước khi nhập, thêm nút xóa và hướng dẫn Enter/Esc, ghi rõ hồ sơ đã lưu và lựa chọn Ở lại cuộc gọi. Chờ duyệt thay đổi API trước khi xử lý P1 rồi gọi lại đúng giám khảo. Chưa chấm lại sau các sửa đổi này.

## Cài đặt vòng 5 · 14/12/2026

Gọi lại `/root/settings_gpui`. **33/40**, P0 0, P1 0, P2 4, P3 2. Đã xử lý xác nhận đổi email và ba P2 vòng 4. 40 ảnh mặc định và phóng to, gồm std65 và max65 (mật khẩu, hủy, lưu, trùng email), std66 và max66 (Google mô phỏng). Worker cục bộ 21/21, unit test Worker 32/32, desktop 111 đạt và 2 bỏ qua. Chưa dùng Google thật hoặc deploy. Còn thông báo lỗi trống sau khi gõ, toast che thanh gọi, thiếu gợi ý Google liên kết, danh sách múi giờ hạn chế, nút đóng xa và radio dùng dấu kiểm.

## Tên đăng nhập lần đầu với Google · 14/12/2026

Gọi lại `/root/account_inspection_three`, **32/40**, P0 0, P1 0. 16 ảnh std67 và max67 ở 1100×790 và 1707×889. Còn P2 về nhận biết tài khoản Google và vị trí lỗi tên trùng, P3 về thanh cuộn. Đặt focus vào Sửa lại để tránh xác nhận tên vĩnh viễn do nhấn Enter liên tiếp.

Worker nhận diện tài khoản liên kết Google có tên tạm g_ và 32 ký tự hex thường. Cho phép chọn tên đúng một lần, kể cả tài khoản Google cũ còn tên tạm. Không thay schema. Đã cập nhật worker-role.sql trong worktree để cấp quyền cập nhật cột username cho Worker cục bộ. Chưa áp dụng lên dịch vụ thật.

GPUI dùng tài khoản cục bộ có liên kết Google mô phỏng. Khi bỏ giữa chừng rồi đăng nhập lại, app hỏi tên lần nữa. Sau khi lưu và mở app đăng nhập lại, app vào Tổng quan. Ảnh 68 abandon và return ở DPI hệ thống 150%, again và inside ở 100%, đều cửa sổ mặc định và phóng to. Worker kiểm thử riêng đăng nhập lại bằng Google giả lập, hai lựa chọn đồng thời, từ chối đổi tên và gửi lại cùng tên. Worker 21/21 ca tích hợp và 32/32 unit test, GPUI 111 đạt, 2 bỏ qua.

## Trang mời và khôi phục · 14/12/2026

Giám khảo `/root/static_web_gpui` chấm 29/40 vòng 1. Đã sửa P1 thiếu đường yêu cầu lại email, tách chỉ dẫn cài đặt, làm rõ hai cách mở ứng dụng và hướng dẫn Alt+Tab. Gọi lại cùng giám khảo chấm bản `f5f4301` vòng 2 **35/40**, P0 0, P1 0. Còn P2 câu hướng dẫn thử lại khó đọc và P3 thanh cuộn ở biểu mẫu phóng to.

Chạy `cargo build --locked --features qa --bin spaceless` từ desktop, sau đó `node desktop/verify-web.mjs` từ gốc. Cần Playwright trong thư mục node_modules mà SPACELESS_TEST_TOOLS trỏ đến (mặc định .tools/worker/node_modules), SPACELESS_CHROMIUM có thể chỉ tới tệp chạy Chromium. Ảnh trong docs/qa/gpui, tiền tố std70 (1100×790) và max70 (1707×889), hậu tố invite, invalid, forgot, scheme, retry, sent, form.

Chromium đọc tài nguyên web cục bộ. Mô phỏng quyền clipboard, trình duyệt chặn chuyển sang ứng dụng và API gửi thư. Truyền URI yêu cầu email mới trực tiếp cho EXE QA để không mở nhầm ứng dụng đã đăng ký trên máy. GPUI nhận token thử qua listener thật trên 127.0.0.1. Đã thử state sai, Back, đường dự phòng và state đúng. Chưa thử trên Windows không cài ứng dụng, chưa deploy. GPUI 111 kiểm thử đạt, 2 bỏ qua. Giữ cấu hình Wrangler hiện tại đến giai đoạn 7.

## Cài đặt vòng 6 và thử LiveKit · 14/12/2026

Cùng giám khảo Cài đặt vòng 5 chấm lại bản `348fe69` ở cửa sổ mặc định và phóng to. Điểm 33/40, lần lượt 3, 4, 4, 3, 4, 3, 3, 3, 3, 3. Không có P0/P1. Ảnh std77 và max77 gồm vi, en, utc, hours và search. Mẫu ngày giờ đổi ngôn ngữ, chuyển ngày đúng và đổi 24/12 giờ. Ngôn ngữ giao diện vẫn là tiếng Việt. Còn bốn P2 về nhắc mật khẩu, vị trí thông báo, nhận diện tài khoản Google và số múi giờ. Ba P3 về nút đóng, dấu radio và hướng dẫn tự lưu.

Trên `709afdb`, dùng hai tiến trình GPUI 1100×790 và 1707×889 trên cùng máy. Các phòng LiveKit staging riêng chỉ dùng nguồn tổng hợp. Mỗi lượt đã kiểm tra số phòng và số tài khoản thử còn lại đều bằng không.

- stg81 ghi nhận hai phiên ACTIVE khi vào và sau khi ẩn bảng. B bỏ qua lời mời rồi mở bảng thấy nội dung A viết. Xóa phòng đang thoại, cả hai client mất phòng. Sau 5,5 giây Worker và LiveKit không còn phiên nào.
- stg82 ghi nhận nhãn Đang nói thay đổi, nhưng kịch bản đợi sai tên ảnh nên chạy lại ở stg83. A nhận 88 đoạn 50 ms ở 660 Hz, B nhận 95 đoạn ở 440 Hz. Sau khi B hủy rồi xác nhận rời kênh, còn đúng một phiên của A.
- stg84 kiểm tra thứ tự kênh, một tin chưa đọc và bạn đang gọi. Hủy chuyển phòng giữ hai phiên và mic đang phát. Xác nhận chuyển đưa A sang phòng mới với mic và camera tắt. Mỗi phòng còn một phiên ACTIVE.

## Trình phát MP4 và MP3 trong tin nhắn · 14/12/2026

Giám khảo phụ trách là `astra_media` (GPT-6.3 Astra, medium). Các vòng sau dùng lại cùng giám khảo.

- Cửa sổ mặc định 1100 × 790, toàn màn hình 1707 × 960. `stdmp4-full.png`, `stdmp4-hidden.png` và `stdmp4-awake.png` ghi lại thanh điều khiển sau khi phóng to, khi chuột đứng yên quá 3 giây và sau khi di chuyển. Khung video giữ nguyên kích thước.
- `stdmp4-surface-play.png`, `stdmp4-surface-pause.png`, `stdmp4-restored.png` ghi lại nhấp đơn để phát, nhấp đơn để dừng và nhấp đúp để trở về. Kịch bản QA gửi cả lần nhấn đầu và lần nhấn thứ hai trong một cặp nhấp đúp.
- `stdmp4-level.png` và `maxmp3-level.png` ghi lại thao tác chỉnh âm lượng bằng thanh kéo. Nguồn thử im lặng, chưa xác nhận âm lượng trên loa thật.

Vòng 1, `astra_media` chấm 29/36 trên chín tiêu chí quan sát được. Thiếu ảnh lỗi nên chưa kết luận trên thang 40. Không có P0/P1. Ba P2 gồm rãnh trượt 1,53:1 trên nền trắng, thiếu dấu hiệu tạm dừng khi ẩn điều khiển và biểu tượng tua chưa nêu số giây. Một P3 là biểu tượng khi kết thúc vẫn giống tạm dừng.

Vòng 2, cùng giám khảo `astra_media` chấm **35/40**, không còn P0, P1 hay P2 trên 11 ảnh mới. Rãnh trượt đạt 5,25:1, hai biểu tượng tua hiển thị số 10, video đang dừng còn nút phát giữa màn hình sau khi ẩn thanh. `stdmp4-failure.png` và `stdmp4-retry.png` ghi lỗi tải tạm thời và phát lại thành công. P3 còn đề xuất mở thư mục sau khi lưu. Chưa có ảnh ở đúng thời điểm kết thúc để xác nhận biểu tượng phát lại.
