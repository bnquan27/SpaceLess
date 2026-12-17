import json
import random
import re
import sys
import unicodedata
from collections import Counter
from pathlib import Path

import torch
from torch import nn
from v9_data import read, write

FIELDS = ['complete','item','quantity','time','amount','target','target_item']


def normalize(s):
    s=unicodedata.normalize('NFKD',s.lower().replace('đ','d'))
    return ' '.join(re.findall(r'[a-z0-9]+',''.join(c for c in s if not unicodedata.combining(c))))


def contains(text,value):
    value=normalize(value)
    return bool(value) and ' '+value+' ' in ' '+text+' '


def slots(row):
    text=normalize(row['messages'][-1]['text'])
    def has(pattern):
        return bool(re.search(r'\b(?:'+pattern+r')\b',text))
    uncertain=has('chua|quen|khong nho|khong ro|khong biet|de sau|de .{0,20}(hoi|xem|ban|dem|tinh|nghi|chon)|dang (doi|tim|dem)|tinh sau|cho .{0,12}(xac nhan|bao|chot)|ti bao|bao sau|thieu|khong chac|lat .{0,10}(bao|chot)|phan van|van dang|chua kip|chua chon|chua nho|khong biet|con thieu|dang phan van|de lat|bao lai sau|chua quyet|tam tinh|cho .{0,20}hoi|dang kiem|lat .{0,12}chot|con .{0,10}xem|con dem|doi xac nhan|con doi|de mai tinh|dang cho|doi them')
    quantity=has(r'(\d+|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi) (phan|cai|hop|ly|coc|suat|chai|to|bat|banh|goi)')
    size=has('size|co (s|m|l|xl)')
    amount=has(r'\d+(k|m\d*|tr\d*|d| nghin| trieu| ngan| dong| \d{3}d?)')
    time=has(r'\d+h\d*|\d+ gio|\d{1,2} \d{2}')
    order=has('dat|don|gom|phan|mon|lay|ly|suat|tra|giao')
    expense=has('tien|hoa don|chia|phi|tong|ung|khoan|tra ho')
    meal=has('hen|an|bua|gio|keo|lich')
    vague=has('bao nhieu|may gio|may phan|mon nao|gi day|may ly|luc nao|may suat|nhieu hon|muon chut|som hon|gio khac|luc khac')
    return [uncertain,vague,quantity,size,amount,time,order,expense,meal,
            has('so phan|so (ly|cai|suat|hop)|so luong|bao nhieu phan|may phan|may ly|may suat'),
            has('mon nao|mon gi|chon mon|ten mon|mon thi|loai nao'),
            has('tien|gia|hoa don|phi|khoan'),has('gio|thoi gian|luc nao'),
            has('mot trong|mot ban|co mot|mot nguoi|mot buoi'),has('them|doi|sua|chuyen|doi lai|cap nhat|tang|giam'),
            has('giu nguyen|dung sua|khoi|khong doi|dua|cho vui'),has('dien|tao|mo|ghi|lap|cho|dat|gom|len don|chinh|chot|sua|doi|doi sang|chuyen|hen|chia'),
            len(row.get('state',{}).get('objects',[]))>1]


def choices(row,scenario):
    msgs=row['messages']
    last=normalize(msgs[-1]['text'])
    person=msgs[-1]['speaker']
    state=row['state']
    cards=[c for c in state['objects'] if c['scenario']==scenario]
    reply=state.get('replyTo')
    candidates=[]
    for card in cards:
        items=card.get('items',[]) if scenario=='order' else [None]
        for t in items:
            item=t or dict(name='',owner='')
            name,owner=item['name'],item['owner']
            def evidence(text):
                return [contains(text,card['name']),contains(text,name),contains(text,owner)]
            direct=evidence(last)
            past=[0.,0.,0.]
            for j,m in enumerate(reversed(msgs[:-1])):
                if m['speaker']!=person and j>1:
                    continue
                hit=evidence(normalize(m['text']))
                for k,h in enumerate(hit):
                    if h and not past[k]:
                        past[k]=1/(1+.025*j)
            candidates.append(((card['id'],item.get('id')),card['status'],
                              [float(reply==card['id']),float(owner==person),*map(float,direct),*past]))
    return candidates


class Heads(nn.Module):
    def __init__(self):
        super().__init__()
        self.fields=nn.Sequential(nn.Linear(18,48),nn.GELU(),nn.Linear(48,len(FIELDS)))
        self.pointer=nn.Sequential(nn.Linear(8,24),nn.Tanh(),nn.Linear(24,1,bias=False))


def contrasts(rows):
    rng=random.Random(288)
    for r in rows:
        g=r['expected']
        if g['action'] not in ('create','update','clarify'):
            continue
        field=rng.choice({'order':['quantity','item'],'meal':['time'],'expense':['amount']}[g['scenario']])
        prefix=rng.choice(['Giúp mình','Ghi giúp nhóm','Sửa lại','Thêm','Mình cần','Mở','Chỉnh hộ'])
        task={'quantity':'đơn trà dâu size M giao 11h tại sân sau, số ly',
              'item':'đặt 4 phần cỡ L lấy lúc 8h sáng, tên món',
              'time':'bữa cơm chung cuối tuần, giờ gặp',
              'amount':'chia phí vé xe, tổng tiền'}[field]
        fill={'quantity':rng.choice(['3','2 phần','4 ly','một chai','5 hộp']),
              'item':rng.choice(['bún chả','trà cam','cà phê nâu','bánh mì']),
              'time':rng.choice(['9h sáng','13:45','12 giờ','7h30']),
              'amount':rng.choice(['400k','260 nghìn','1tr2','650000đ'])}[field]
        pending=rng.choice(['đang đợi xác nhận','chưa nhớ','để mai tính','chờ mình hỏi','chưa có','quên mất','tí báo','đang kiểm lại','lát mới chốt','để mình chọn','vẫn chưa rõ','sẽ báo sau','còn phải xem lại'])
        for answer,kind in [(pending,field),(fill,'complete')]:
            msg=dict(text=f'{prefix} {task} {answer}')
            yield slots(dict(messages=[msg],state=r['state'])),FIELDS.index(kind)
    for text in ['Đổi số lượng thành 4','Đổi thành nước dừa','Đổi suất của mình sang cacao','Sửa tên người ứng thành Linh','Sửa địa điểm qua quán Nam','Tăng lên 3','đổi tên món thành bánh mì','Đổi từ 4 thành 3','đổi size M cho mình','Tớ chưa ăn sáng, đặt 2 phần nhé','Tớ chưa đi quán đó bao giờ','giá chưa đổi, chia 200k như cũ','Tạm thời đừng thay đổi số lượng','chưa cần sửa đâu','không rõ trời mưa không','Chưa ăn món này, trông ngon quá','bao nhiêu người đã đến rồi nhỉ']:
        for _ in range(12):
            yield slots(dict(messages=[dict(text=text)])),0


def label(row):
    fields=row['expected']['missing_fields']
    name=fields[0] if fields else 'complete'
    return FIELDS.index('item' if name=='item_name' else name)


def fit(rows,seed):
    torch.manual_seed(seed)
    model=Heads()
    x=torch.tensor([slots(r) for r in rows],dtype=torch.float32)
    y=torch.tensor([label(r) for r in rows])
    pairs=list(contrasts(rows[:4000]))
    x=torch.cat([x,torch.tensor([f for f,_ in pairs],dtype=torch.float32)])
    y=torch.cat([y,torch.tensor([l for _,l in pairs])])
    vectors=[]
    labels=[]
    for row in rows:
        g=row['expected']
        if g['action'] not in ('update','conflict'):
            continue
        c=choices(row,g['scenario'])
        if len(c)<2:
            continue
        idx=[t[0] for t in c].index((g['target'],g.get('target_item')))
        labels.append(idx)
        vectors.append(torch.tensor([t[2] for t in c]))
    lengths=torch.tensor(list(map(len,vectors)))
    padded=nn.utils.rnn.pad_sequence(vectors,batch_first=True)
    mask=torch.arange(padded.size(1))>=lengths[:,None]
    target=torch.tensor(labels)
    opt=torch.optim.AdamW(model.parameters(),lr=.008)
    for _ in range(35):
        for ids in torch.randperm(len(x)).split(128):
            loss=nn.functional.cross_entropy(model.fields(x[ids]),y[ids])
            opt.zero_grad()
            loss.backward()
            opt.step()
        for ids in torch.randperm(len(target)).split(64):
            score=model.pointer(padded[ids]).squeeze(-1).masked_fill(mask[ids],-torch.inf)
            loss=nn.functional.cross_entropy(score,target[ids])
            opt.zero_grad()
            loss.backward()
            opt.step()
    return model.eval()


@torch.no_grad()
def resolve(model,row,scenario):
    choices_=choices(row,scenario)
    if not choices_:
        return None,None
    scores=model.pointer(torch.tensor([t[2] for t in choices_])).flatten()
    reply=row['state'].get('replyTo')
    if reply:
        scores[torch.tensor([a[0]!=reply for a,_,_ in choices_])]=-torch.inf
    idx=int(scores.argmax())
    key,status,_=choices_[idx]
    if status!='open' or not scores[idx].isfinite() or (scores==scores[idx]).sum()!=1:
        return None,None
    return key


@torch.no_grad()
def infer(model,row,base):
    field=FIELDS[int(model.fields(torch.tensor(slots(row),dtype=torch.float32)).argmax())]
    flags=slots(row)
    explicit=bool(re.search(r'\b(thanh|sang|len|xuong) (\d+|[a-z]+)',normalize(row['messages'][-1]['text'])))
    if explicit and not any(flags[:2]) and field not in ('target','target_item'):
        field='complete'
    result=dict(base,missing=field,target=None,target_item=None)
    if field!='complete' and base['action'] in ('update','create'):
        result['action']='clarify'
    if base['action']=='clarify' and explicit and field=='complete' and flags[14]:
        if any(c['scenario']==base['scenario'] and c['status']=='open' for c in row['state']['objects']):
            result['action']='update'
    if result['action']=='update':
        result['target'],result['target_item']=resolve(model,row,result['scenario'])
    if result['action']!='clarify':
        result['missing']='complete'
    elif field=='complete':
        result['missing']='unknown'
    return result


def evaluate(rows,pred):
    counts=Counter()
    for r,y in zip(rows,pred,strict=True):
        g=r['expected']
        assert r['id']==y['id']
        correct=g['scenario']==y['scenario'] and g['action']==y['action']
        counts['joint']+=correct
        counts['need']+=g['action']=='clarify'
        counts['asked']+=y['action']=='clarify'
        counts['hit']+=g['action']==y['action']=='clarify'
        counts['field']+=g['action']=='clarify' and FIELDS[label(r)]==y['missing']
        if y['action']=='update':
            counts['updates']+=1
            counts['exact']+=correct and (y['target'],y['target_item'])==(g['target'],g.get('target_item'))
        if g['action']=='update' and g.get('target_item'):
            counts['items']+=1
            counts['end_to_end']+=correct and (y['target'],y['target_item'])==(g['target'],g['target_item'])
    return counts


if __name__=='__main__':
    torch.set_num_threads(2)
    out=Path(sys.argv[1])
    rows=read(out/'training.jsonl')
    v8=out.parent/'living_eval_fresh_v8'
    tests=read(v8/'evaluation-600.jsonl')
    base=json.loads((v8/'V8-B-16.json').read_text('utf8'))
    for seed in (2731,4217,9103):
        net=fit(rows,seed)
        torch.save(net.state_dict(),out/f'heads-{seed}.pt')
        pred=[infer(net,r,b) for r,b in zip(tests,base,strict=True)]
        write(out/f'dev-{seed}.jsonl',pred)
        print(seed,evaluate(tests,pred),flush=True)
