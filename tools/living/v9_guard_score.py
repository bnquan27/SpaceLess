import json
import sys
from pathlib import Path
import torch
from v9_heads import Heads,evaluate,read,write
from v9_guard import route

out=Path(sys.argv[1])
rows=read(out/'evaluation.jsonl')
blind=read(out/'blind.jsonl')
scores={}
for seed in [2731,4217,9103]:
    model=Heads().eval()
    model.load_state_dict(torch.load(out/f'heads-{seed}.pt',weights_only=True))
    pred=[route(model,r,y) for r,y in zip(blind,read(out/f'pred-{seed}.jsonl'),strict=True)]
    scores[seed]=evaluate(rows,pred)
    write(out/f'guarded-{seed}.jsonl',pred)
print(scores)
(out/'guarded.json').write_text(json.dumps(scores,indent=2),'utf8')
