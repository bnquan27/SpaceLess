# Kế hoạch cải thiện UI/UX SpaceLess

**26/12/2026 · Bản đề xuất để duyệt · Chưa triển khai**

Mục tiêu đầu tiên là để người mới vào được nhóm dù dịch vụ gợi ý gặp lỗi. Trong cuộc gọi, người dùng phải luôn biết mic nào đang bật và vẫn điều khiển được cuộc gọi khi mở Mochi, Khám phá hoặc Cài đặt. Khi xem kênh hoặc nhờ Mochi gửi tin, họ cần biết mình đang ở đâu và kết quả vừa xảy ra với ai.

**Mốc so sánh** — [Đánh giá Impeccable, 26/40](../.impeccable/critique/2026-12-26T08-40-21Z__desktop-src-app-rs.md) · [25 ảnh có chú thích](../.impeccable/critique/SpaceLess-UI-2026-12-26.html) · [Danh mục 138 ca hiện hành](gpui-parity.md) · [Quy trình đánh giá](gpui-rewrite-prompt.md#vòng-giám-khảo)

Hai tài liệu Impeccable là bằng chứng cục bộ. Bản đánh giá dùng nhánh `bnquan27/discovery` tại `ccf135d` cùng các thay đổi chưa commit. Tệp EXE đã chụp ảnh lúc 15:21 có trước thay đổi Mochi lúc 15:27. Cần ghi lại phiên bản thực tế trước khi so sánh. Điểm 26/40 là điểm toàn sản phẩm của chuyên gia, chưa phải kết quả thử nghiệm người dùng hay điểm từng luồng.

## 1. Quyết định đã chốt

| Chủ đề | Hành vi cần giữ | Điều không được làm |
|---|---|---|
| Lần đầu sử dụng | Giữ hộp thoại sở thích. Bỏ qua và Esc đóng được cả khi dịch vụ gợi ý lỗi hoặc mất mạng. | Bắt buộc lưu lên máy chủ trước khi cho vào ứng dụng. |
| Gợi ý kết bạn | Mặc định bật cho người chưa lựa chọn. Giải thích ai có thể thấy hồ sơ và cho tắt ngay tại chỗ. | Ghi đè lựa chọn tắt đã lưu hoặc báo đã tắt khi máy chủ chưa xác nhận. |
| Màu sắc | Giữ màu riêng của Mochi, ảnh thật và bìa màu Khám phá, kể cả bìa tự sinh. Khung chính, chữ và điều khiển dùng hệ đơn sắc. | Đổi bìa thành xám hoặc dùng màu làm dấu hiệu duy nhất của trạng thái. |
| Cuộc gọi | Ctrl+Shift+L ngắt phòng thoại ngay, kể cả khi đang ở màn hình khác. Giữ cách hoạt động hiện tại của nút rời. | Thêm xác nhận cho phím ngắt nhanh hoặc dùng phím này để ngắt Mochi. |

Giữ Windows GPUI, Segoe UI, dấu vòng lặp, cách tổ chức phòng chữ và thoại, ô soạn và thanh gọi liên tục. Ở vòng triển khai sau, cập nhật các đoạn mâu thuẫn trong [PRODUCT.md](../PRODUCT.md) và [DESIGN.md](../DESIGN.md) về màu và ngắt nhanh. Không thay thuật toán xếp hạng, nhà cung cấp trợ lý hay kiến trúc thoại trong kế hoạch này. Không phục hồi các mục 139–141 đã loại bỏ.

## 2. Thứ tự triển khai đề xuất

Các khoảng dưới đây là **ngày công**, giả định một người đã quen GPUI và có môi trường kiểm thử sẵn. Đã tính kiểm tra cục bộ theo từng đợt. Chưa tính thời gian chờ thiết bị, tài khoản thử, người dùng, thay đổi API hoặc vòng sửa phát sinh. Đây là ước lượng để chia nhỏ công việc.

| Đợt | Kết quả bàn giao | Phụ thuộc | Ngày công |
|---|---|---|---:|
| 0. Chốt hiện trạng | Ảnh mới, ca tái hiện, phạm vi còn thiếu và quy ước dùng chung | Bản dựng đúng mã đang đánh giá | 1–2 |
| 1. Bảo vệ hai luồng quan trọng | D1 bỏ qua an toàn, M1 xác minh và xử lý nếu bảng trợ lý che thanh gọi | Đợt 0 | 3–5 |
| 2. Hoàn thiện Khám phá và Mochi | D2 quay lại, D3 thẻ và gợi ý bạn, M2 kết quả gửi, M3 giọng và lịch sử | D1 trước D2–D3, M1 trước M2–M3 | 5–8 |
| 3. Các luồng hằng ngày | Tài khoản, điều hướng, kênh, bạn bè, tin nhắn, thông báo, cài đặt và web | Quy ước đợt 0. Có thể chia theo luồng | 4–7 |
| 4. Cộng tác và nghiệm thu | Thoại, video, chia sẻ, bảng trắng, kiểm tra liên luồng, trợ năng và chấm lại | M1 và các luồng đã thay đổi | 3–5 |
| **Tổng dự kiến** | Khi không phát sinh thay đổi hợp đồng dữ liệu | | **16–27** |

Nếu cần chia bản phát hành, kết thúc đợt 1 là mốc đầu để đánh giá lại. Chỉ đưa thay đổi đã qua kiểm tra tương ứng vào bản phát hành. Không đợi đến đợt 4 mới kiểm tra bàn phím, tiếng Việt và cửa sổ hẹp.

### Đợt 0 · Cách thiết lập mốc so sánh

1. Ghi phiên bản mã gồm phần chưa commit, thời điểm tạo EXE, tỉ lệ DPI, cỡ cửa sổ logic, dữ liệu và trạng thái kết nối. Chụp lại khung có nút **Gọi Mochi** trên thanh bên. Không tái sử dụng ảnh nút nổi cũ để kết luận bố cục hiện tại.
2. Tạo ba bộ dữ liệu kiểm thử. Tài khoản mới có lời mời và chưa chọn sở thích. Tài khoản đã tắt gợi ý với hai người trùng tên, hai kênh trùng tiền tố và hơn 10 đề xuất. Tài khoản đang gọi có bản nháp, lịch sử Mochi dài và quyền thiết bị thay đổi được.
3. Tái hiện trước khi sửa. Lưu sở thích trả 503, mở chi tiết từ trang 2 rồi Esc, mở bảng Mochi khi đang gọi và yêu cầu trợ lý gửi tin đến một người có tên trùng. Đánh dấu từng ca là đã thấy, chưa tái hiện hoặc thiếu môi trường.
4. Chốt quy ước hiện có ở [design.rs](../desktop/src/design.rs). Chữ tối thiểu 12 px, nội dung 15/18 px, nút chính 44 px, nút công cụ và tab 40 px, focus 2 px. Đo tương phản chữ ít nhất 4,5:1 và icon hoặc viền có chức năng ít nhất 3:1. Dùng chữ và hình dạng cùng màu. Chỉ chỉnh thành phần có sai lệch đo được.

## 3. Khám phá

### D1 · P1 đã tái hiện — Bỏ qua, quyền riêng tư và lỗi ghi

**Bằng chứng.** Ở lần đầu, Bỏ qua và nút chính khi chưa chọn chủ đề đều có thể gửi danh sách rỗng cùng trạng thái gợi ý. Khi máy chủ trả 503, cả hai đường đều bị chặn. Esc không thoát được. [Ảnh sau khi bấm Esc](../.impeccable/critique/SpaceLess-UI-2026-12-26.html#skip-esc)

**Bố cục đề xuất.** Tiêu đề “Bạn quan tâm đến chủ đề nào?” → mô tả “Chọn để nhận gợi ý kênh. Bạn có thể thay đổi sau.” → chín chủ đề có dấu tích → công tắc riêng kèm giải thích → **Bỏ qua** và **Khám phá kênh**. Tên quyền là “Cho phép gợi ý hồ sơ của tôi”. Nội dung giải thích là “Người cùng kênh công khai có thể thấy bạn trong Gợi ý kết bạn. Bạn có thể tắt tại đây hoặc trong Cài đặt.” Hiển thị trạng thái bằng chữ và vị trí công tắc.

| Tình huống | Hành vi dự kiến | Bằng chứng cần có |
|---|---|---|
| Chưa có lựa chọn, tải thành công | Hiện hộp thoại một lần. Giữ nguyên đích lời mời. Nếu hộp xác nhận lời mời đang mở, xử lý xong rồi mới hiện sở thích. | Không có hai hộp chồng nhau. Đóng xong về đúng nơi. |
| Không lấy được sở thích | Khi chưa biết đây có phải lần đầu, cho vào ứng dụng và thử lại ở lần phù hợp. Nếu đã biết là lần đầu, cho phép bỏ qua dù danh mục chưa tải. | Lỗi mạng của Khám phá không chặn việc dùng phần còn truy cập được. Không suy diễn người cũ đã bật. |
| Bỏ qua hoặc Esc | Đóng tại máy, không gửi yêu cầu ghi chủ đề hay quyền. Khôi phục điểm đặt bàn phím. | Mạng ngắt hoặc 503 vẫn đóng được. Không có yêu cầu ghi do nút này sinh ra. |
| Chọn Khám phá kênh khi không chọn chủ đề | Mở danh sách chung, không ghi đè quyền. Nếu mất mạng, có Thử lại và Về Tổng quan. | Không quay về hộp bắt buộc. Lời mời đang chờ vẫn truy cập được. |
| Chọn chủ đề rồi lưu | Chỉ lưu chủ đề. Thành công thì vào gợi ý phù hợp. Lỗi giữ lựa chọn để thử lại, vẫn cho đóng. | Không ghi lặp khi bấm liên tiếp. Phản hồi đến muộn không kéo người dùng khỏi trang mới. |
| Bật hoặc tắt công tắc | Gửi riêng thay đổi quyền, hiện “Đang lưu…”. Khi thành công cập nhật cả Khám phá và Cài đặt. | Tài khoản đã tắt vẫn tắt sau khi lưu chủ đề, bỏ qua, mở lại hoặc đổi thiết bị. |
| Đổi quyền khi mất mạng hoặc hết thời gian chờ | Báo “Chưa xác nhận được thay đổi. Hồ sơ của bạn có thể vẫn được gợi ý.” Cho Thử lại và đóng. Đọc lại trạng thái máy chủ khi nối lại. | Không thông báo thành công giả. Nếu đóng, vẫn có thông báo kèm đường về cài đặt. Không tự gửi lại một thay đổi cũ. |

**Đề xuất về phạm vi lưu.** Ghi nhận đã bỏ qua theo tài khoản trên thiết bị, không hỏi lại sau mỗi lần mở ứng dụng. Máy khác chưa có dấu này có thể hỏi lại nếu máy chủ chưa có lựa chọn. Giữ lối mở lại từ Khám phá và Cài đặt. “Bỏ qua” không hoàn tác một thay đổi quyền mà người dùng đã chủ động lưu. Nếu đang có yêu cầu, việc đóng chỉ đóng giao diện, kết quả vẫn phải gắn đúng tài khoản. Không cần cơ chế đồng bộ ngoại tuyến mới.

**Điểm đối chiếu.** [workspace.rs](../desktop/src/workspace.rs), [discover.rs](../desktop/src/workspace/discover.rs), [saved.rs](../desktop/src/saved.rs), [personal.rs](../desktop/src/workspace/personal.rs), [API sở thích](../server/cloudflare-api/src/discovery.rs) và [quy tắc đề xuất](../server/migrations/0013_discovery.sql). Máy chủ đã có mặc định bật. Thử cập nhật từng trường độc lập trước khi đề xuất bất kỳ thay đổi API nào.

### D2 · P2 đã tái hiện — Xem trước rồi quay về đúng chỗ

1. Trước khi mở chi tiết, ghi nhận loại danh sách, bộ lọc, trang, dấu phân trang, mã kênh, vị trí cuộn và nút đã mở. Khi vào chi tiết, giữ nhận diện kênh, bìa màu, lý do đề xuất và số người hoạt động. Đặt **Quay lại danh sách** trước tiêu đề và **Tham gia kênh** cạnh thông tin chính.
2. Esc đóng lớp đang nổi trước. Khi chỉ còn chi tiết, Esc và nút quay lại trả về cùng một thẻ và focus. Không tải lại trang đầu nếu danh sách còn hợp lệ. Không tính thêm lượt hiển thị chỉ vì dựng lại thẻ.
3. Nếu thẻ bị ẩn, đã tham gia, hết quyền hoặc danh sách hết hạn, chọn mục hợp lệ gần nhất. Khi buộc phải tải lại từ đầu, giải thích ngắn và vẫn cho thao tác. Không để lộ nội dung kênh đã bị thu hồi quyền.
4. Sau khi tham gia thành công, mở kênh phù hợp. Nếu thất bại, giữ chi tiết và đường quay lại. Bấm hai lần không tạo hai yêu cầu tham gia.

**Đạt khi** mở thẻ giữa trang 2, đổi kích thước cửa sổ, quay lại bằng chuột và Esc đều thấy đúng kênh, bàn phím tiếp tục từ thẻ đó. Thử thêm dữ liệu hết hạn và mất mạng khi mở chi tiết. Đối chiếu [discover.rs](../desktop/src/workspace/discover.rs), [workspace.rs](../desktop/src/workspace.rs) và [kiểm thử Khám phá](../server/cloudflare-api/discovery-checks.mjs).

### D3 · Hoàn thiện danh sách, gợi ý bạn và công bố kênh

- **Thẻ kênh.** Giữ bìa màu và ảnh thật. So sánh chiều cao hiện tại khoảng 134 px với mẫu gọn khoảng 96–112 px. Chọn mẫu cho thấy nhiều thông tin hữu ích hơn mà vẫn giữ chủ thể ảnh. Tên kênh tối đa hai dòng, lý do đề xuất đứng trước mô tả. Dùng “6 người hoạt động trong 7 ngày” khi dữ liệu đếm người. Đặt Xem trước và Ẩn cùng hàng, vùng bấm tối thiểu 40 px. Kiểm tra lưới hai và ba cột, ảnh lỗi, tên dài và hàng cuối thiếu thẻ.
- **Gợi ý kết bạn.** Hiện tên, số kênh chung và định danh công khai nếu được phép. Phản hồi hiện có chỉ cung cấp mã, tên và số kênh chung. Không đưa mã nội bộ ra màn hình. Nếu chưa thể phân biệt hai người, thêm đường xác minh hồ sơ khi có quyền. Nếu vẫn thiếu dữ liệu, ghi rõ phụ thuộc API trước khi cam kết hiển thị tên đăng nhập. Kiểm tra ẩn, hoàn tác, đã gửi, đã chặn, hết gợi ý và gửi thất bại.
- **Chủ kênh.** Tại Cài đặt Khám phá, tách quyền công bố kênh khỏi quyền gợi ý cá nhân. Nêu điều kiện chưa đủ trước nút bật. Hiện số chủ đề đã chọn trong giới hạn 1–3 và số thẻ trong giới hạn 5. Khi bị từ chối hoặc mất quyền giữa chừng, giữ phần nhập phù hợp và giải thích cách xử lý.
- **Trợ năng.** Tên đọc của mỗi nút có đối tượng, chẳng hạn “Xem trước Hội mê nhạc Việt”. UI Automation đọc được trạng thái đã chọn, đã ẩn, đang tải và kết quả gửi. Ẩn thẻ chuyển focus tới thẻ kế tiếp, hoàn tác trả đúng thẻ.

**Đạt khi** phân biệt được mục tiêu trước khi kết bạn, người không đủ quyền không thể công bố kênh, không có nhãn trống hoặc chữ “null”, không có thao tác chỉ nhận ra bằng màu. Đối chiếu [manage.rs](../desktop/src/workspace/manage.rs) và [discovery.rs](../server/cloudflare-api/src/discovery.rs).

## 4. Mochi

### M1 · P1 cần kiểm chứng — Bảng trợ lý và cuộc gọi đồng thời

**Xác minh trước.** Mã mới đặt bảng rộng 344 px. Ở chiều cao 700 px, bảng có nội dung có thể kéo từ y≈80 đến y≈680, trong khi thanh gọi ở ảnh cũ bắt đầu tại y≈619. Đây là giả thuyết bố cục. Nếu bản mới không chồng lấn và nhấn được mọi điều khiển, chỉ bổ sung ca hồi quy.

| Trạng thái | Người dùng cần nhìn thấy và làm được |
|---|---|
| Chưa gọi trợ lý | Nút Gọi Mochi trên thanh bên và mô tả sử dụng mic. Khi ẩn, có đường bật lại trong Cài đặt. |
| Đang kết nối, đang nghe, đang trả lời | Nhãn ngắn, mic Mochi và Ngắt Mochi. Vạch âm lượng chỉ bổ trợ. Khi giảm chuyển động, trạng thái chữ vẫn đủ rõ. |
| Đang ở phòng thoại | Một nhãn cho mic phòng và một nhãn cho mic trợ lý. Ctrl+Shift+M chỉ đổi mic phòng. Ngắt Mochi giữ nguyên phòng. Ctrl+Shift+L rời phòng ngay và không biến thành lệnh ngắt trợ lý. |
| Mở rộng, chọn người hoặc chuẩn bị chia sẻ | Mép dưới bảng dừng trước vùng điều khiển và thông tin cuộc gọi. Cuộn phần lịch sử bên trong, giữ nút chọn hoặc hủy trong vùng nhìn. Không tự bật chia sẻ hay micro. |
| Mất kết nối hoặc mất thiết bị | Nêu thiết bị hay kết nối gặp vấn đề, cung cấp đường thử lại hoặc mở Cài đặt. Không thay đổi trạng thái cuộc gọi còn lại. |

**Nếu tái hiện.** Tính vùng khả dụng từ bố cục thật sau khi trừ thanh gọi, thông báo và phần đầu, thay vì trừ một chiều cao cố định. Ở cửa sổ hẹp ưu tiên giữ điều khiển phòng, thu phần lịch sử trước. Esc trở về lớp trước, không tự ngắt hai phiên. Lệnh cần chọn người hoặc nguồn phải có Hủy rõ ràng.

**Đạt khi** chuột và Tab đều tới được mic, thiết bị, rời phòng và ngắt trợ lý khi có lịch sử dài, người trùng tên hoặc đang chọn nguồn. Thử khi đang ở chat, Khám phá và Cài đặt, với cả bốn tổ hợp bật/tắt hai mic. Kiểm tra trạng thái thực của từng đầu nhận trên môi trường thử có phép.

Đối chiếu [mochi_ui.rs](../desktop/src/workspace/mochi_ui.rs), [mochi.rs](../desktop/src/workspace/mochi.rs), [voice.rs](../desktop/src/workspace/voice.rs), [rail.rs](../desktop/src/workspace/rail.rs) và [workspace.rs](../desktop/src/workspace.rs).

### M2 · P2 từ mã — Biết Mochi đã gửi gì, cho ai

| Tình huống | Phản hồi và quy tắc |
|---|---|
| Lệnh đủ rõ, đích duy nhất | Giữ gửi ngay. Hiện “Đang gửi cho Minh Anh…” rồi “Đã gửi cho Minh Anh” khi có xác nhận. Với phòng, nêu tên phòng và kênh nếu cần phân biệt. |
| Thiếu đích hoặc nội dung | Hỏi đúng phần còn thiếu. Chưa gửi khi dữ liệu chưa đủ. |
| Nhiều người trùng tên | Hiện đoạn nội dung sắp gửi trong bảng mở rộng, tên và định danh từng người, nút Hủy. Chỉ gửi một lần khi chọn đúng người. |
| Đã gửi | Có **Xem tin** tới đúng tin khi có mã tin. Nếu chỉ xác định được cuộc trò chuyện, dùng **Mở trò chuyện**. Không tự chuyển màn hình hoặc làm mất nháp. |
| Mạng đứt sau khi gửi | Hiện “Chưa xác nhận được. Mở trò chuyện để kiểm tra.” Tra lại kết quả trước khi thử lại. Không tự gửi lần hai. |
| Mất quyền, thu hồi hoặc chặn | Báo nguyên nhân phù hợp, không mở nội dung không còn được phép xem. |

Khi thu nhỏ, chỉ hiện đích và kết quả, không đưa nội dung riêng tư lên thanh nổi. Khi mở rộng, có thể hiện đoạn trích. Tránh đọc lặp thông báo mỗi lần vẽ lại.

**Phụ thuộc kỹ thuật.** [Hàm gửi dùng chung](../desktop/src/workspace/chat/forward.rs) hiện bỏ qua nội dung trả về. [Máy chủ tin nhắn](../server/cloudflare-api/src/messages.rs) trả về bản ghi tin. Trước tiên kiểm tra mã tin và mã phòng trong cả phản hồi gửi mới lẫn gửi lại. Tận dụng dữ liệu có sẵn, giữ nguyên hành vi chuyển tiếp. Không gắn Xem tin với “tin mới nhất” vì tin khác có thể đến trước khi mở.

**Đạt khi** mỗi lệnh hợp lệ tạo đúng một tin ở đúng đích, không báo thành công sớm, Hủy không gửi và Xem tin vẫn tìm đúng tin khi có tin mới xen vào. Thử tin riêng, tin kênh, trả lời, tên trùng dấu và không dấu, chuyển phòng trong lúc chờ và lỗi mạng. Kiểm tra cả giao diện thu nhỏ và mở rộng.

### M3 · Giọng, lịch sử và khả năng tự khám phá

1. Giữ màu nhận diện Mochi và nhãn trạng thái bằng chữ. Khi đang hoạt động, nhãn trợ năng trên thanh bên mô tả hành động mở rộng hoặc thu nhỏ thay vì mời gọi lại.
2. Với năm giọng hiện có, đề xuất nút Nghe thử bằng cùng một câu tiếng Việt, dừng được và không đổi giọng cuộc gọi khi chưa chọn. Kiểm tra khả năng phát mẫu và chi phí trước. Nếu thiếu nguồn mẫu phù hợp, giữ tên giọng và hướng dẫn đổi hoặc hoàn nguyên, không tự gán đặc tính chưa nghe.
3. Làm rõ khác biệt giữa ẩn trợ lý, ngắt phiên và xóa lịch sử. Giữ xác nhận trước khi xóa, nêu việc đặt lại tên và kết thúc phiên. Kiểm tra đổi tài khoản không lộ lịch sử cũ.
4. Bổ sung F1 với ba ví dụ thực hiện được, phân biệt mic phòng với mic Mochi, dừng trợ lý, hủy chọn người và mở lại trợ lý đã ẩn.

**Đạt khi** người mới tìm được cách bật, tắt và xem kết quả mà không cần biết tên công nghệ phía sau. Thử lại sau mất thiết bị và đăng nhập tài khoản khác. Đối chiếu [assistant](../desktop/src/assistant), [personal.rs](../desktop/src/workspace/personal.rs) và [find.rs](../desktop/src/workspace/find.rs).

## 5. Các luồng còn lại

Các mã dưới đây trỏ tới [gpui-parity.md](gpui-parity.md). Mục “giữ và kiểm tra” bảo vệ hành vi đã có. Chỉ mở việc sửa khi phát hiện sai lệch. Không coi mọi ca trong bảng là lỗi hiện hữu.

### Đợt 3 · Sử dụng hằng ngày

| Phạm vi | Công việc cụ thể | Nghiệm thu |
|---|---|---|
| Hệ thống 001–006 | Giữ khác biệt giữa bảo trì, mất mạng và kết nối lại. Ưu tiên một hành động Thử lại phù hợp. Kiểm tra mở ứng dụng lần hai và nhận liên kết khi đang nhập. | Khôi phục đúng cửa sổ, không mất nội dung đang gõ. Lỗi không tích chồng. Nhập và sửa chữ tiếng Việt không làm mất dấu. |
| Tài khoản 007–021 | Giữ vòng lặp, nhãn ngoài ô và lỗi tại trường. Kiểm tra đăng ký, tên đăng nhập Google lần đầu, hủy Google, khôi phục, đổi mật khẩu, phiên hết hạn và đăng xuất có nháp. | Biểu mẫu hẹp cuộn tới lỗi đầu. Nhấn Enter liên tiếp chỉ gửi một lần. Liên kết hết hạn có cách lấy thư mới. Đăng nhập xong trở về đúng lời mời, không lẫn tài khoản. |
| Tổng quan, điều hướng và đồng bộ 022–029 | Đồng nhất **Tìm nhanh** với Ctrl+K, tách ý nghĩa khỏi Khám phá và Tìm tin. Khi chưa có nhóm, ưu tiên lời mời đang chờ hoặc tham gia kênh. Khi đã có nhóm, giữ đường về nơi gần nhất. Hạn chế hai cột cùng cắt mất phần phân biệt tên kênh. | Tìm không dấu, hai kênh trùng tiền tố, người dùng chỉ bàn phím, đóng bảng thành viên và nối mạng lại đều giữ đúng đích. Tên đầy đủ truy cập được bằng bàn phím và UIA. |
| Kênh và phòng 030–054 | Đưa **Tạo kênh** và **Tham gia kênh** lên đầu Thêm kênh. Nếu đã mở liên kết mời, đi thẳng tới xem và xác nhận. Rà vai trò chủ, điều hành, thành viên, phòng riêng, chuyển quyền, xóa và rời kênh. | Người có mã không phải đi qua bước chọn ảnh. Mã hết hạn cho nhập lại. Không tự gia nhập. Mất quyền khi đang thao tác có thông báo, không hiển thị thành công sai. |
| Bạn bè, tin riêng 055–068 | Phân biệt đã gửi, chờ phản hồi, bị chặn, đã hủy bạn và người trùng tên. Giữ tên đầy đủ hoặc định danh được phép tại điểm hành động. | Không gửi trùng, mở đúng cuộc trò chuyện, lịch sử và quyền gửi tuân theo quan hệ hiện tại. Không tiết lộ chi tiết chặn của người khác. |
| Thông báo và lời mời | Giữ Thử lại tại chỗ. Mở mục tới đúng tin hoặc lời mời. Hiện trạng thái rỗng, chưa đọc và nội dung đã bị gỡ. Đặt thông báo tạm tránh che tab Khám phá, ô soạn và điều khiển gọi. | Đóng hộp thoại trả lại focus. Lỗi tải không đồng nghĩa không có thông báo. Không đánh dấu đã xử lý khi yêu cầu thất bại. |
| Tin nhắn 069–096 | Giữ cột chat, mốc thời gian và tin cuối gần ô soạn. Rà nháp theo đích, trả lời, sửa, xóa, chuyển tiếp nhiều nơi, biểu cảm, tìm kiếm, đọc F6, nhảy về tin và gửi lại. | Gõ Telex, VNI hoặc IME đang ghép dấu không gửi sớm. Chuyển kênh rồi quay lại giữ nháp và vị trí. Mất mạng, gửi lại và chuyển tiếp lỗi một phần không tạo tin trùng. |
| Tệp, liên kết và trình phát trong chat | Kiểm tra tải lên, hủy, quá giới hạn, tên dài, xem trước lỗi, lưu tệp, ảnh, MP3 và MP4. Phân biệt mở ngoài, tải xuống và phát tại chỗ. | Điều khiển phát và tua dùng được bằng phím. Lỗi có bước tiếp theo. Đóng xem trước trở về đúng tin, không thay bản nháp. |
| Cài đặt 127–135 và F1 | Tìm được quyền riêng tư Khám phá, bật lại Mochi, thiết bị, hồ sơ, chữ lớn, tương phản, giảm chuyển động, chính tả và giờ. Đồng nhất nhãn giữa ô tìm kiếm, tiêu đề và F1. | Tìm không dấu dẫn đúng mục. Cài đặt giữ đúng phạm vi tài khoản hoặc thiết bị. Đổi giao diện khi đang gọi vẫn thấy mic và đường về cuộc gọi. |
| Web 136–138 và trang trả về đăng nhập | Ở 320 px, điều chỉnh lề hoặc xuống dòng nút sao chép. Giữ mã mời có thể chọn thủ công. Phân biệt đúng tên ứng dụng đích trong hai luồng đặt lại mật khẩu. Nút yêu cầu thư mới cần nói rõ sẽ mở ứng dụng. | Không cuộn ngang, không mất ký tự cuối của mã. Kiểm tra clipboard bị từ chối, chưa cài ứng dụng, liên kết thiếu hoặc sai, mở đúng giao thức. Cuộn dọc hợp lệ. Không nới chính sách bảo mật để phục vụ kiểm thử. |

**Vị trí chính.** [Đăng nhập](../desktop/src/login.rs), [tài khoản](../desktop/src/account.rs), [khung làm việc](../desktop/src/workspace), [chat](../desktop/src/workspace/chat), [trang mời và khôi phục](../web), [trang trả về](../desktop/src/net/return.html).

### Đợt 4 · Cộng tác thời gian thực

| Phạm vi | Thao tác và trạng thái cần thử | Nghiệm thu |
|---|---|---|
| Thoại, camera và chat trong phòng 097–112 | Vào phòng, chuyển phòng, người thứ hai tham gia, đổi mic, từ chối camera, rút thiết bị, mất kết nối, chuyển sang chat chỉ đọc và Cài đặt. Lặp lại khi Mochi hoạt động. | Nhãn mô tả đúng hành động tiếp theo. Giữ sáu điều khiển, phím tắt và đường về phòng. Không tự bật thiết bị khi nối lại. Ngắt nhanh không bị hộp xác nhận chặn. |
| Chia sẻ màn hình 113–119 | Chọn cửa sổ hoặc màn hình, nguồn biến mất, tải lại, âm thanh có và không, chất lượng, hủy trước khi phát, dừng và chọn nguồn qua Mochi. | Khóa nút khi chưa chọn nguồn hợp lệ. Bên nhận chỉ thấy đúng nguồn được chọn, nghe đúng tùy chọn. Dừng chia sẻ vẫn giữ cuộc gọi. Kiểm tra trên hai máy. |
| Bảng trắng 120–126 | Hai người cùng vào, vẽ, thêm chữ có dấu và ảnh, hoàn tác, làm lại, thu phóng, xem hết, ẩn rồi mở lại, xung đột và kết nối lại. | Hai máy nhìn thấy cùng kết quả sau đồng bộ. Không mất nét đã xác nhận hoặc ghi đè im lặng. Người dùng phân biệt ẩn bảng với kết thúc. Phím tắt không gửi tin chat khi đang nhập chữ trên bảng. |

**Vị trí chính.** [Điều khiển thoại](../desktop/src/workspace/voice.rs), [thiết bị và kết nối](../desktop/src/voice), [chọn nguồn](../desktop/src/workspace/share.rs) và [bảng trắng](../desktop/src/workspace/board.rs). Ảnh từ thiết bị giả lập chỉ chứng minh giao diện. Khả năng thu, phát và đồng bộ cần bằng chứng ở cả hai đầu.

## 6. Kiểm thử và quyết định phát hành

### Ma trận tối thiểu

| Trục kiểm tra | Phạm vi | Bằng chứng |
|---|---|---|
| Kích thước | Hai luồng P1 ở 760 × 700 và 1100 × 790 tại 100%, 125%, 150%. Kiểm tra thêm phóng to, kéo qua ngưỡng rộng 940 px và chuyển màn hình. Các luồng còn lại có ảnh hẹp và mặc định, thêm DPI cao khi bố cục thay đổi. | Ảnh cùng trạng thái và dữ liệu, có kích thước logic, DPI và mã bản dựng. Kiểm tra nhấn được, không chỉ nhìn thấy. |
| Bàn phím và tiếng Việt | Tab, Shift+Tab, Esc, Enter, Ctrl+K, F1, F6, phím mic và ngắt nhanh. Thử Telex, VNI, IME Windows với chat, tên kênh và bảng trắng. | Nhật ký phím, focus trước và sau hộp thoại, nội dung đầu ra đúng. Không có vòng focus kẹt, mất nháp hoặc gửi sớm. |
| Trợ năng | Chữ lớn, tương phản cao, giảm chuyển động, Windows UI Automation, NVDA và Narrator. Kiểm tra tab, công tắc, tên nút lặp, trạng thái gửi và lỗi. | Số đo tương phản, cây UIA, ghi nhận lời đọc và thứ tự. Không suy kết quả trình đọc màn hình từ ảnh. |
| Lỗi và dữ liệu | Lần đầu, rỗng, đang tải, thành công, mất mạng, 503, phản hồi muộn, hết quyền, trùng tên, danh sách dài, đổi tài khoản. | Chuỗi thao tác, kết quả mong đợi và thực tế, yêu cầu ghi phát sinh đã loại dữ liệu riêng tư. |
| Web | 320 × 568, 375 × 667, 1280 × 800. Tăng cỡ chữ và dùng bàn phím. | Ảnh, lề, cuộn ngang, đích liên kết và thử sao chép. Bộ dò HTML chỉ áp dụng cho phần web. |
| Hiệu năng và dữ liệu thật | So sánh cùng máy, cùng tập hội thoại dài, danh sách thông báo, bìa tải chậm và lịch sử Mochi. Thiết bị thật và hai máy cho luồng cộng tác. | So thời gian phản hồi, cuộn và đổi phòng với mốc đợt 0. Ghi riêng hiện tượng chậm lặp lại, không suy diễn từ một ảnh. |

### Bộ bằng chứng cho mỗi thay đổi

- Mỗi việc ghi mã luồng, phiên bản, trạng thái ban đầu, thao tác, kết quả mong đợi, kết quả thực tế, ảnh trước và sau, lỗi còn lại và người chấm. Nếu chưa chạy, ghi **chưa kiểm chứng**.
- Tận dụng các kịch bản trong [desktop](../desktop) như `verify-startup.mjs`, `verify-window.ps1`, `verify-accessibility.ps1`, `verify-rooms.mjs`, `verify-images.mjs`, `verify-web.mjs` và các kiểm thử liên quan trong [cloudflare-api](../server/cloudflare-api). Bổ sung ca D1–D3, M1–M3 tại nơi kiểm tra tương ứng. Không coi việc chạy một kịch bản là bằng chứng cho toàn bộ bảng.
- Dùng tài khoản kiểm thử riêng. Chỉ dùng môi trường triển khai hoặc ghi dữ liệu ngoài máy khi được phép. Đánh dấu phụ thuộc chưa giải quyết nếu cần đổi hành vi API, schema hoặc có chi phí phát mẫu giọng. Không đưa token, mật khẩu, âm thanh cá nhân hay tin thật vào bộ bằng chứng.
- Kiểm tra khả năng tự sử dụng với nhóm nhỏ đề xuất gồm hai người mới, hai người thường xuyên vừa gọi vừa chat và một người chủ yếu dùng bàn phím hoặc trình đọc màn hình. Quan sát năm việc gồm bỏ qua khi mất mạng, tắt gợi ý, quay lại đúng thẻ, xác định người vừa nhận tin và tắt đúng mic. Ghi chỗ bấm sai, cần nhắc hoặc bỏ cuộc. Bất kỳ lần gửi nhầm, bật nhầm mic hoặc báo sai quyền đều cần điều tra trước phát hành. Đây là thử nghiệm định tính, chưa có người tham gia thực tế.

### Ngưỡng hoàn thành

1. Theo [quy tắc GPUI](gpui-rewrite-prompt.md#vòng-giám-khảo), từng luồng được chấm phải đạt **ít nhất 32/40 và không còn P0 hoặc P1**. Điểm tổng không bù cho một luồng còn lỗi lớn. Hai P1 ban đầu cần bằng chứng riêng, trong đó M1 có thể kết thúc bằng xác nhận không tái hiện trên bản mới.
2. Giữ giám khảo từng luồng theo [lịch sử QA](gpui-design-qa.md). Lượt toàn dự án vừa rồi có `/root/design_review` phụ trách đánh giá thiết kế và `/root/detector_review` phụ trách bằng chứng kỹ thuật. Không tự đổi giám khảo luồng cũ. Gọi lại đúng người khi có ảnh mới, ghi rõ nếu phải bàn giao.
3. Sau mỗi vòng, ghi từng mục **đã sửa / sửa một phần / còn lỗi / chưa đủ bằng chứng**, điểm mới và lý do. Sau ba vòng chưa đạt, dừng và báo các vấn đề còn lại. Chấm lại toàn dự án trên cùng thang 40 để so với mốc 26.
4. Khi phát hiện hồi quy, cô lập thay đổi theo luồng và trở lại hành vi ổn định của phần đó. Giữ lựa chọn riêng tư đã được máy chủ xác nhận và bản nháp hiện có. Không đánh dấu đạt cho cuộc gọi thật, đồng bộ bảng trắng, trình đọc màn hình hoặc phát hình nếu mới có dữ liệu mô phỏng.

**Điểm bắt đầu sau khi duyệt** — Thực hiện đợt 0, sau đó D1 và xác minh M1. Tài liệu này chỉ lập kế hoạch. Chưa chỉnh mã, cấu hình, hợp đồng API hay dữ liệu.
