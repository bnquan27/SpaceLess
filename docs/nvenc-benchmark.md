# Chia sẻ màn hình qua NVENC trên Windows

Ngày 14/12/2026 · RTX 3060 Laptop GPU · [Số liệu từng mẫu](nvenc-benchmark.json)

## Đo cùng nguồn

Cả hai ứng dụng lần lượt chia sẻ cùng một cửa sổ SpaceLess Test Pattern 2560×1440. Nguồn WinForms dùng 20.000 chi tiết chuyển động, bộ đệm kép và bộ hẹn giờ 10 ms. Hai lần phát khác thời điểm nên không đồng bộ từng khung. Discord Desktop 1.0.9273 phát qua mạng tới Helium bằng tài khoản thứ hai. SpaceLess debug phát qua LiveKit cục bộ đến WebView2 trên cùng máy.

| Nguồn | Đầu nhận | FPS giải mã | Mbps video | Khung rơi | Lần khựng mới |
| --- | --- | ---: | ---: | ---: | ---: |
| WinForms | Discord 720p30 | 29,03 | 3,36 | 0 | 0 |
| WinForms | SpaceLess 720p30 | 28,93 | 3,28 | 0 | 0 |
| WinForms | SpaceLess 1440p60 | 30,64 | 2,77 | 0 | 0 |
| WebGL | SpaceLess 1440p60 | 60,06 | 11,87 | 0 | 0 |

Discord tăng 485 khung giải mã, 7.023.170 byte video và 6 gói mất trong 16,709 giây. Trừ bộ đếm đầu và cuối trong WebRTC Internals rồi chia thời gian lấy mẫu. SpaceLess dùng trung bình 5 khoảng xấp xỉ 3 giây. Không ghi nhận gói mất ở các lượt cục bộ. Các tuyến mạng khác nhau nên không dùng các số này để so độ trễ đầu cuối. FPS tương tự không xác nhận độ nét tương đương.

## Giới hạn của nguồn

Ở 1440p, Windows Graphics Capture chỉ cấp khoảng 31–34 khung mới mỗi giây với mẫu WinForms. Để kiểm tra riêng khả năng 60 FPS, chạy [cảnh đường hầm WebGL](screen-motion.html) toàn màn hình 2560×1440. Chromium báo khoảng 165 lần vẽ/giây. NVIDIA xác nhận mã hóa 60 FPS. Đầu nhận đạt 59,53–60,51 FPS, khoảng cách trình bày lớn nhất 24,3 ms. Mục tiêu bitrate tăng từ 8,16 lên 19,62 Mbps trong các mẫu. Đây là thử nghiệm chuyển động tổng hợp ngắn, chưa đo một game thương mại khi GPU bão hòa hay Internet yếu. Không có lượt Discord Nitro 1440p60.

## Ghi nhận từ Discord

REA xác nhận cả discord_voice.node và gpu_encoder_helper.exe nhập D3D11CreateDevice, DXGI và các hàm tải thư viện. Chuỗi tĩnh trong hai tệp gồm NvEncodeAPIGetMaxSupportedVersion và NvEncodeAPICreateInstance. nvidia-smi xác nhận tiến trình Discord dùng H.264 1280×720 ở 30–31 FPS trong hai mẫu. Không xác định được preset, VBV hay quy tắc điều khiển bitrate riêng của Discord.

## Triển khai SpaceLess

Dùng lại cầu nối C++ và header NVIDIA từ lịch sử dự án trước 79be128. Windows Graphics Capture chuyển hình qua D3D11 sang NV12. NVENC đọc trực tiếp texture và trả bitstream H.264 cho LiveKit, không đọc ngược từng khung thô về CPU. Chọn preset P4, AQ không gian, không B-frame, VBV bốn khung. Không loại khung đã mã hóa vì kích thước. Yêu cầu ảnh khóa được gộp cách nhau tối thiểu 300 ms. Điều chỉnh bitrate theo phản hồi WebRTC với trần 3,5/6/24 Mbps cho SD/HD/2K. Đây là quyết định kỹ thuật của SpaceLess.

NVENC trực tiếp chỉ phát một lớp. Nếu không mở được phiên trên GPU thu hình, ứng dụng dùng đường WebRTC có simulcast. Chưa kiểm thử trên máy không có NVIDIA hoặc tình huống GPU mất giữa phiên. Bài đo không bật âm thanh cửa sổ để cô lập phần hình. [Báo cáo trước khi tích hợp NVENC](screen-share-2026-12-14.md) lưu các kết quả phần mềm và kiểm thử âm thanh trước đó.

## Kiểm tra riêng âm thanh với bản dựng cuối

Ở 1080p30 với cảnh cuộn văn bản, đầu nhận đạt trung bình 30,15 FPS trong ba mẫu 3 giây. NVENC hoạt động. Tín hiệu cửa sổ 1100 Hz ở −36,9 dB, ứng dụng khác 700 Hz ở −122 dB, hai tín hiệu thoại 250 và 370 Hz dưới −139 dB. Tắt tiếng và chỉnh âm lượng livestream không làm đổi âm lượng cuộc gọi.
