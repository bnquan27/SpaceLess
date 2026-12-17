import random
import sys
from collections import Counter
from pathlib import Path

from v9_data import norm, read, write

PEOPLE = ['Hưng','Sơn','Dũng','Mai','Yến','Linh','Minh','Thư','Quân','Vân','Hương','Nga']
PLACES = ['sân bóng','phòng nhạc','kí túc','thư viện','xưởng ảnh','khu trại','chân cầu','cổng nam','nhà sách','văn phòng']
FOOD = ['cà phê đá','bún cá','trà đào','bánh giò','mì trộn','nước cam','sữa đậu','bánh cuốn','chè sen','cơm sườn','xôi gà']
FIELDS = dict(quantity='số phần',item='món',time='giờ',amount='số tiền')


def adapt(r,i):
    rng=random.Random(38001+i)
    pick=rng.choice
    who,friend,host,other=rng.sample(PEOPLE,4)
    place,alt=rng.sample(PLACES,2)
    food,side=rng.sample(FOOD,2)
    j,domain,slot,value=r['anchor']
    if slot in ('name.pizza','name.drink','name.item'):
        food=('pizza ' if slot=='name.pizza' and 'pizza' not in value.lower() else '')+value
    info='món '+food if slot in ('name.pizza','name.drink','name.item') else ('món kiểu ' if slot in ('food','type.food') else 'quán ')+value
    topic=pick(['buổi tập','lớp học','chuyến đi','buổi gặp mặt','họp nhóm','tiệc cuối năm'])
    title=topic+' ở '+place
    time=pick(['11h30','12h15','18h45','19h','20:15'])
    amount=pick(['240k','810 nghìn','1tr2','620.000đ','340k','450 ngàn'])
    qty=rng.randint(2,7)
    action=pick(['clarify','clarify','clarify','create','create','update','update','update','conflict','ignore'])
    field=pick(list(FIELDS))
    scenario=dict(quantity='order',item='order',time='meal',amount='expense')[field]
    editing=action in ('update','conflict') or (action=='clarify' and rng.random()<.45)
    focus=pick(['named','self','recall','both'])
    owner=friend if focus=='named' else who
    cid='card'+str(rng.randrange(10000))
    tid='line'+str(rng.randrange(10000))
    items=[]
    if scenario=='order':
        items=[dict(id=tid,owner=owner,name=food,size=None,quantity=1),
               dict(id=tid+'b',owner=other,name=food if focus=='named' else side,size=None,quantity=1),
               dict(id=tid+'c',owner=who if focus in ('both','recall') else host,name=side,size=None,quantity=1)]
    card=dict(id=cid,scenario=scenario,name=title,items=items,status=pick(['locked','closed']) if action=='conflict' else 'open')
    if scenario=='meal':
        card['time']='17h30'
    if scenario=='expense':
        card['amount']=150000
    objs=[card] if editing else []
    if rng.random()<.68:
        objs.append(dict(id=cid+'b',name=topic+' ở '+alt,scenario=pick(['order','expense','meal']),status='open',
                         items=[dict(id=tid+'d',owner=who,name=side,size=None,quantity=1)]))
    rng.shuffle(objs)
    state=dict(objects=objs)
    if editing and rng.random()<.25:
        state['replyTo']=cid
    msgs=[]
    def say(person,text):
        msgs.append(dict(id=f'm{len(msgs)}',speaker=person,text=text))
    say(host,f'Nhóm bên {place} vừa gửi lại đoạn hỏi về {info} cho mình.')
    say(friend,f'{who} xem qua giúp, chiều còn {topic}.')
    translated={'type.topping':'nhân bánh','size.drink':'cỡ ly','size.pizza':'cỡ bánh','book time':'giờ đặt','time.reservation':'giờ đặt','type.food':'kiểu món','food':'kiểu món','name.restaurant':'tên quán','name.store':'cửa hàng','name':'tên quán','name.item':'món','name.drink':'đồ uống','name.pizza':'loại pizza'}
    refs=[]
    for idx,d,s,v in r['facts']:
        if d!=domain or v==value or v in refs:
            continue
        say(other if len(refs)%2 else host,f'Trong đó có nhắc {translated[s]} là {v}.')
        refs.append(v)
        if len(refs)>=3:
            break
    anchor=None
    if editing:
        say(host,f'Bên mình đang có bảng {title}.')
        if scenario=='order':
            say(host,', '.join(f"{t['owner']} lấy một phần {t['name']}" for t in items))
            anchor=len(msgs)
            say(who,f'Phần mình muốn nhắc sau là {food} của {owner} bên {title} nha.')
    arcs=[
        [(host,f'Ai trông đồ ở {alt} được không?'),(friend,'Để mình, nhưng tan làm mới tới.'),(other,'Mình giữ chìa khóa cho tới lúc đó.'),(friend,'Đến nơi mình nhắn.')],
        [(other,'Ngoài trời tối sầm rồi.'),(who,'Mang áo mưa đi nhé.'),(host,'Trong tủ còn mấy cái dùng một lần.'),(friend,'Lúc về nhớ cất lại túi.')],
        [(friend,f'{host} ơi, sáng nay có ai chụp ảnh nhóm không?'),(host,'Có, máy để trong ba lô.'),(who,'Nhớ gửi tấm mọi người nhìn thẳng nhé.'),(other,'Tớ nhận chỉnh màu cho.')],
        [(who,'Ổ cắm cũ ai đem về rồi?'),(other,f'Hình như để bên {alt}.'),(friend,'Mình thấy dưới bàn, có dán tên.'),(host,'Ừ đúng nó rồi.')],
        [(host,'Có ai đi ngang bến xe không?'),(friend,'Tớ đi đường vòng, không ngang.'),(other,'Chờ tí mình ra đón cho.'),(host,'Cảm ơn nhiều nhé.')],
        [(friend,'Bản in bị mờ một góc kìa.'),(who,'Còn bản gốc không?'),(host,'Có trong thư mục hôm qua.'),(other,'Mình in lại rồi mang sang.')]]
    for arc in rng.sample(arcs,pick([3,4,5])):
        for speaker,text in arc:
            say(speaker,text)
    ref=f'{food} của {owner}' if focus=='named' else (f'{food} của mình' if focus=='both' else ('phần nói từ đầu' if focus=='recall' else 'phần của mình'))
    change={}
    missing=[]
    if action=='ignore':
        last=pick(['Nãy ai để quên mũ vậy?','Bữa trước ăn ngon thật','Câu đó tớ đùa thôi, giữ y vậy nha','Có ảnh menu hôm bữa không?','Tí gửi mình tấm ảnh chụp chung với'])
    elif action=='clarify':
        missing=[field]
        unknown=pick(['để mình xem lại','tí báo tiếp','chưa rõ','mình chưa biết','chờ chút mới tính được','để hỏi lại đã','chưa quyết','chưa chốt','tính sau','đang đợi bên kia báo'])
        request=dict(quantity=f'lấy {food}',item=f'cho mình {qty} phần',time='hẹn cả nhóm ăn tối',amount='chia đều hóa đơn cho nhóm')[field]
        last=pick(['Sửa','Điều chỉnh','Đổi']) if editing else pick(['Lập bảng','Mở','Tạo mới'])
        last+=f' {title}, {request}, {FIELDS[field]} thì {unknown}'
    elif editing:
        prefix=pick(['Sửa','Điều chỉnh','Đổi','Chuyển','Cập nhật'])
        last=f'{prefix} {title}, '
        if scenario=='order':
            last+=f'{ref} thành {qty} phần'
            change=dict(quantity=qty)
        elif scenario=='meal':
            last+=f'giờ ăn sang {time}'
            change=dict(time=time)
        else:
            last+=f'tổng tiền phải chia thành {amount}'
            change=dict(amount=amount)
    else:
        last=pick(['Lập bảng','Mở','Tạo mới','Lên giúp mình'])+f' {title}, '
        if scenario=='order':
            last+=f'gom {qty} phần {food} cho mình'
            change=dict(quantity=qty,name=food,owner=who)
        elif scenario=='meal':
            last+=f'cả nhóm hẹn ăn lúc {time}'
            change=dict(time=time)
        else:
            last+=f'chia đều {amount} cho nhóm'
            change=dict(amount=amount)
    say(who,last+pick(['',' nha',' với nhé',' giùm mình',' ạ']))
    expected=dict(action=action,scenario='none' if action=='ignore' else scenario,source=len(msgs)-1,
                  target=cid if editing else None,target_item=tid if editing and scenario=='order' and not missing else None,
                  changes=change if action in ('update','create') else {},missing_fields=missing,information_sufficient=not missing)
    meta={k:r[k] for k in ['source','original_id','dialogue_id','anchor']}
    meta.update(method='slot-adaptation',recall_turn=anchor if focus=='recall' and action=='update' else None)
    return dict(id=f'V9-{i:04}',split='train',provenance=meta,messages=msgs,state=state,expected=expected)


if __name__=='__main__':
    p=Path(sys.argv[1])
    data=[adapt(r,i) for i,r in enumerate(read(p/'origins.jsonl'))]
    data+=read(p.parent/'living_pilot_v8/living-v8.jsonl')
    assert len(data)==len(set((r['provenance']['source'],r['provenance']['original_id']) for r in data))==5000
    assert len({norm(' '.join(m['text'] for m in r['messages'])) for r in data})==len(data)
    write(p/'training.jsonl',data)
    print(Counter(x['expected']['action'] for x in data),sum(r['provenance'].get('recall_turn') is not None for r in data))
