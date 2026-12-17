import hashlib
import json
import random
import re
import sys
import unicodedata
from collections import Counter
from pathlib import Path


def norm(s):
    return ''.join(c for c in unicodedata.normalize('NFKD',s.casefold().replace('đ','d')) if c.isalnum())


def read(path):
    return [json.loads(line) for line in path.read_text('utf-8-sig').splitlines()]


def write(path,rows):
    path.write_bytes(''.join(json.dumps(x,ensure_ascii=False)+'\n' for x in rows).encode())


def select(folder):
    used=read(folder/'parallel.jsonl')
    ids={(r['source'],r['original_id']) for r in used}
    seen={norm(' '.join(r['en'])) for r in used}
    rng=random.Random(3901)
    for k,quota in [('tm1',1900),('tm2',1100),('multiwoz21',1000)]:
        rows=json.loads((folder/f'{k}.json').read_text('utf8'))
        rng.shuffle(rows)
        for r in rows:
            origin=k,r['original_id']
            turns=r['turns']
            text=' '.join(t['utterance'] for t in turns)
            sig=norm(text)
            if origin in ids or sig in seen or r['data_split']!='train' or len(turns)<10:
                continue
            if re.search(r'@|https?|\d{5}|(?:\d[\s.-]*){7}',text):
                continue
            facts=[]
            for j,t in enumerate(turns):
                for a in t['dialogue_acts']['non-categorical']:
                    if a['domain'] not in ('restaurant','food-ordering','coffee_ordering','pizza_ordering','restaurant-search','restaurant_reservation'):
                        continue
                    v=a['value'].strip()
                    if a['slot'] not in ('name.restaurant','name','name.pizza','name.drink','name.item','type.food','food','name.store','type.topping','size.drink','size.pizza','book time','time.reservation'):
                        continue
                    if not re.fullmatch(r"[a-zA-Z0-9 :&'’.-]{3,42}",v) or v.casefold() not in t['utterance'].casefold():
                        continue
                    facts.append([j,a['domain'],a['slot'],v])
            anchors=[x for x in facts if x[2].startswith('name') or x[2] in ('type.food','food')]
            if not anchors:
                continue
            primary=next((x for x in reversed(anchors) if x[2].startswith('name')),anchors[-1])
            ids.add(origin)
            seen.add(sig)
            yield dict(source=k,original_id=origin[1],dialogue_id=r['dialogue_id'],split='train',
                       turns=[dict(speaker=t['speaker'],text=t['utterance']) for t in turns],
                       facts=facts,anchor=primary)
            quota-=1
            if not quota:
                break
        if quota:
            raise ValueError((k,quota))


if __name__=='__main__':
    out=Path(sys.argv[1])
    rows=list(select(out.parent/'living_pilot_v8'))
    assert len(rows)==4000
    write(out/'origins.jsonl',rows)
    print(Counter(r['source'] for r in rows),sum(len(r['turns']) for r in rows))
    print(Counter(r['anchor'][2] for r in rows))
