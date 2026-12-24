import gzip
import json
from pathlib import Path
import torch

torch.set_num_threads(2)
def load(p):
    return [json.loads(s) for s in p.read_text('utf8').splitlines()]

def matrix(p,half=False):
    return torch.frombuffer(bytearray(gzip.decompress(p.read_bytes())),dtype=torch.float16 if half else torch.float32).float().reshape(-1,1024)

vectors={}
rows=[]
labels=[]
for path,files,key in [('v101',['hold1','hold2'],'holdout'),('v102',['freshA','freshB'],'cases'),('v103',['novelA','novelB'],'cases')]:
    base=Path('..')/path
    for part in files:
        vectors.update(zip(json.loads((base/(part+'.json')).read_text('utf8')),matrix(base/(part+'.gz'),True),strict=True))
    rows.extend(load(base/(key+'.jsonl')))
    labels.extend((base/('a'+path[1:]+'.txt')).read_text('utf8').split())
assert len(rows)==len(labels)==1200
classes=sorted({s[:3] for s in labels})
x=torch.nn.functional.normalize(torch.stack([vectors[r['turns'][-1]] for r in rows]))
x=torch.cat([x,torch.ones(len(x),1)],1)
y=torch.tensor([[float(s[:3]==k) for k in classes] for s in labels])
def fit(a,b):
    return torch.linalg.solve(a.T@a+.12*torch.eye(a.shape[1]),a.T@b)
for i in range(3):
    held=torch.arange(len(x))//400==i
    scores=x[held]@fit(x[~held],y[~held])
    values,indices=scores.topk(2,dim=1)
    strong=(values[:,0]>.55)&(values[:,0]-values[:,1]>.3)
    ok=indices[:,0]==y[held].argmax(1)
    print(i,int(strong.sum()),int((strong&ok).sum()))
weights={k:[round(v,6) for v in row] for k,row in zip(classes,fit(x,y).T.tolist())}
Path('recovery.json').write_text(json.dumps(weights,separators=(',',':')))
