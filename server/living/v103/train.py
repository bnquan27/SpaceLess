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
for part in ['freshA','freshB']:
    base=Path('../v102')
    vectors.update(zip(json.loads((base/(part+'.json')).read_text('utf8')),matrix(base/(part+'.gz'),True),strict=True))
rows+=load(base/'cases.jsonl')
labels+=(base/'a102.txt').read_text().split()
x=torch.nn.functional.normalize(torch.stack([vectors[r['turns'][-1]] for r in rows]))
x=torch.cat([x,torch.ones(len(x),1)],1)
assert len(rows)==len(labels)==1200
def fit(x,y):
    return torch.linalg.solve(x.T@x+.12*torch.eye(x.shape[1]),x.T@y)
def encode(labels,classes):
    return torch.tensor([[float(s==label) for label in classes] for s in labels])
classes=['NI','M','O','E']
domain=encode([s if s=='NI' else s[0] for s in labels],classes)
def weights(x,y,classes):
    return {k:[round(v,6) for v in row] for k,row in zip(classes,fit(x,y).T.tolist())}
w=weights(x,domain,classes)
ids=[i for i,s in enumerate(labels) if len(s)>2]
fields='tpljanmsrq'
w.update(weights(x[ids],encode([labels[i][2] for i in ids],fields),fields))
for i in range(3):
    test=torch.arange(1200)//400==i
    score=x[test]@fit(x[~test],domain[~test])
    print('out-of-fold domains',i,int((score.argmax(1)==domain[test].argmax(1)).sum()))
Path('weights.json').write_text(json.dumps(w,separators=(',',':')))
