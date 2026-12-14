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

## Encoder phần cứng và dự phòng CPU

GPUI chọn theo adapter D3D11 đang chụp hình. NVIDIA ưu tiên NVENC. Nếu không mở được NVENC hoặc dùng GPU khác, ứng dụng tìm bộ mã hóa H.264 phần cứng Media Foundation có cùng LUID. Đầu vào là bản sao NV12 trên GPU để bộ mã hóa có thể sử dụng bất đồng bộ. Giới hạn chờ sự kiện cho một khung là 500 ms.

Nếu không mở được encoder, GPUI dùng VP8 phần mềm với độ phân giải tối đa 1280×720. Nếu mã hóa hoặc cập nhật bitrate thất bại giữa phiên, GPUI gỡ track hình cũ rồi phát lại bằng VP8 trong cùng phòng, giữ track âm thanh. Người xem có thể thấy ngắt hình khi chuyển track. CPU vẫn cần D3D11 để chụp và chuyển màu. Lỗi thiết bị chụp hoặc mất kết nối phòng có thể dừng phiên.

Mỗi giây, nếu CPU toàn máy bận ít nhất 90%, bộ đếm áp lực tăng một điểm, tối đa 5. Khi mức bận không quá 75%, bộ đếm giảm một điểm. VP8 giới hạn ở 30 FPS khi có 0–1 điểm, 24 FPS khi có 2–3 điểm và 15 FPS khi có 4–5 điểm.

### Thử nghiệm bổ sung trên Windows

Các lượt dưới đây dùng cửa sổ mẫu có hình chuyển động, không âm thanh. Đầu nhận Chromium trên cùng máy lấy số khung giải mã từ WebRTC qua LiveKit Cloud staging. Mỗi lượt Radeon đo 35 giây sau khi khởi động.

| Adapter | Nguồn | FPS giải mã | Mbps | Rơi | Khựng |
|---|---|---:|---:|---:|---:|
| AMD Radeon, H.264 1440p60 | Timer 15 ms | 57,85 | 18,54 | 0 | 0 |
| AMD Radeon, H.264 1440p60 | Timer 8 ms, độ phân giải timer 1 ms | 59,43 | 17,89 | 0 | 0 |

Trong thử nghiệm lỗi, đầu nhận chuyển từ H.264 2560×1440 sang VP8 1280×720. Bốn mẫu VP8 cách nhau 5 giây có số khung giải mã lần lượt là 48, 198, 348 và 498. Số đếm bắt đầu lại khi thay track. Không dùng kết quả này để suy ra thời gian ngắt hình hoặc tính liên tục của âm thanh.

Để chạy lại bài thử Cloud bên trên, có thể đặt QA_DXGI_VENDOR theo mã hex (1002 cho AMD, 8086 cho Intel, 10de cho NVIDIA). QA_FORCE_MF=1 bỏ qua NVENC và QA_FAIL_ENCODER=1 gây lỗi mã hóa sau 12 giây. Các biến này chỉ có trong bản test. Cần đầu nhận theo dõi track mới khi đổi codec.

Đã kiểm tra riêng 360 khung NV12 tổng hợp trên Radeon và RTX 3060 Laptop, gồm đổi bitrate và yêu cầu khung khóa. Chưa có máy Intel để thử driver, chưa chạy game dài hạn với Radeon và chưa đo âm thanh khi chuyển codec.
