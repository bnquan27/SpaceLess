import json
import random
import re
from pathlib import Path
import torch

rng=random.Random(102)
torch.manual_seed(102)
torch.set_num_threads(2)
def split(s):
    return s.split('|')
def tokens(s):
    return re.findall(r'\w+',s.lower())

prefixes=[
 split('chuyển điểm ăn đến|hẹn nhau ở|mình gặp tại|sửa địa điểm thành|đổi sang ăn ở|thay chỗ hẹn bằng|đổi quán qua|địa chỉ mới là|đổi sang|dời qua|chuyển tới|thay địa điểm sang|gặp nhau tại|đổi chỗ ăn về|tối mai cả nhóm ăn ở|đi ăn tại|sửa nơi hẹn sang|hẹn ăn ở|chốt địa điểm'),
 split('đặt cho anh|mình xin|lấy dùm|ghi giúp em|tớ muốn mua|cho mình|em gọi|thêm cho tui|đặt hộ tôi|lấy giúp mình|mình lấy|cho tớ xin|thêm|đăng ký|tui chọn|mình order|em lấy|ghi cho mình|cho anh|tui đặt thêm|mình đặt')]
names=[
 split('tiệm Vân|nhà hàng Đồng Quê|căn tin|quán Ngói Đỏ|sảnh A|Vườn Cau|Bếp Mẹ|quán Sen|nhà hàng Hải Sản Mới|68 Đường Lê Lai|quán lẩu Tâm|tiệm ăn Gió Mùa|cơm gà Vân|nhà hàng Phố Nhỏ|quán Bảy|bếp Hoa|Gạo|Hạ|nhà cô Lan'),
 split('trà vải|trà đào cam sả|matcha|cacao|cà phê nâu|bún bò Huế|bánh mì thịt|sữa chua|trà sữa khoai môn|bún chả|miến gà|chè đỗ đen|bạc xỉu|latte|gà nướng cay|nước cam|pizza|phở bò|cơm rang|ca cao nóng|kem dâu|xôi gấc|chè|mì xào bò')]
suffix=split('|giúp em|nha bạn|nha|nhé|với|với ạ|nè|đi|giùm mình|nhen|ạ|cho tớ|được không|giúp anh|giùm tui')
samples=[]
for i in range(8000):
    k=i%2
    pre=rng.choice(prefixes[k])
    if k:
        pre+=' '+rng.choice(split('|một|hai|ba|1|2|3|4|5'))+' '+rng.choice(split('|ly|hộp|cốc|phần|suất|tô|chai|cái|'))
    name=rng.choice(names[k])
    post=rng.choice(split('|lúc 18h|tối nay|ngày mai|11h30|trưa mai')) if not k else rng.choice(split('|size L|cỡ M|XL|S|ít đá|không đường|ít đường|nhiều đá|size S ít đá|không đá|thêm trân châu'))
    a,b,c=map(tokens,(pre,name,post+' '+rng.choice(suffix)))
    samples.append((k,a+b+c,[0]*len(a)+[1]*len(b)+[0]*len(c)))
for s in split('dời lịch qua 8h|mình xin tham gia với|thôi bỏ phần mình đi|hẹn ăn tối 7 giờ|mình không đi được|đổi sang size XL|tăng một ly nữa|bỏ một phần|giảm 2 ly|sửa số lượng|đổi giờ sang 20h|tớ chưa biết|bỏ ly thứ hai'):
    samples.extend([(k,tokens(s),[0]*len(tokens(s))) for k in range(2)]*65)
vocab={w:i+4 for i,w in enumerate(sorted({w for _,seq,_ in samples for w in seq}))}
features=[]
labels=[]
for k,seq,ys in samples:
    ids=[0,0]+[vocab[w] if rng.random()>.18 else 2 for w in seq]+[1,1]
    for i,y in enumerate(ys):
        features.append([*ids[i:i+5],k])
        labels.append(float(y))
x=torch.tensor(features)
y=torch.tensor(labels)
embedding=torch.nn.Embedding(len(vocab)+4,8)
model=torch.nn.Sequential(torch.nn.Linear(41,24),torch.nn.ReLU(),torch.nn.Linear(24,1))
opt=torch.optim.AdamW([*embedding.parameters(),*model.parameters()],lr=.012)
for _ in range(6):
    for ix in torch.randperm(len(y)).split(512):
        z=torch.cat([embedding(x[ix,:5]).flatten(1),x[ix,5:]],1)
        loss=torch.nn.functional.binary_cross_entropy_with_logits(model(z).flatten(),y[ix])
        opt.zero_grad()
        loss.backward()
        opt.step()
def dump(t):
    return t.detach().mul(10000).round().to(torch.int32).tolist()
Path('spans.json').write_text(json.dumps(dict(vocab=vocab,weights=[dump(t) for t in [embedding.weight,*model.parameters()]]),separators=(',',':')))
print(len(samples),len(vocab),loss.item())
