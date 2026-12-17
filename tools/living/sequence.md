# Living Chat • Benchmark phân cấp V7

## Chạy lại từ cache

Dùng Python 3.14, NumPy 2.5.4, PyTorch CPU 2.12.0. Giải nén gói dữ liệu, đặt DATA thành đường dẫn tới thư mục living_eval_fresh_v7. Các thư mục tập cũ ở cùng cấp. Chạy từ worktree Living Chat với mã 6fd3c0f. Trước khi build Rust kiểm tra dung lượng thư mục target theo AGENTS.md. Nếu chạy lại trên bản sao, có thể bỏ hai lệnh train và dùng trọng số kèm theo. Các lệnh ghi đè kết quả trong DATA.

```powershell
$DATA = "D:/Documents/Workspace/projects/SpaceLessApp/living_eval_fresh_v7"
cargo build --manifest-path tools/living/Cargo.toml --locked --offline
python -B tools/living/sequence_test.py
python -B tools/living/sequence.py train mlp $DATA
python -B tools/living/sequence.py train encoder $DATA
python -B tools/living/sequence.py infer mlp $DATA
python -B tools/living/sequence.py infer encoder $DATA
python -B tools/living/sequence_score.py $DATA tools/living/target/debug/living-check.exe
```

Chỉ dùng cache float32 trong những lệnh này. Không cần khóa API. BGE-M3 cố định, không tinh chỉnh và không tải trọng số BGE-M3 về máy. Lần lấy vector ban đầu dùng Cloudflare Workers AI với mảng text cho @cf/baai/bge-m3. Dùng lại cache V6 toàn hội thoại theo hàm texts. units-train.npz dùng từng tin và tên thẻ loại trùng theo thứ tự xuất hiện. units-test.npz thêm tin, tên thẻ và hội thoại V7 chưa có trong bộ từ khóa huấn luyện. Hai cache dùng vectors và digest SHA-256 của danh sách chuỗi UTF-8 theo json.dumps với ensure_ascii=False. Đổi thứ tự sẽ làm kiểm tra thất bại.

## Quy tắc so sánh

MLP dùng cùng kiến trúc V6, huấn luyện lại trên 4.268 mẫu. Encoder dùng chung vector toàn hội thoại ghép 30 đặc trưng trạng thái làm phần tử đầu. Tiếp theo là tin cuối, tối đa tám tin trước theo thứ tự ngược và tên từng thẻ. Embedding học được cho vị trí tin, loại thẻ, trạng thái và quan hệ trả lời. Không có ID người nói. Thẻ không dùng thứ tự làm đặc trưng. Khi thêm phần đệm, mask loại phần đệm khỏi attention.

Encoder dùng hai lớp pre-norm, bốn đầu attention, chiều 128, feed-forward 512, GELU, dropout 0,2. Huấn luyện 16 epoch, batch 64, AdamW 0,0005 và chặn chuẩn gradient ở 1. MLP dùng AdamW 0,001 như V6. Seed 2731, hai luồng CPU. Hai nhóm logits chính dự đoán kịch bản và hành động. Đầu phụ học nhãn clarify với trọng số 0,25. Không có nhãn riêng về trường còn thiếu, nên needsClarification chỉ là tín hiệu phụ và không dùng chọn ngưỡng.

Cả hai dùng ba phần chia theo tác giả trong từng tập, lấy dự đoán ngoài phần huấn luyện để chọn temperature và ngưỡng update rồi huấn luyện trên toàn bộ mẫu cũ. Ngưỡng là điểm nhỏ nhất đạt 95% đúng kịch bản và hành động trên ít nhất 20 dự đoán update có thẻ đích hợp lệ. Nếu không có ngưỡng đạt, không tự nhận update nào. Chọn thẻ trả lời trực tiếp hoặc thẻ cùng loại duy nhất đang mở theo benchmark.target. Đánh giá đích riêng trên V7. Đây là so sánh hai pipeline hoàn chỉnh, không tách riêng tác động của attention khỏi việc có thêm biểu diễn đầu vào, nhãn phụ và siêu tham số.

Rust nhận cùng mảng tin và trạng thái. Nguồn luôn là tin cuối theo quy ước. Điểm chính yêu cầu đúng kịch bản, hành động và nguồn. Macro F1 chỉ xét hành động. Các chỉ số acceptedTarget và interval yêu cầu đúng cả mã thẻ. Không suy ra tần suất gọi LLM từ tỷ lệ chấp nhận update.
