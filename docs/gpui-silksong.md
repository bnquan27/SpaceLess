# Chia sẻ Silksong trên GPUI Windows

Ngày 14/12/2026, nền main 1b99bb0. [Mẫu đo tại đầu nhận](gpui-silksong.csv).

Cùng một cửa sổ Silksong 2560×1440 ở màn hình tiêu đề có chuyển động, không âm thanh. Discord Desktop phát cho tài khoản thứ hai trên Helium. Bài thử Rust gọi luồng phát GPUI vào phòng riêng LiveKit Cloud staging, nhận bằng LiveKit JS trên Chromium cùng máy. FPS tính từ số khung giải mã tăng thêm chia cho thời gian đo. Số lần khựng và khung rơi lấy từ WebRTC inbound RTP. Đo GPU toàn máy bằng nvidia-smi khoảng mỗi giây.

| Luồng H.264 | Giây | Khung giải mã | FPS | Mbps | Khung rơi | Lần khựng | Gói mất |
|---|---:|---:|---:|---:|---:|---:|---:|
| Discord 720p30 | 99,38 | 2961 | 29,80 | 3,51 | 0 | 0 | 23 |
| GPUI 720p30 | 100 | 3000 | 30,00 | 3,50 | 0 | 0 | 19 |
| GPUI 1440p60 | 900,01 | 53995 | 59,99 | 22,53 | 1 | 4 | 203 |
| Trong đó khi tải cao | 375,01 | 22496 | 59,99 | 22,24 | 1 | 2 | — |

Trong 375 giây đầu, GPU trung bình 99,79%, FPS thấp nhất trong các mẫu dài khoảng 5 giây là 58,71, tổng thời gian khựng 398 ms. Toàn phiên 1440p60 có mức thấp nhất 58,53 FPS, phân vị 5% đạt 59,68 FPS và tổng thời gian khựng 781 ms.

Tải WebGL phụ tự dừng khi GPU đạt ít nhất 86°C trong ba mẫu liên tiếp. Có khoảng trống 135 giây trong nhật ký GPU, số liệu video liên tục. Sau đó GPU ở 51–76%, nhiệt độ tối đa 87°C. Hai phiên 720p30 có GPU trung bình lần lượt 97,67% và 70,66% do phiên GPUI không chạy tải phụ. Đường mạng khác nhau. Không có Nitro để đối chiếu 1440p60.

Phép đo chưa bao gồm cảnh chiến đấu, FPS của game, độ nét từng khung, hiển thị của trình nhận GPUI hoặc phương án dự phòng VP8. NVENC phát một lớp nên đầu nhận yếu không thể chọn lớp thấp hơn.

## Chạy lại

Trong desktop trên Windows, đặt QA_WINDOW_HANDLE và QA_WINDOW_TITLE theo cửa sổ thử, QA_DURATION theo giây (1–1800), QA_QUALITY là qhd hoặc sd, QA_LIVEKIT_URL và QA_PUBLISH_TOKEN ngắn hạn chỉ cho phép phát màn hình trong phòng thử. Kết nối đầu nhận độc lập vào cùng phòng để thu số liệu.

    cargo test --locked --bin spaceless voice::share::cloud_window_benchmark -- --ignored --exact --nocapture
