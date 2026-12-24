from pathlib import Path
import json, random
from collections import defaultdict
import torch
import numpy as np
from torch import nn

torch.set_num_threads(3)
out = Path('../target')
rows = [json.loads(s) for s in (out/'train101.jsonl').read_text('utf8').splitlines()]
x = torch.from_numpy(np.fromfile(out/'train101.bin', dtype='<f4').reshape(len(rows), -1))
fields = 'none time place item amount people size quantity remove join leave'.split()
targets = 'none single first second last pair named all'.split()
y = torch.tensor([['NMOE'.index(r['code'][0]), 'ICUQX'.index(r['code'][1]),
                   fields.index(r['field']) if r['field'] else -100,
                   targets.index(r['target']) if r['target'] else -100] for r in rows])
groups = defaultdict(list)
for i,r in enumerate(rows):
    groups[r['bucket']].append(i)
v = groups['validation']
hard = groups['hard']
train = [i for i,r in enumerate(rows) if r['split']=='train']
sizes = [4,5,len(fields),len(targets)]
loss = nn.CrossEntropyLoss()
report = {'counts':{b:len(ids) for b,ids in groups.items()},
          'endings':{k:len({rows[i]['turns'][-1] for i in ids}) for k,ids in [('train',train),('validation',v),('hard',hard)]},
          'runs':[]}

def epoch(i):
    rng=random.Random(391+i)
    ids=[]
    for name,n in zip(['original','semantic','state','noise','negative','regression'],[7200,4800,4800,2400,3600,1200]):
        pool=groups[name]
        ids.extend(rng.sample(pool,n))
    extra=rng.sample(groups['legacy'],2400)
    ids[:1600]=extra[:1600]
    ids[19200:20000]=extra[1600:]
    return torch.tensor(ids)[torch.randperm(len(ids))]

def score(logits,idx):
    pred=torch.stack([p.argmax(1) for p in logits],1)
    ok=pred==y[idx]
    mask=y[idx,3]>0
    return {'domain':int(ok[:,0].sum()),'exact':int(ok[:,:2].all(1).sum()),
            'target':int(ok[mask,3].sum()),'targets':int(mask.sum()),
            'falseWrites':int(((y[idx,0]==0)&((pred[:,1]==1)|(pred[:,1]==2))).sum())}

def train_one(seed,variant):
    torch.manual_seed(seed)
    width=1055 if variant=='D' else x.shape[1]
    net=nn.Sequential(nn.Linear(width,64),nn.ReLU(),nn.Dropout(.18),nn.Linear(64,sum(sizes)))
    opt=torch.optim.AdamW(net.parameters(),lr=.003)
    for e in range(10):
        for ids in epoch(e).split(384):
            pred=net(x[ids,:width]).split(sizes,dim=1)
            value=sum(loss(p,y[ids,i]) for i,p in enumerate(pred) if i<2 or variant!='B')
            opt.zero_grad()
            value.backward()
            opt.step()
    net.eval()
    with torch.no_grad():
        logits=net(x[v,:width]).split(sizes,dim=1)
        scores=score(logits,v)
        scores.update(seed=seed,variant=variant)
        report['runs'].append(scores)
        print(scores,flush=True)
        return net,scores

runs=[train_one(seed,variant) for variant in 'BCD' for seed in (2731,4217,9103)]
net,chosen=max((r for r in runs if r[1]['variant']=='D'),key=lambda r:r[1]['exact']-5*r[1]['falseWrites']+r[1]['target'])
with torch.no_grad():
    val=net(x[v,:1055]).split(sizes,dim=1)
    temperature=[min([.6,.8,1.,1.2,1.5,2.,2.5,3.,4.],key=lambda t:loss(p/t,y[v,i]).item()) for i,p in enumerate(val)]
    report['hard']=score(net(x[hard,:1055]).split(sizes,dim=1),hard)
    report['selected']=chosen
    report['temperature']=temperature
    weights=torch.cat([p.flatten() for p in net.parameters()]).numpy().astype('<f4')
    weights.tofile(out/'heads101.bin')
    parity=net(x[hard,:1055])
    (out/'parity101.json').write_text(json.dumps([p.argmax(1).tolist() for p in parity.split(sizes,dim=1)]))
    Path('training.json').write_text(json.dumps(report,indent=2)+'\n')
    print(report['hard'],report['endings'])
