import sys
from pathlib import Path
from copy import deepcopy

import torch
from torch import nn
from v9_router import signals, predict, Heads, read


def verify(folder):
    trained=folder.parent/'living_v9'
    rows=read(folder/'blind.jsonl')
    base=read(folder/'base.jsonl')
    for seed in [2731,4217,9103]:
        pointer=Heads().eval()
        pointer.load_state_dict(torch.load(trained/f'heads-{seed}.pt',weights_only=True))
        width=len(signals(rows[0],base[0]))
        router=nn.Sequential(nn.Linear(width,64),nn.GELU(),nn.Dropout(.15),nn.Linear(64,16))
        router.load_state_dict(torch.load(trained/f'router-{seed}.pt',weights_only=True))
        router.eval()
        def run(row,y):
            return predict(router,pointer,row,torch.tensor(signals(row,y),dtype=torch.float32))
        count=0
        heldout=folder.name!='living_v9'
        targets=read(folder/f'pred-{seed}.jsonl') if heldout else [run(x,y) for x,y in zip(rows,base,strict=True)]
        for x,y,t in zip(rows,base,targets,strict=True):
            r=deepcopy(x)
            r['expected']={'action':'unexpected'}
            r['state']['objects'].reverse()
            for c in r['state']['objects']:
                c['items'].reverse()
            assert run(r,y)==t,(r['id'],t)
            if t['action']!='update':
                continue
            count+=1
            c=next(c for c in r['state']['objects'] if c['id']==t['target'])
            assert c['scenario']==t['scenario'] and c['status']=='open'
            assert t['scenario']!='order' or t['target_item'] in [item['id'] for item in c['items']]
            for o in r['state']['objects']:
                o['status']='closed'
            assert run(r,y)['action']!='update'
            r['state']['objects']=[]
            assert run(r,y)['action']!='update'
        print(seed,len(rows),count)


if __name__=='__main__':
    verify(Path(sys.argv[1]))
