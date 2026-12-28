---
name: SpaceLess
description: Giao diện desktop Windows native dùng một hệ thống chữ, nền trắng chủ đạo và dấu vòng lặp đơn sắc.
colors:
  paper: "#ffffff"
  panel: "#f7f7f7"
  ink: "#171717"
  dim: "#595959"
  border: "#818181"
  line: "#dedede"
  hover: "#eeeeee"
  pick: "#e3e3e3"
  selection: "#909090"
  dark: "#333333"
  black: "#000000"
typography:
  display:
    fontFamily: "Segoe UI, sans-serif"
    fontSize: "32px"
    fontWeight: 600
  title:
    fontFamily: "Segoe UI, sans-serif"
    fontSize: "18px"
    fontWeight: 600
  body:
    fontFamily: "Segoe UI, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  body-large:
    fontFamily: "Segoe UI, sans-serif"
    fontSize: "18px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 600
  small:
    fontFamily: "Segoe UI, sans-serif"
    fontSize: "13px"
    fontWeight: 400
  time:
    fontFamily: "Segoe UI, sans-serif"
    fontSize: "12px"
    fontWeight: 400
rounded:
  control: "8px"
  field: "12px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  pad: "24px"
  gutter: "32px"
  air: "40px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.control}"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.dark}"
  button-primary-active:
    backgroundColor: "{colors.black}"
  button-secondary:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "44px"
  button-secondary-hover:
    backgroundColor: "{colors.hover}"
  button-secondary-active:
    backgroundColor: "{colors.pick}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "40px"
  input:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "44px"
  input-error:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "44px"
  notice:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.field}"
    padding: "12px"
  dialog:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.field}"
    padding: "24px"
    width: "480px"
  composer:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.field}"
    padding: "8px"
  rail:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    width: "84px"
  message-row:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
  badge:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.full}"
    height: "20px"
    width: "20px"
---

# Design System: SpaceLess

## Overview

**Creative North Star: "Vòng lặp đơn sắc"**

SpaceLess dùng nền trắng chủ đạo, mực gần đen và các mức xám; trạng thái được phân biệt bằng icon, hình dạng, độ đậm và nhãn, không bằng màu huệ. Dấu vòng lặp từ biểu tượng ứng dụng là điểm nhấn nhận diện duy nhất, luôn vẽ đơn sắc. Nội dung do người dùng tạo (ảnh, video, emoji, nét vẽ bảng trắng) giữ nguyên màu gốc.

Giao diện là ứng dụng desktop Windows native viết bằng Rust + GPUI, không phải web app; các giá trị dưới đây lấy từ `desktop/src/design.rs` và các component trong `desktop/src/`. Bố cục ưu tiên tiếng Việt, bàn phím, Windows UI Automation và vùng nhìn từ 760 × 700 trở lên.

**Key Characteristics:**
- Nền trắng `#ffffff`, mực `#171717`, xám trung tính; nền phụ `#f7f7f7` cho rail và thông báo.
- Một hệ thống chữ Segoe UI, cỡ 12/13/14/15/18/32 px; không tải webfont.
- Bo góc điều khiển 8 px, khung soạn và thông báo 12 px, ảnh đại diện và badge tròn.
- Phẳng, không đổ bóng mặc định (`theme.shadow = false`); tách vùng bằng khoảng trống và đường kẻ 1 px.
- Focus luôn có đường bao; lỗi và trạng thái không dựa vào màu.

## Colors

Bảng màu đơn sắc gồm 11 token, tất cả định nghĩa tại `desktop/src/design.rs`.

### Neutral
- **Paper** (`#ffffff`): nền chính toàn ứng dụng, nền ô nhập, nền nút phụ, chữ trên nút đen.
- **Panel** (`#f7f7f7`): nền rail điều hướng bên trái và nền thông báo `notice`.
- **Ink** (`#171717`): chữ chính, icon, nhãn đậm, nền nút chính, viền focus của ô soạn, badge chưa đọc.
- **Dim** (`#595959`): thời gian, chú thích, gợi ý, trạng thái phụ; trong chế độ tương phản cao đổi thành `#333333`.
- **Border** (`#818181`): viền ô nhập và điều khiển trên nền trắng, thanh cuộn; tương phản cao dùng `#171717`.
- **Line** (`#dedede`): đường kẻ phân vùng, đường dưới thanh tiêu đề, thanh chia; không truyền trạng thái; tương phản cao dùng `#818181`.
- **Hover** (`#eeeeee`): nền rê chuột của nút phụ và tin nhắn đang hover.
- **Pick** (`#e3e3e3`): nền phòng/tab đang chọn, nền nhấn nút phụ, nền trích dẫn code, nền tin đang sửa.
- **Selection** (`#909090`): màu bôi chọn văn bản (đảm bảo ≥ 3:1 với trắng và ≥ 4.5:1 với mực).
- **Dark** (`#333333`): nền nút chính khi rê chuột; chữ phụ tăng tương phản.
- **Black** (`#000000`): nền nút chính khi nhấn, màu vòng focus do GPUI pha với nền, chữ trên nền nhấn.

### Named Rules
**The Monochrome Loop Rule.** Chỉ dùng trắng, đen và xám cho chrome; mọi trạng thái phải có icon, hình dạng, độ đậm hoặc nhãn đi kèm, không bao giờ chỉ dựa vào màu.

## Typography

**Display / Body / Label Fonts:** `Segoe UI` (fallback `sans-serif`), có sẵn trên Windows, hỗ trợ tiếng Việt. Không dùng webfont. Chữ code dùng `Consolas` khi hiển thị inline code trong tin nhắn.

### Hierarchy
- **Display** (600, 32 px): tiêu đề màn hình đăng nhập/đăng ký/khôi phục (`DISPLAY`).
- **Title** (600, 18 px): tên phòng, tiêu đề hộp thoại, tên hiển thị trong dialog xác nhận, chữ trạng thái chờ (`TITLE`).
- **Body** (400, 15 px; line-height 1.5): nội dung tin nhắn, văn bản mô tả (`BODY`); chế độ chữ chat lớn tăng thành 18 px.
- **Label** (600 cho nhãn/tiêu đề, 400 cho điều khiển, 14 px): nhãn trường, nút, tab, tên người gửi, thông báo (`LABEL`); là cỡ mặc định của theme.
- **Small** (400, 13 px): gợi ý dưới trường, lỗi cạnh trường, chú thích phụ, tên người trong cột chat (`SMALL`).
- **Time** (400, 12 px): thời gian, nhãn rail, dòng trợ giúp phím tắt, chân thông báo (`TIME`).

Chỉ tăng độ đậm cho nhãn trường, tên người gửi, tiêu đề và trạng thái quan trọng (`SEMIBOLD`/`600`).

## Layout

- **Khung cửa sổ:** tối thiểu 760 × 700 px; mặc định 1100 × 790 px; chạy từ Windows 10 2004 đến toàn màn hình.
- **Form tài khoản:** một cột rộng 356 px cho đăng nhập/khôi phục/đổi mật khẩu; đăng ký hai cột rộng 600 px. Khi bề rộng ≥ 940 px, vùng hình vòng lặp chiếm bên trái và form ở bên phải; dưới ngưỡng đó bỏ vùng hình trước khi thu hẹp form.
- **Workspace** dùng thanh điều hướng rộng 84 px (`RAIL`) bên trái và danh sách phòng rộng 232 px (`SIDE`) khi đủ chỗ. Cột hội thoại rộng tối đa 904 px, căn giữa phần khả dụng. Ô soạn thẳng hàng với tin nhắn.
- **Thanh tiêu đề:** cao 68 px, viền dưới 1 px `#dedede`.
- **Nhịp khoảng cách:** 4, 8, 12, 16, 20, 24, 32, 40 px (`XS`…`AIR`). Padding hộp thoại 24 px; khoảng cách hai cột form 16 px.
- **Điều khiển:** chiều cao mục tiêu 44 px (`TARGET`); nút icon 40 px (`AIR`); ô nhập 44 px.

## Elevation & Depth

Giao diện phẳng (`theme.shadow = false`), không dùng đổ bóng cho bề mặt chính. Phân lớp bằng nền (`#ffffff` / `#f7f7f7` / `#e3e3e3`), đường kẻ 1 px `#dedede` và đường bao focus. Ngoại lệ duy nhất: tooltip nổi dùng `shadow_md()` và nền mực `#171717`, chữ trắng.

## Shapes

- **Bo góc:** điều khiển, nút, tin nhắn, ô soạn 8 px (`RADIUS`); khung thông báo, hộp thoại, ảnh kênh và vùng nhấn 12 px (`BOX`); ảnh đại diện, badge và thanh cuộn tròn hoàn toàn.
- **Viền:** 1 px cho ô nhập, thông báo thành công và đường phân vùng; 2 px cho ô soạn đang focus, trường lỗi và viền focus. Trong chế độ tương phản cao, viền và đường kẻ đậm lên theo `strength()`.
- **Dấu nhận diện:** icon vòng lặp SpaceLess vẽ đơn sắc trong khối 36 × 36 px bo 12 px, nền mực hoặc trắng tùy ngữ cảnh.

## Components

- **Buttons:** nút chính nền `#171717`, chữ trắng, viền `#171717`, cao 44 px, bo 8 px; hover `#333333`, active `#000000`; khi bận đổi nhãn hành động, hiện spinner và chặn gửi trùng. Nút phụ nền trắng, chữ mực, viền 1 px `#818181`, hover `#eeeeee`, active `#e3e3e3`; nút ghost không nền dùng cho icon/tool, cao 40 px, có tooltip và tên truy cập. Nút liên kết chữ có gạch chân. Khi vô hiệu hóa giữ nhãn đọc được và đổi chữ sang `#595959`.
- **Inputs:** ô nhập cao 44 px, bo 8 px, viền 1 px `#818181`, nền trắng; focus dùng đường bao; lỗi viền 2 px `#171717` kèm icon cảnh báo và chữ lỗi 13 px ngay dưới trường, không dùng màu riêng. Nhãn trường đặt bên ngoài, 14 px, đậm; mỗi trường có một dòng cố định cho gợi ý hoặc lỗi. Nút hiện/ẩn mật khẩu tách khỏi ô nhập để Tab chỉ có một vòng focus.
- **Notice & Alert:** khung thông báo nền `#f7f7f7`, bo 12 px, padding 12 px, viền 1 px; lỗi viền `#171717` kèm icon cảnh báo, thành công viền `#818181` kèm icon kiểm tra; tiêu đề 14 px đậm, nội dung 13 px; có nút đóng icon X. Lỗi cục bộ trong hộp thoại dùng dòng icon cảnh báo + chữ 14 px đậm, đọc ngay bằng LiveRegion.
- **Dialog:** nền trắng, rộng 480 px (hoặc rộng hơn theo nội dung), bo 12 px, padding 24 px; tiêu đề 18 px, không có nút đóng mặc định; chân hộp thoại đặt nút Hủy bên trái và nút xác nhận chính bên phải, cách nhau 8 px. Xác nhận phá hủy giữ lựa chọn an toàn nổi bật và giới hạn Tab trong hai lựa chọn.
- **Thanh điều hướng** rộng 84 px, nền `#f7f7f7`, viền phải 1 px `#dedede`. Các nút thao tác cao 48 px, chỉ hiện icon và mở tooltip bên phải. Mục kênh cao 64 px, có tên cỡ 12 px dưới biểu tượng. Mục đang mở có viền 2 px `#171717` quanh biểu tượng và tên đậm. Số tin chưa đọc hiện trong huy hiệu nền mực, chữ trắng 12 px đậm.
- **Cài đặt cá nhân** mở trong hộp thoại nổi rộng tối đa 880 px, cao tối đa 724 px. Hai cột cuộn độc lập. Esc xóa nội dung tìm kiếm trước khi đóng. Giữ nguyên màn hình bên dưới và bản nháp khi đóng.
- **Khám phá** giữ ảnh bìa và avatar chồng lên mép dưới ảnh bìa. Khi thiếu ảnh, dùng nền mặc định và chữ cái đầu của kênh cho phần còn thiếu.
- **Tabs & menu:** tab ghost cao 40 px, padding ngang 12 px; tab đang chọn nền `#e3e3e3`, chữ đậm và gạch chân 2 px `#171717`. Menu ngữ cảnh dùng mục cao tối thiểu 40 px, icon 18 px, vạch chỉ mục đang chọn 3 px bo tròn.
- **Chat message row:** tin nhắn có ảnh đại diện 36 px, tên người gửi 14 px đậm và thời gian 12 px xám; nội dung 15 px (hoặc 18 px khi bật chữ lớn), line-height 1.5; hover nền `#eeeeee`, tin đang đọc có viền 2 px `#171717`, tin đang sửa nền `#e3e3e3` với vạch trái 4 px; tin liên tiếp cùng tác giả ẩn lặp tên/ảnh nhưng vẫn đủ trong cây trợ năng; trích dẫn có vạch trái 2 px `#818181`.
- **Ô soạn** có nền trắng, bo 12 px, viền 1 px `#818181`, padding 8 px. Khi có focus, viền dày 2 px màu `#171717`. Vùng nhập tự tăng đến bốn dòng rồi cuộn. Thanh công cụ dùng các nút icon 40 × 40 px cho đính kèm, emoji, định dạng và gửi tin. Hướng dẫn phím tắt cỡ 12 px nằm dưới ô soạn.
- **Avatar & badge:** ảnh đại diện tròn 36 px (form nhỏ hơn có thể 24–32 px) với chữ cái đầu 13 px đậm trên nền lấy từ bảng bốn mức `#171717`, `#595959`, `#dedede`, `#e3e3e3`; chấm trạng thái trực tuyến 12 px góc dưới phải, viền trắng 2 px. Badge chưa đọc cao tối thiểu 20 px, bo tròn, nền `#171717`, chữ trắng 12 px đậm.
- **Toast:** nổi ở đáy vùng nội dung, nền `#171717`, chữ trắng 14 px, bo 12 px, padding ngang 16 px dọc 8 px, tự ẩn sau 8 giây; có nút đóng.
- **Signature component — dấu vòng lặp:** khối biểu tượng 36 × 36 px bo 12 px nền `#171717` chứa nét vòng lặp trắng 3 px, hoặc nét mực trên nền trắng khi đặt trong form; dùng ở đăng nhập, hồ sơ và thông báo.

## Do's and Don'ts

### Do:
- **Do** dùng đúng token trong `desktop/src/design.rs` (`INK`, `PAPER`, `PANEL`, `DIM`, `LINE`, `BORDER`, `HOVER`, `PICK`, `DARK`, `BLACK`, `RADIUS`, `BOX`, `TARGET`) và không tự thêm màu mới.
- **Do** giữ chữ tối thiểu 12 px, tương phản chữ ≥ 4.5:1 và viền/icon ≥ 3:1; kiểm tra bằng test `contrast()` trong `design.rs`.
- **Do** dùng Segoe UI và cỡ 12/13/14/15/18/32 px; chỉ tăng độ đậm cho nhãn, tên người gửi, tiêu đề.
- **Do** tách vùng bằng khoảng trống và đường kẻ 1 px `#dedede`; giữ giao diện phẳng, không đổ bóng bề mặt.
- **Do** đặt viền focus 2 px `#000000` (hoặc `#171717` cho ô soạn), giữ Tab theo thứ tự đọc và đưa focus vào vùng nhìn khi form cuộn.
- **Do** giữ nền trắng cho ô nhập/nút phụ, nền mực cho nút chính, bo 8 px cho điều khiển và 12 px cho khung lớn.
- **Do** dùng icon + chữ/độ đậm để truyền trạng thái, giữ màu gốc cho nội dung người dùng (ảnh, video, emoji, nét vẽ).

### Don't:
- **Don't** dùng màu riêng để báo lỗi hoặc phân biệt trạng thái; lỗi dùng viền đậm, icon cảnh báo và chữ.
- **Don't** bọc từng tin nhắn trong thẻ có nền/viền riêng; chỉ dùng nền hover/đang chọn/đang sửa.
- **Don't** thêm đổ bóng, gradient, màu nhấn hoặc webfont ngoài bảng trắng–đen–xám.
- **Don't** dùng bo góc khác 8 px cho điều khiển hoặc 12 px cho khung lớn; ảnh đại diện và badge luôn tròn.
- **Don't** thay đổi bố cục form một cột 356 px / hai cột 600 px hoặc bỏ vùng hình trước khi thu hẹp form dưới 940 px.
- **Don't** dùng chuyển động làm cách duy nhất truyền tin; tôn trọng giảm chuyển động bằng phản hồi nét và độ đậm.

## Quy chuẩn

Nguồn giá trị là [desktop/src/design.rs](desktop/src/design.rs). Đơn vị là px logic của GPUI. Segoe UI có sẵn trên Windows, hỗ trợ tiếng Việt và không cần tải webfont. Dùng 12 cho thời gian, 13 cho chú thích, 14 cho điều khiển, 15 cho nội dung, 18 cho tên phòng và 32 cho tiêu đề đăng nhập. Chỉ tăng độ đậm của nhãn, tên người gửi và tiêu đề. Cỡ chữ chat lớn là 18.

| Vai trò | Màu | Cách dùng |
| --- | --- | --- |
| Giấy | #ffffff | Nền chính, chữ trên nút đen |
| Nền phụ | #f7f7f7 | Danh mục phòng |
| Mực | #171717 | Chữ, icon, phím chính |
| Chữ phụ | #595959 | Thời gian, nhãn phụ và gợi ý |
| Viền | #818181 | Ô soạn và viền điều khiển trên nền trắng |
| Đường kẻ | #dedede | Chỉ chia vùng, không truyền trạng thái |
| Rê chuột và chọn | #eeeeee, #e3e3e3 | Phòng đang chọn có thêm vạch đen và chữ đậm |

Khoảng cách 4, 8, 12, 16, 20, 24, 32 và 40. Bo góc điều khiển 8, khung soạn 12, ảnh đại diện tròn. Nền nút chính chuyển từ #171717 sang #333333 khi rê và #000000 khi nhấn. Nút phụ giữ nền sáng. Focus có đường bao. Dùng #000000 cho màu vòng focus do GPUI pha màu này với nền khi vẽ. Ô soạn đang có focus dùng viền #171717 dày 2 px. Khi chờ, đổi nhãn hành động, hiện tiến trình và chặn gửi trùng. Khi vô hiệu hóa, giữ nhãn dễ đọc. Không dùng màu riêng để báo lỗi. Hình ảnh, emoji và nét vẽ của người dùng giữ màu gốc.

## Tổ chức và thao tác

- Đăng nhập, khôi phục và đổi mật khẩu có một cột trường nhập. Đăng ký xếp hai cột, rộng 600 px. Đặt nhãn bên ngoài, lỗi cạnh trường, hành động chính toàn chiều ngang. Khi đủ rộng, hình vòng lặp chiếm vùng trái. Bỏ vùng này trước khi thu hẹp biểu mẫu. Dành một dòng dưới mỗi trường cho gợi ý hoặc lỗi. Lỗi máy chủ thuộc về một trường thì nằm dưới trường đó. Lỗi còn lại và kết quả thao tác nằm trong khung thông báo trên trường đầu, đóng được bằng Esc. Esc lần nữa quay lại đăng nhập. Khi liên kết đặt lại hết hạn, thay biểu mẫu bằng nút yêu cầu email mới. Yêu cầu của mật khẩu nằm trong tên truy cập của ô, phần còn thiếu được đọc khi gõ. Liên kết chữ có gạch chân. Độ mạnh mật khẩu dùng ba vạch kèm chữ và phần còn thiếu. Khi máy chủ lỗi, vùng biểu mẫu được thay bằng nguyên nhân cùng nút Thử lại. Biểu mẫu cao hơn cửa sổ thì cuộn và đưa điều khiển đang focus vào vùng nhìn. Đăng nhập Google chỉ hiện nút khi đã cấu hình. Tách nút hiện mật khẩu khỏi ô nhập để mỗi lần Tab chỉ có một vòng focus.
- Chat có danh mục bên trái và nội dung bên phải. Đặt thanh công cụ cùng tên phòng, ô soạn thẳng hàng với khối hội thoại. Giữ dấu thời gian cạnh tên. Khu vực tin nhắn cuộn độc lập. Giới hạn cột hội thoại ở 904 px, căn giữa phần khả dụng và giữ tin cuối gần ô soạn khi lịch sử ngắn. Dưới 940 px, tên nhóm và đường về danh sách phòng vẫn hiện khi xem thành viên. Ô soạn tự tăng đến bốn dòng rồi cuộn. Enter gửi, Shift+Enter xuống dòng. Nếu chưa thể gửi, Enter giữ nguyên nháp. F6 chuyển sang đọc tin. ↑ và ↓ cuộn trong tin dài trước khi chuyển tin. PageUp và PageDown chuyển trang. Home về đầu, End tới cuối, Esc trở lại ô soạn. Ghi vị trí tin trong dòng trợ giúp. Giữ ngày trên thanh tên phòng và hiển thị thanh cuộn khi tràn. Tin liên tiếp cùng tác giả và mốc giờ chỉ hiện tên một lần, nhưng mỗi tin vẫn có đủ tên, giờ và nội dung trong cây trợ năng. Thanh cuộn của nháp dài dùng #818181 trên nền trắng. Phòng khác có tin chưa gửi hiện chữ Nháp. Khi đăng xuất mà còn nháp hoặc đang gọi, liệt kê ảnh hưởng ngay trong vùng hội thoại và chọn sẵn Ở lại. Ghim tên và giờ ở đầu hội thoại khi đọc từng tin hoặc khi cuộn qua đầu nhóm tin. Khi xác nhận đăng xuất, giới hạn Tab trong hai lựa chọn. Người đang gọi vẫn có thể tắt mic bằng Ctrl+Shift+M hoặc rời phòng bằng Ctrl+Shift+L. Phải thoát xác nhận mới vào phòng hoặc bật lại mic. Rời phòng giữ nguyên bước xác nhận với lựa chọn Ở lại. Khi đang đọc tin, phím rời phòng giữ vị trí đọc. Thanh cuộc gọi dùng nút icon 44 × 44 px. Icon mic phản ánh trạng thái hiện tại. Tooltip và tên truy cập của nút mic và rời phòng ghi hành động cùng phím tắt.
- Cung cấp danh sách tin và thành viên cho Windows UI Automation. Mỗi mục tin có tên người gửi, thời gian và nội dung. Lời nhắc và lỗi gắn với từng ô đăng nhập. Mỗi nút chỉ có icon cần tên truy cập và tooltip tiếng Việt. Tab đi theo thứ tự đọc. Riêng nút tải lại đứng sau ô soạn để gõ được ngay. Đặt trạng thái đang tải, trống và lỗi ở giữa vùng hội thoại. Trạng thái tự thay đổi dùng LiveRegion. Esc đóng lớp trên cùng và khôi phục focus. Trạng thái trống hướng dẫn thao tác đầu, lỗi cho phép thử lại. Giảm chuyển động giữ nguyên phản hồi bằng nét và độ đậm.
- Kiểm chứng ảnh bằng bộ vẽ GPUI trên Windows. Bộ kiểm HTML của taste-skill không áp dụng cho EXE. Chỉ ghi nhận những kích thước và trạng thái đã thử trong báo cáo.
