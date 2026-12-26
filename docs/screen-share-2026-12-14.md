# Kiểm thử chia sẻ màn hình Windows ngày 14/12/2026

## Phạm vi

Discord Desktop 1.0.9273 phát nội dung người dùng chọn qua mạng thật. Tài khoản khác xem trên Helium cùng máy. Tách WebRTC Internals sang cửa sổ riêng để hạn chế việc tạm dừng tab. Dùng sáu mẫu liên tục trong 16,697 giây. Bỏ các lượt đổi tab làm bộ đếm đặt lại. Có lượt khác ghi nhận khựng hình, nên không suy rộng kết quả sang cả cuộc gọi.

SpaceLess dùng bản debug Windows với native-screen-share, WebView2 nhận qua LiveKit SFU 1.13.11 cục bộ. Cửa sổ mẫu 2560×1440 hiển thị văn bản cuộn trong một vùng hoặc 20.000 chi tiết dịch chuyển toàn khung. Mỗi dòng lấy trung bình ba khoảng 3 giây, số lần khựng là tổng. Hai ứng dụng khác nguồn, tuyến mạng và tải nền. Không có phép đo đồng bộ độ nét, độ trễ đầu cuối hay điểm chất lượng cảm nhận.

| Đầu nhận và cảnh | Kích thước | FPS giải mã | Mbps video | Giải mã ms/khung | Bộ đệm ms/khung | Lần khựng mới |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Discord H.264 | 720p | ~30 | 3,48 | 0,96 | 112,59 | 0 |
| SpaceLess VP8 ban đầu, chuyển động | 720p | 2,88 | 1,95 | 13,26 | 153,87 | 2 |
| SpaceLess VP8 chế độ thời gian thực, chuyển động | 720p | 6,65 | 2,71 | 6,87 | 55,50 | 2 |
| SpaceLess H.264, chuyển động | 720p | 6,87 | 3,15 | 0,70 | 56,85 | 0 |
| SpaceLess H.264, cuộn chữ | 720p | 28,49 | 3,50 | 0,64 | 83,86 | 0 |
| SpaceLess H.264, cuộn chữ | 1080p | 27,71 | 5,81 | 0,67 | 42,63 | 0 |

[Dữ liệu đo](screen-share-2026-12-14.json) theo thứ tự bảng, với các khóa SpaceLess vp8-sd, motion-sd, hardware-sd, doc-sd và doc-hd. hardware-sd chỉ tên thử nghiệm ưu tiên phần cứng. Cả ba phép đo H.264 của SpaceLess dùng OpenH264 phần mềm. Bitrate nhận tính bằng 8 lần chênh lệch bytesReceived chia thời gian. Không cộng các lớp simulcast ở bên phát. Bộ đệm tính từ chênh lệch jitterBufferDelay chia chênh lệch jitterBufferEmittedCount. Discord tăng 515 khung, 7 gói mất và 0 khung rơi. Thống kê cập nhật theo nhịp riêng nên FPS tức thời 30–31 đáng tin hơn tỷ số 515/16,697 cho mục đích xác định chế độ phát.

## Bằng chứng và quyết định triển khai

REA kiểm tra discord_voice/index.js và bảng import PE. gpu_encoder_helper.exe và discord_voice.node đều dùng Direct3D 11 và DXGI. Bản cài có chuỗi NVENC, QSV, chỉ số bitrate mục tiêu theo lớp, MAINTAIN_RESOLUTION và loopback Windows. Đây là dấu vết khả năng, không xác định được thuật toán riêng của Discord. NVIDIA báo tiến trình Discord mã hóa H.264 1280×720 ở 30 FPS, độ trễ mã hóa 3,70–3,84 ms trong ba lần đọc. Helium báo D3D11VideoDecoder và Opus có in-band FEC. Âm thanh nhận khoảng 45 kbps nhưng totalAudioEnergy bằng 0, chưa đủ đánh giá tiếng.

SpaceLess ưu tiên H.264, giữ hai lớp simulcast và để WebRTC chọn bitrate theo đường truyền. SDK có thể chọn VP8 khi máy không hỗ trợ mã hóa H.264. Trần lớp chính SD/HD lần lượt 3,5 và 6 Mbps. Đây là lựa chọn thử nghiệm của SpaceLess. Khi WebRTC báo CPU quá tải hoặc giới hạn băng thông với bitrate mục tiêu dưới một bit/giây mỗi pixel trong hai mẫu, ứng dụng hạ nhịp cấp hình từ 30 xuống 20 FPS. Năm mẫu bình thường khôi phục 30 FPS. Đã kiểm thử logic bằng Rust, chưa mô phỏng riêng mạng nghẽn. OpenH264 vẫn chủ động bỏ nhiều khung khi toàn cảnh chuyển động.

Âm thanh SpaceLess lấy theo tiến trình cửa sổ. Đầu nhận xác nhận tín hiệu 1100 Hz khoảng −37 dB, tiếng ứng dụng khác 700 Hz dưới −120 dB và hai tín hiệu thoại 250/370 Hz dưới −130 dB trong phép thử cuộn chữ. Điều chỉnh âm lượng, tắt và bật lại tiếng stream không đổi âm lượng cuộc gọi. Đây là phép thử tách nguồn. Lỗi mở hoặc phát âm thanh được báo riêng và giữ video, chưa thử gây lỗi có chủ đích.

[Discord công bố](https://support.discord.com/hc/en-us/articles/360040816151-Go-Live-and-Screen-Share) bản thường tối đa 720p30, Nitro tối đa 4K60. Không có phiên Nitro, chưa xác minh mức bitrate, codec, thuật toán hay chất lượng thực tế ở gói này.
