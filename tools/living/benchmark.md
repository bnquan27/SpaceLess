# Benchmark BGE-M3 và MLP cho Living Chat

## Cách chạy lại

Chạy từ worktree Living Chat. Dùng Python 3.14.3, NumPy 2.5.4 và PyTorch CPU 2.12.0. Thư mục dữ liệu chứa living_chat_supplement/strict-668, living_eval_fresh_v1 tới v6. Đặt biến DATA bên dưới bằng đường dẫn tới living_eval_fresh_v6 trong bản đã giải nén. Kiểm tra dung lượng tools/living/target trước khi biên dịch theo hướng dẫn dự án.

```powershell
$DATA = "D:/Documents/Workspace/projects/SpaceLessApp/living_eval_fresh_v6"
cargo build --manifest-path tools/living/Cargo.toml --locked --offline
python -B tools/living/benchmark.py train $DATA
python -B tools/living/benchmark.py infer $DATA
python -B tools/living/benchmark_score.py $DATA tools/living/target/debug/living-check.exe
```

Các lệnh ghi lại mô hình và báo cáo trong DATA. Dùng bản sao để giữ nguyên hiện vật. Chạy lại dùng cache train.npz và test.npz đã kiểm tra thứ tự bằng SHA-256, không gọi mạng. Tệp mlp.pt chỉ chứa trọng số. Nhãn kiểm tra chỉ được dùng trong bước chấm. Nguồn luôn là tin cuối nên trường source được gán theo quy ước.

## Chuẩn bị cache

Trong lượt thử này, kết nối Cloudflare gọi POST /accounts/{account}/ai/run/@cf/baai/bge-m3 với text là mảng chuỗi do hàm texts tạo ra. Chỉ gửi tin nhắn giả lập. Tách các tin bằng xuống dòng và đặt dấu > kèm khoảng trắng trước tin cuối. Giữ thứ tự tệp như trong hàm train và thứ tự dòng. Không truyền tên tác giả, nhãn, tag hay trạng thái phòng. Mỗi tệp NPZ chứa vectors dạng float32 gồm 1024 chiều và digest do hàm digest tạo. Không thay mô hình hoặc cách biểu diễn văn bản rồi trộn cache cũ. Không lưu khóa API.

## Diễn giải

Mô hình dùng BGE-M3 cố định. Ghép vector đã chuẩn hóa nhân 32 với 30 đặc trưng trạng thái nhân 4. MLP gồm hai lớp ẩn 256 và 128, GELU và dropout. Lớp cuối cho hai nhóm logits gồm bốn kịch bản và năm hành động. Tổng hai cross entropy, AdamW, learning rate 0,001, 16 epoch, batch 64, seed 2731. Nếu hành động là ignore thì kịch bản là none. Còn lại chọn kịch bản dương có điểm cao nhất.

Chia ba phần theo tác giả bên trong từng tập cũ. Tối ưu temperature trên dự đoán ngoài phần huấn luyện, sau đó chọn ngưỡng thấp nhất đạt 95% đúng cả kịch bản và hành động trên ít nhất 20 dự đoán update có đích mở duy nhất. Tích hai điểm softmax là điểm xếp hạng. Không coi đây là xác suất đúng đã được bảo đảm. Đích được chọn từ replyTo hoặc thẻ cùng loại duy nhất. Mã đích độc lập chỉ có ở một phần dữ liệu lịch sử nên không dùng nó để chọn ngưỡng. Huấn luyện lại trên toàn bộ 3.668 mẫu sau hiệu chỉnh.

Để đọc báo cáo, correct là đúng cả hành động và kịch bản, correctAction chỉ xét hành động, target là update đúng cả mã thẻ trong toàn bộ dự đoán, acceptedTarget chỉ xét nhóm tin cậy cao. miss đếm hành động dương bị dự đoán ignore, khác chỉ số lọc candidate của Rust. Không tính các dự đoán MLP là thao tác ghi dữ liệu.
