import hashlib
import json
import sys
from pathlib import Path

import torch
from v9_data import norm, read, write
from v9_heads import Heads, evaluate
from v9_router import signals, predict, score_pointer
from torch import nn


def prepare(out):
    v8=out.parent/'living_eval_fresh_v8'
    sys.path.insert(0,str(v8))
    import long_context as lc
    lc.add(lc.extra,'train')
    lc.add(read(v8/'blind.jsonl'),'test')
    rows=[r for name in 'GHI' for r in read(out/name/'blind.jsonl')]
    assert len(rows)==600 and len({r['id'] for r in rows})==600
    assert all('expected' not in r and 16<=len(r['messages'])<=32 and len({m['speaker'] for m in r['messages']})>=3 for r in rows)
    def signature(r):
        return norm(' '.join(m if isinstance(m,str) else m['text'] for m in r['messages']))
    previous=lc.train+read(out.parent/'living_v9/training.jsonl')+read(out.parent/'living_v9/evaluation.jsonl')+read(v8/'blind.jsonl')
    assert len(set(map(signature,rows)))==600 and not set(map(signature,rows)).intersection(map(signature,previous))
    write(out/'blind.jsonl',rows)
    keys=list(dict.fromkeys(t for r in rows for t in [m['text'] for m in r['messages'][-16:]]+[c['name'] for c in r['state']['objects']] if t not in lc.cache))
    (out/'units.json').write_text(json.dumps(keys,ensure_ascii=False),'utf8')
    print(len(keys),sum(len(t.encode()) for t in keys))
    return rows,lc,keys


def baseline(out):
    import numpy as np
    rows,lc,keys=prepare(out)
    data=np.fromfile(out/'units.bin',dtype='<f4').reshape(len(keys),1024)
    assert np.isfinite(data).all() and (np.linalg.norm(data,axis=1)>0).all()
    lc.cache.update(zip(keys,torch.nn.functional.normalize(torch.from_numpy(data))*32))
    net=lc.q.Encoder().eval()
    net.load_state_dict(torch.load(lc.p/'V8-B.pt',weights_only=True))
    write(out/'base.jsonl',lc.predict(net,rows,16))


def adjudicate(out):
    rows=[]
    disagreements=[]
    for name,reader in zip('GHI','IGH'):
        labels={r['id']:r for r in read(out/name/f'by-{reader}.jsonl')}
        assert len(labels)==200
        for r in read(out/name/'author.jsonl'):
            g=r['expected']
            h=labels[r['id']]
            keys=['scenario','action']
            if g['action']=='update':
                keys.extend(['target','target_item'])
            if g['action']=='clarify':
                keys.append('missing_fields')
            if any(g.get(k)!=h.get(k) for k in keys):
                disagreements.append(dict(id=r['id'],author=g,review=h))
            rows.append(r)
    for r,s in zip(rows,read(out/'blind.jsonl'),strict=True):
        assert {k:r[k] for k in s}==s
    write(out/'disputes.jsonl',disagreements)
    print('disputes',len(disagreements))
    if disagreements:
        rulings={x['id']:x for x in read(out/'rulings.jsonl')} if (out/'rulings.jsonl').exists() else {}
        if set(rulings)!={x['id'] for x in disagreements}:
            raise ValueError('Unresolved labels')
        for r in rows:
            if r['id'] in rulings:
                r['expected']=rulings[r['id']]['expected']
    write(out/'evaluation.jsonl',rows)
    print(hashlib.sha256((out/'evaluation.jsonl').read_bytes()).hexdigest())


def score(out):
    rows=read(out/'evaluation.jsonl')
    base=[dict(b,missing='unknown') for b in read(out/'base.jsonl')]
    results={'V8-B':evaluate(rows,base)}
    v9=out.parent/'living_v9'
    for seed in (2731,4217,9103):
        net=Heads()
        net.load_state_dict(torch.load(v9/f'heads-{seed}.pt',weights_only=True))
        net.eval()
        blind=read(out/'blind.jsonl')
        x=torch.tensor([signals(r,b) for r,b in zip(blind,base,strict=True)],dtype=torch.float32)
        router=nn.Sequential(nn.Linear(x.size(1),64),nn.GELU(),nn.Dropout(.15),nn.Linear(64,16))
        router.load_state_dict(torch.load(v9/f'router-{seed}.pt',weights_only=True))
        router.eval()
        pred=[predict(router,net,r,f) for r,f in zip(blind,x,strict=True)]
        write(out/f'pred-{seed}.jsonl',pred)
        counts=evaluate(rows,pred)
        for r,y in zip(rows,pred,strict=True):
            g=r['expected']
            if g['action']=='update':
                resolved=score_pointer(net,r,g['scenario'])
                counts['oracle_exact']+=resolved==(g['target'],g.get('target_item'))
                counts['oracle_all']+=1
                if g.get('target_item'):
                    counts['oracle_item']+=resolved==(g['target'],g['target_item'])
            if y['action']=='update' and y['target'] and (y['scenario']!='order' or y['target_item']):
                counts['ready']+=1
                assert any(c['id']==y['target'] and c['status']=='open' for c in r['state']['objects'])
        results[str(seed)]=counts
    (out/'results.json').write_text(json.dumps(results,indent=2),'utf8')
    print(results)


if __name__=='__main__':
    mode,out=sys.argv[1:]
    {'prepare':prepare,'adjudicate':adjudicate,'baseline':baseline,'score':score}[mode](Path(out))
