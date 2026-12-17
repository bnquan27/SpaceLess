import json
import hashlib
from pathlib import Path
from v9_data import read
from v9_heads import evaluate
import sys

q=Path(sys.argv[1])
r=q.parent/'living_v10'
v8=q.parent/'living_eval_fresh_v8'
def load(f):
    return json.loads(f.read_text('utf8'))


def pct(n,d):
    return f'{n}/{d} ({100*n/d:.2f}%)' if d else '—'


def table(results):
    lines=['| Cấu hình | Đúng chung | Recall hỏi lại | Precision hỏi lại | Đúng trường | Precision sửa đúng đích | Đúng món từ đầu |',
           '|---|---:|---:|---:|---:|---:|---:|']
    for name,y in results.items():
        lines.append('| '+' | '.join([str(name),pct(y['joint'],y['need']*5),pct(y['hit'],y['need']),pct(y['hit'],y['asked']),
            pct(y['field'],y['need']) if name!='V8-B' else '—',pct(y['exact'],y['updates']),pct(y['end_to_end'],y['items'])])+' |')
    return '\n'.join(lines)


frozen=load(r/'freeze.json')
for name,sha in frozen.items():
    f=next(f for f in [Path(__file__).parent/name,q/name,v8/name] if f.exists())
    assert hashlib.sha256(f.read_bytes()).hexdigest()==sha,name
old=load(q/'results.json')
v9=load(q/'guarded.json')
data=read(v8/'evaluation-600.jsonl')+read(q/'evaluation.jsonl')
folds={}
for seed in (2731,4217,9103):
    pred=read(q/f'cross-{seed}.jsonl')
    folds[seed]=evaluate(data,pred)
body="""# Living Chat · Kiểm tra độ ổn định

Hai mạng bổ sung học từ 5.000 bản chuyển thể, gồm 1.000 bản pilot và 4.000 bản dùng dữ liệu có cấu trúc từ Taskmaster-1, Taskmaster-2 và MultiWOZ 2.1. Có 2.370, 1.400 và 1.230 ID nguồn tương ứng. Các bản mới giữ nguồn tiếng Anh ở origins.jsonl và dùng tên địa điểm, món hoặc thông tin đặt chỗ trong các hội thoại tiếng Việt sinh bằng quy tắc. Không phải bản dịch toàn văn. Giữ nguyên quyền và thông tin ghi công trong living_pilot_v8/REPORT.md.

Tập huấn luyện hai mạng có 107.490 lượt, 4.276 câu cuối phân biệt, 1.324 tình huống hỏi lại. Có 143 bài tập xác định món từ lượt xa. Trong tập huấn luyện, bộ chọn đích đúng 0/143 với 9 lượt và 143/143 với 32 lượt. Đây là phép kiểm tra cơ chế. Dữ liệu sinh có nhiều cấu trúc lặp, khó suy rộng trực tiếp sang người dùng thật.

## V9 trước khi dùng tập D/E/F để phát triển

600 hội thoại mới, 10.759 lượt, 16–21 tin, 80 đoạn mở đầu khác nhau khi so năm lượt đầu. 597/600 nhãn thống nhất cả trường thiếu. Ba trường hợp D-068, D-078, D-088 được đối chiếu thủ công theo văn bản trước khi chấm. Đánh giá 120 ca mỗi hành động.

"""+table({'V8-B':old['V8-B'],**v9})+"""

Đánh giá V9 gồm bước xử lý tên lồng nhau, từ chối đích không rõ. results.json lưu kết quả trước bước đó. Mô hình chưa đạt 90% recall hỏi lại trên tập D/E/F. Sau phép đo này, cả V8 lẫn V9 đã được dùng để cải tiến và không còn là holdout cho phiên bản kế tiếp.

## Bộ phân loại bổ sung · Kiểm tra chéo

Huấn luyện trên tín hiệu trạng thái, đặc trưng văn bản, dự đoán V8-B, nhãn A–F và ví dụ đối chứng. Giữ riêng 200 mẫu theo từng tác giả trong sáu lượt, sau đó huấn luyện lại trên cả 1.200 mẫu. Các thay đổi đã dựa trên lỗi từng quan sát, nên con số dưới đây dùng để phát triển.

"""+table(folds)
if (r/'results.json').exists():
    results=load(r/'results.json')
    rows=read(r/'evaluation.jsonl')
    body+="""

## V10 · Đánh giá độc lập sau khi khóa

"""+table(results)+"""

Mỗi seed dùng cùng trọng số Transformer V8-B. Tỷ lệ đúng chung cần đúng đồng thời kịch bản và hành động. Đúng trường tính trên toàn bộ clarify. Precision sửa đúng đích yêu cầu khớp cả thẻ và món nếu có, tính trên mọi quyết định update. Cột cuối tính trên mọi yêu cầu sửa món. Thẻ khóa hoặc đóng không được ghi. Chưa kiểm tra giá trị cần ghi hay quyền người gửi trong môi trường thực. Không xem dự đoán là xác nhận thanh toán.

| Seed | Nhóm | Đúng chung | Recall hỏi lại | Precision hỏi lại | Precision sửa đúng đích |
|---|---|---:|---:|---:|---:|
"""
    for seed in (2731,4217,9103):
        pred=read(r/f'pred-{seed}.jsonl')
        for j in range(0,600,200):
            group=rows[j:j+200]
            m=evaluate(group,pred[j:j+200])
            body+='| '+' | '.join([str(seed),group[0]['id'][0],pct(m['joint'],200),pct(m['hit'],m['need']),pct(m['hit'],m['asked']),pct(m['exact'],m['updates'])])+' |\n'
    body+='\nTập V10 có '+str(sum(len(x['messages']) for x in rows))+' lượt, '+str(len({tuple(m['text'] for m in x['messages'][:5]) for x in rows}))+' đoạn mở đầu khác nhau khi so 5 lượt và '+str(len(read(r/'disputes.jsonl')))+' bất đồng trước phân xử.\n'
(q/'REPORT.md').write_text(body+'\n',encoding='utf8')
