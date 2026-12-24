import gzip
import json
from pathlib import Path
import torch

torch.set_num_threads(2)
root=Path('../v101')
def load(p):
    return [json.loads(s) for s in p.read_text('utf8').splitlines()]

def matrix(p,half=False):
    return torch.frombuffer(bytearray(gzip.decompress(p.read_bytes())),dtype=torch.float16 if half else torch.float32).float().reshape(-1,1024)

vectors={}
for part in ['hold1','hold2']:
    vectors.update(zip(json.loads((root/(part+'.json')).read_text('utf8')),matrix(root/(part+'.gz'),True),strict=True))
audit=load(Path('../audit400/cases.jsonl'))
vectors.update(zip(dict.fromkeys(t for c in audit for t in c['turns']),matrix(Path('../audit400/vectors.gz')),strict=True))
rows=load(root/'holdout.jsonl')+audit
labels=(root/'a101.txt').read_text().split()+Path('../audit400/a.txt').read_text().split()
x=torch.nn.functional.normalize(torch.stack([vectors[c['turns'][-1]] for c in rows]))
x=torch.cat([x,torch.ones(len(x),1)],1)
ys=torch.tensor([float(s!='NI') for s in labels])
def fit(x,y):
    return torch.linalg.solve(x.T@x+.15*torch.eye(x.shape[1]),x.T@y)
for test in [slice(0,400),slice(400,None)]:
    mask=torch.ones(len(x),dtype=torch.bool)
    mask[test]=False
    pred=x[test]@fit(x[mask],ys[mask])
    print('cross-set positives below .5 and negatives above .5',int(((pred<.5)&(ys[test]>0)).sum()),int(((pred>=.5)&(ys[test]==0)).sum()))
w=fit(x,ys)
fields='tpljanmsrq'
ix=[i for i,s in enumerate(labels) if len(s)>2]
fy=torch.tensor([[float(s==labels[i][2]) for s in fields] for i in ix])
coeff=fit(x[ix],fy)
data={'intent':w.tolist(),'fields':dict(zip(fields,coeff.T.tolist()))}
Path('intent.json').write_text(json.dumps(data,separators=(',',':')))
