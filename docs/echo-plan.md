# SpaceLess Echo — Bản đề xuất để cân nhắc

**16/12/2026 · Chưa quyết định triển khai.** Không dùng AI cloud hay mô hình cài trên máy. Máy người nghe xử lý âm thanh bằng Rust, vẫn cần CPU và RAM. Không có phí API AI. Chi phí hạ tầng thoại hiện tại vẫn áp dụng.

## Giá trị và lý do có thể hoãn

Người đang chơi game có thể nghe lại riêng câu của Nam bị hai người khác nói đè, sau đó bắt kịp đoạn đang nói. Không ai trong phòng phải dừng lại. Bản chính thức đầu tiên có đủ tua lại, nghe riêng và lần lượt, tạm dừng, tự bắt kịp.

**Khuyến nghị nếu muốn thử** — Kiểm chứng trước hai rủi ro bằng dữ liệu âm thanh giả lập và mẫu giao diện xin phép. Người nghe có hiểu rõ hơn khi phát lần lượt không? Cả nhóm có chấp nhận cơ chế đồng thuận mỗi khi thay đổi thành viên không? Nếu ít phòng có thể duy trì đồng thuận, nên hoãn phát triển đầy đủ thay vì giảm yêu cầu riêng tư.

## Đồng thuận toàn phòng

- Mặc định tắt. Một người đề nghị, mọi người có 60 giây để đồng ý. Hộp thoại nêu thời lượng, nơi lưu, quyền nghe lại và cách rút đồng ý. Chỉ hiện tổng số phiếu, không công khai người từ chối.
- Chỉ bật khi toàn bộ phiên thoại thật đang kết nối đồng ý. Không đếm luồng chia sẻ màn hình như người mới. Client cũ, thiếu phản hồi, từ chối hoặc danh sách chưa khớp đều chặn kích hoạt. Không giữ sẵn âm thanh trong lúc chờ.
- Người vào, rời, rút đồng ý, chuyển phòng hoặc mất kết nối làm phiên hết hiệu lực. Dừng phát, xóa bộ đệm và đoạn phát đang chờ. Muốn bật lại phải có phiên đồng thuận mới. Không nghe lại trước thời điểm kích hoạt.
- Server quản lý mã phiên, phiên bản danh sách và phiếu theo phiên thoại. Client đối chiếu cả sự kiện LiveKit và WebSocket. Quyền có hiệu lực tối đa 10 giây, làm mới mỗi 5 giây. Dừng ngay khi biết có thay đổi hoặc mất kênh điều khiển. Nếu tín hiệu thu hồi bị trễ mà chưa phát hiện mất kết nối, thời hạn quyền giới hạn khoảng chờ. Không hứa thu hồi tức thời trên máy chưa nhận tín hiệu.
- Server không nhận bản sao âm thanh dành cho Echo. Ứng dụng không xuất tệp, lưu PCM vào log hoặc gửi telemetry âm thanh. Giới hạn này áp dụng cho client chính thức, không ngăn được phần mềm ghi ngoài hoặc cơ chế phân trang bộ nhớ Windows.

## Trải nghiệm bản đầu

| Chức năng | Hành vi dự kiến |
|---|---|
| Tua lại | Kéo dòng thời gian hoặc lùi 5/10 giây. Tốc độ 1×, 1,25×, 1,5× và 2×. Nút LIVE luôn có sẵn. |
| Nghe riêng | Chọn thành viên để nghe đoạn gần nhất hoặc chọn đoạn trên dòng thời gian của họ. |
| Nghe lần lượt | Gom các đoạn chồng ít nhất 200 ms, lần lượt phát theo thời điểm bắt đầu, hiển thị tên và cho phép bỏ qua. |
| Tạm dừng và bắt kịp | Tiếp tục giữ đệm khi chủ động tạm dừng. Hiển thị độ trễ, báo phần đã hết hạn. Phát nhanh giữ cao độ rồi chuyển mượt về trực tiếp. |

Thanh điều khiển thu gọn đặt cạnh mic và tai nghe. Bảng mở rộng có trục thời gian chung và từng hàng người nói. Hiển thị rõ trạng thái Echo và độ trễ trên mọi màn hình. Phím đề xuất gồm Alt+Q nghe lại, Alt+Left lùi 10 giây, Alt+P tạm dừng, Alt+L về trực tiếp, Alt+R nghe lần lượt. Cho phép đổi phím, mặc định chỉ khi ứng dụng có tiêu điểm.

Khi nghe lại hoặc tạm dừng, tạm ngắt phát mic. Chủ động bật mic sẽ về LIVE trước khi truyền. Chỉ khôi phục mic trước đó khi người dùng không thay đổi lựa chọn và vẫn trong cùng phiên. Tắt tai nghe sẽ dừng lưu và xóa bộ đệm cá nhân, khác với tạm dừng chủ động.

## Tích hợp kỹ thuật nếu được duyệt

- Mở rộng phiên thoại hiện có. API dự kiến dưới `/api/v1/rooms/{room_id}/voice/echo` gồm GET trạng thái, POST `request`, PUT và DELETE `consent`. Server xác thực phiên, phiên bản thành viên và trạng thái. Sự kiện `VOICE_ECHO_STATE` đồng bộ thay đổi. Phiếu cũ không dùng lại được.
- Desktop dùng tên nội bộ `VoiceReplay` để tránh trùng bộ khử vọng `Echo`. Tách bản sao luồng micro từ xa theo nguồn trước bộ trộn LiveKit. Không lấy giọng mình, âm báo, âm thanh màn hình hoặc nguồn đặt âm lượng 0. Xóa phần của nguồn khi người nghe đặt âm lượng 0.
- Giữ đường phát trực tiếp 48 kHz stereo. Bộ đệm vòng riêng theo người, PCM 16-bit mono 24 kHz, khung 10 ms, đồng hồ đơn điệu chung. Mỗi luồng 60 giây chiếm 2,88 MB PCM. Giới hạn toàn bộ Echo 128 MiB gồm cả vùng tạm. Rút ngắn đồng đều nếu cần, hiện thời lượng thật, từ chối bật nếu dưới 10 giây.
- Phân đoạn theo năng lượng, giữ thêm 150 ms trước và 250 ms sau đoạn nói, gộp khoảng im dưới 400 ms, chia đoạn dài hơn 15 giây. Đây là ranh giới âm thanh ước lượng. Không nhận dạng lời nói.
- Bắt kịp bằng WSOLA, rút ngắn khoảng lặng dài hơn 500 ms. Tốc độ 1,75× khi chậm trên 20 giây, 1,5× từ 5 đến 20 giây, 1,25× từ 1 đến dưới 5 giây, dưới 1 giây chuyển về LIVE. Tiếp tục tiêu thụ luồng trực tiếp khi phát lại để tránh âm thanh cũ tồn đọng.
- Xử lý chuyển đổi và tăng tốc ngoài callback âm thanh. Cấp dữ liệu thực sự phát ra loa cho bộ khử vọng hiện có. Không phát lại qua đường truyền mic hoặc đường chia sẻ màn hình của ứng dụng.

## Lộ trình và điều kiện phát hành

Ước tính 5–7 tuần công cho một kỹ sư quen dự án. Có thể dừng sau bước kiểm chứng đầu.

| Giai đoạn | Mốc kiểm chứng |
|---|---|
| Tuần 1 | Đo CPU, RAM, độ trễ gốc. Thử âm thanh chồng và giao diện đồng thuận. |
| Tuần 2 | Phiên đồng thuận, bộ đệm vòng, xóa dữ liệu và tua lại. |
| Tuần 3–4 | Nghe riêng, nghe lần lượt, tạm dừng, tự bắt kịp và kiểm tra khử vọng. |
| Tuần 5–6 | GPUI, phím tắt, thiết bị, mất mạng, kiểm thử tải liên tục 8 giờ. |
| Tuần 7 | Staging và kiểm tra ít nhất ba máy Windows thật với loa và tai nghe. |

- Dùng tín hiệu PCM xác định trước và bộ thử phòng hiện có. Không lưu mẫu trước đồng thuận, không đưa thêm mẫu phát lại vào thiết bị sau khi client xử lý thu hồi. Thử người mới, người rời, client cũ, WebSocket mất riêng, LiveKit reconnect, phiếu trễ và rút đồng ý giữa đoạn.
- Mục tiêu sai lệch tua ≤100 ms, đồng bộ tương đối ≤50 ms so với thời điểm nhận, độ trễ trực tiếp tăng tại p95 ≤10 ms. Với 10 nguồn, CPU tăng ≤3 điểm phần trăm khi lưu và ≤8 khi phát trên máy thử đã ghi cấu hình. Không vượt ngân sách RAM, không tăng bộ nhớ liên tục, không tạo tệp âm thanh.
- Thử đổi thiết bị, chỉnh âm lượng, tắt tai nghe, bật mic và chia sẻ màn hình. Kiểm tra GPUI ở 760 × 700, DPI 100–150%, bàn phím và giảm chuyển động. Giữ cùng giám khảo Echo qua các vòng theo [quy trình GPUI](gpui-rewrite-prompt.md#vòng-giám-khảo).
- Triển khai thay đổi server tương thích ngược trước desktop QA và bộ cài Windows. Giữ `voice_echo_enabled` tắt mặc định. Chỉ cho nhóm tự nguyện thử khi đủ bốn chức năng. Tắt cờ sẽ ngừng cấp và gia hạn quyền, phát sự kiện thu hồi, xóa bộ đệm và giữ thoại trực tiếp.
- Sau 14 ngày, đánh giá số phòng đồng thuận, số lần phiên bị ngắt do thay đổi thành viên, số lượt nghe lại mỗi giờ và tỷ lệ dùng lại ở cuộc gọi khác. Mốc tham khảo là ≥30% người đã thử dùng lại. Chỉ lấy số liệu tổng hợp. Bất kỳ vi phạm đồng thuận nào đều chặn phát hành.
