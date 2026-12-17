import json
import re
import sys
from pathlib import Path

import torch
from torch import nn
from v9_data import read,write
from v9_heads import Heads, slots, normalize, contains, FIELDS, label, evaluate, resolve

ACTIONS=['ignore','create','update','clarify','conflict']
DOMAINS=['none','meal','order','expense']


def signals(row,base):
    text=normalize(row['messages'][-1]['text'])
    state=row['state']
    def has(rx):
        return bool(re.search(r'\b(?:'+rx+r')\b',text))
    info=slots(row)
    money=has(r'\d+(k|m\d*|tr\d*|d| nghin| trieu| ngan| dong| \d{3}d?)|\d{5,}|tram (nghin|ngan)|trieu')
    count=has(r'(\d+|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi) (phan|cai|hop|ly|coc|suat|chai|to|bat|banh|goi|chen|dia|que|mieng|goi|bi|o|tui|xuat|qua)')
    food=has('bun|mi|ca phe|tra|flan|latte|pizza|pho|banh|com|xoi|sua|cacao|cafe|nuoc|kem|sinh to|goi cuon|che|chanh|matcha|sup|ramen|chao|nem|bo kho|mi y|ga ran|salad|dau nanh|hu tieu|khoai|ep|goi ga|ca cao')
    clock=has(r'\d+h\d*|\d+ gio|\d{1,2} \d{2}|gio ruoi')
    cues=[
        money,count,food,clock,
        has('don|dat|gom|goi mon|phan|suat|ly|giao|menu'),
        has('chia|ung|phi|bill|hoa don|khoan|tien|kinh phi|gop'),
        has('hen|keo|di an|bua|lich|an trua|an toi|an sang|ru nhau|an chung'),
        has('thanh|doi|sua|doi sang|doi lai|dieu chinh|tang|giam|chuyen|cap nhat|lui|dich|day|keo|thay|sang|sua lai|doi gio|doi so luong|nang'),
        has('tao|mo|lap|moi|len don|len lich|len keo|khoi tao|goi them'),
        has('chua|dang dem|cho .{0,10}xac nhan|lat .{0,15}bao|lat .{0,10}coi|bao sau|hoi sau|doi ti|cho ti|quen|chua biet|dang coi|dang chon|khong biet|khong nho|dang doi|con doi|de sau|lat (bao|tinh|hoi)|ti (bao|hoi)|dang tim|thieu|bo trong'),
        has('cua ai|nguoi nao|dong nao|dung ten ai|cho ai|mot trong hai dong|dong cu|dong thu may|phan nao|suat nao'),
        has('don nao|keo nao|bill nao|bua nao|phieu nao|bang nao|khoan nao|lich nao|mot trong hai don|cuoc nao|lan nao'),
        has('mon nao|mon gi|chon mon|ten mon|menu|lay gi|loai nao|chon gi|coi mon'),
        has('so luong|so phan|may (suat|hop|ly|phan)|bao nhieu (suat|hop|ly|phan)|dang dem|so (hop|ly|suat)'),
        has('may gio|luc nao|gio nao|thoi gian|gio moi|sau ti|muon hon|som hon|doi gio'),
        has('bao nhieu tien|het bao nhieu|tong tien|so tien|tong cong|bao nhieu dong|gia'),
        has('dung|khoi|khong can|giu nguyen|hoi thoi|chi hoi|dua thoi|khong doi'),
        has(r'\d+'),has(r'(thanh|sang|len|xuong|con|la) \d+'),has('cua minh|cua em|cua toi|phan minh|cho to|cho em|cho minh|em lay|to lay'),
        has('cho (hai|ba|bon|nam|sau|bay|tam|ca|nhom)|chia deu'),has('them|tang|giam|bot|doi|sua|cap nhat|chuyen'),
        '?' in row['messages'][-1]['text']]
    cards=state.get('objects',[])
    for domain in DOMAINS[1:]:
        group=[c for c in cards if c['scenario']==domain]
        matches=[c for c in group if contains(text,c['name']) or state.get('replyTo')==c['id']]
        cues.extend([bool(group),len(group)>1,bool(matches),any(c['status']!='open' for c in group),
                     any(c['status']!='open' for c in matches),any(c['status']=='open' for c in matches)])
    return info+cues+[a==base['action'] for a in ACTIONS]+[d==base['scenario'] for d in DOMAINS]


def supplements():
    groups=[
        ('order','item','lấy 3 phần','lấy 3 phần bún thịt nướng'),
        ('order','item','gọi thêm hai ly','gọi thêm hai ly trà tắc'),
        ('order','item','thêm 4 hộp, lát mới chọn món','thêm 4 hộp cơm gà'),
        ('order','item','đặt một suất cỡ M','đặt một suất mì trộn cỡ M'),
        ('order','quantity','số lượng trà đào để báo lại','số lượng trà đào là 2 ly'),
        ('order','quantity','đặt món bún bò lúc 14h, số tô chưa biết','đặt 2 tô bún bò lúc 14h'),
        ('order','quantity','gọi cà phê sữa size L giao 17h, số ly đang đếm','gọi 5 ly cà phê sữa size L giao 17h'),
        ('order','quantity','sửa số lượng bánh bao','sửa số lượng bánh bao lên 4'),
        ('order','quantity','đặt món bún cá','đặt 5 phần bún cá'),
        ('expense','amount','chia tiền sân cho 3 bạn','chia 350k tiền sân cho 3 bạn'),
        ('expense','amount','chia đều khoản đã ứng cho nhóm','chia đều khoản đã ứng 80 nghìn cho nhóm'),
        ('expense','amount','ghi khoản chi, tí mình báo số tiền','ghi khoản chi 900k'),
        ('expense','amount','thêm phí vận chuyển để chia','thêm phí vận chuyển 120k để chia'),
        ('meal','time','hẹn cả nhóm ăn, để nói giờ sau','hẹn cả nhóm ăn lúc 18h'),
        ('meal','time','đổi giờ ăn','đổi giờ ăn sang 12h'),
        ('meal','time','rủ nhau đi ăn trưa','rủ nhau đi ăn trưa lúc 11h30')]
    for scenario,field,incomplete,complete in groups:
        for action in ('create','update'):
            for context in ('chiều nay','ở khu mình','sau giờ học','ngày mai'):
                for text,missing in [(incomplete,field),(complete,'complete')]:
                    cards=[dict(id='x',name='Nhóm cũ',scenario=scenario,status='open')]
                    msg='Mở mới cho nhóm ' if action=='create' else 'Sửa trong Nhóm cũ, '
                    row=dict(messages=[dict(text=msg+text+' '+context)],state=dict(objects=cards))
                    for prediction in ('create','update','clarify'):
                        yield signals(row,dict(action=prediction,scenario=scenario)),[
                            ACTIONS.index(action if missing=='complete' else 'clarify'),
                            DOMAINS.index(scenario),FIELDS.index(missing)]


def fit(x,y,seed):
    torch.manual_seed(seed)
    net=nn.Sequential(nn.Linear(x.size(1),64),nn.GELU(),nn.Dropout(.15),nn.Linear(64,16))
    opt=torch.optim.AdamW(net.parameters(),lr=.006)
    for _ in range(40):
        for ids in torch.randperm(len(y)).split(64):
            z=net(x[ids])
            loss=nn.functional.cross_entropy(z[:,:5],y[ids,0])+nn.functional.cross_entropy(z[:,5:9],y[ids,1])
            loss+=nn.functional.cross_entropy(z[:,9:],y[ids,2])
            opt.zero_grad()
            loss.backward()
            opt.step()
    return net.eval()


def score_pointer(model,row,domain):
    state=row['state']
    msgs=row['messages']
    raw=msgs[-1]['text']
    last=normalize(raw)
    speaker=msgs[-1]['speaker']
    cards=[c for c in state['objects'] if c['scenario']==domain]
    reply=state.get('replyTo')
    matching=[c for c in cards if (c['id']==reply if reply else contains(last,c['name']))]
    if reply and not matching:
        return None,None
    if len(matching)==1:
        cards=matching
    narrowed=[]
    for c in cards:
        items=c.get('items',[])
        if domain=='order' and items:
            people=[t for t in items if re.search(r'\b'+re.escape(t['owner'])+r'\b',raw)]
            own=[t for t in items if t['owner']==speaker]
            named=[t for t in items if contains(last,t['name'])]
            if named:
                longest=max(len(normalize(t['name'])) for t in named)
                items=[t for t in named if len(normalize(t['name']))==longest]
            personal=re.search(r'\b(phan|dong|ten|suat|cua|rieng|cho) (tui|minh|em|toi|to|anh|chi|tao)\b',last)
            if personal and any(t in own for t in items):
                items=[t for t in items if t in own]
            elif any(t in people for t in items):
                items=[t for t in items if t in people]
            elif not named and re.search(r'\b(nay|nhac|luc dau|o tren|hoi sang|vua|luc truoc)\b',last):
                for m in reversed(msgs[:-1]):
                    prev=normalize(m['text'])
                    hits=[t for t in items if contains(prev,t['name'])]
                    owned=[t for t in hits if contains(prev,t['owner'])]
                    if len(owned or hits)==1:
                        items=owned or hits
                        break
        narrowed.append(dict(c,items=items))
    return resolve(model,dict(row,state=dict(state,objects=narrowed)),domain)


@torch.no_grad()
def predict(router,pointer,row,features):
    z=router(features)
    z[3]+=.8
    action=ACTIONS[int(z[:5].argmax())]
    domain='none' if action=='ignore' else DOMAINS[1+int(z[6:9].argmax())]
    field=FIELDS[1+int(z[10:].argmax())] if action=='clarify' else 'complete'
    card=item=None
    text=normalize(row['messages'][-1]['text'])
    linked=[c for c in row['state']['objects'] if c['id']==row['state'].get('replyTo') or contains(text,c['name'])]
    edit=re.search(r'\b(doi|sua|dieu chinh|cap nhat|tang|giam|thanh|chuyen|keo|lui)\b',text)
    uncertain=features[0] or features[1] or features[27]
    if len(linked)==1 and edit and action!='ignore' and not uncertain:
        c=linked[0]
        domain=c['scenario']
        if c['status']!='open':
            action='conflict'
        elif features[18] or features[19] or features[21] or features[36]:
            action='update'
        if action!='clarify':
            field='complete'
    if action=='update' and uncertain and any(features[28:30]):
        action='clarify'
        field='target_item' if features[28] else 'target'
    if action=='update':
        group=[c for c in row['state']['objects'] if c['scenario']==domain]
        linked=any(contains(text,c['name']) or c['id']==row['state'].get('replyTo') for c in group)
        if not linked and re.search(r'\b(mo|lap|tao|len don|don moi|moi|goi rieng|gom don|don rieng)\b',text) and not re.search(r'\b(sua|doi|dieu chinh)\b',text):
            return dict(id=row['id'],action='create',scenario=domain,missing='complete',target=None,target_item=None)
        card,item=score_pointer(pointer,row,domain)
        if not card:
            action='clarify'
            field='target'
    return dict(id=row['id'],action=action,scenario=domain,missing=field,target=card,target_item=item)


def train(out):
    torch.set_num_threads(2)
    v8=out.parent/'living_eval_fresh_v8'
    records=read(v8/'evaluation-600.jsonl')+read(out/'evaluation.jsonl')
    inputs=json.loads((v8/'V8-B-16.json').read_text('utf8'))+read(out/'base.jsonl')
    assert all(r['id']==y['id'] for r,y in zip(records,inputs,strict=True))
    x=torch.tensor([signals(r,b) for r,b in zip(records,inputs)],dtype=torch.float32)
    y=torch.tensor([[ACTIONS.index(r['expected']['action']),DOMAINS.index(r['expected']['scenario']),label(r)] for r in records])
    sx,sy=zip(*supplements())
    def augmented(a,b,seed):
        return fit(torch.cat([a,torch.tensor(sx,dtype=torch.float32)]),torch.cat([b,torch.tensor(sy)]),seed)
    for seed in (2731,4217,9103):
        pointer=Heads().eval()
        pointer.load_state_dict(torch.load(out/f'heads-{seed}.pt',weights_only=True))
        preds=[]
        for i in range(0,len(records),200):
            keep=torch.ones(len(records),dtype=torch.bool)
            keep[i:i+200]=False
            router=augmented(x[keep],y[keep],seed)
            preds.extend(predict(router,pointer,r,f) for r,f in zip(records[i:i+200],x[~keep]))
        print(seed,evaluate(records,preds),flush=True)
        write(out/f'cross-{seed}.jsonl',preds)
        torch.save(augmented(x,y,seed).state_dict(),out/f'router-{seed}.pt')


if __name__=='__main__':
    train(Path(sys.argv[1]))
