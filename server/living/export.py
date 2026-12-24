import ast
import hashlib
import json
import sys
from pathlib import Path

import torch

root = Path(__file__).resolve().parent
tools = root.parents[1]/'tools/living'
base = Path(sys.argv[1]).resolve()
test = base/'living_v10'
freeze = json.loads((test/'freeze.json').read_text())
out = root/'target'
out.mkdir(exist_ok=True)


def verify(path):
    assert hashlib.sha256(path.read_bytes()).hexdigest() == freeze[path.name]
    return path


def patterns(name, function):
    tree = ast.parse(verify(tools/name).read_text('utf8'))
    node = next(x for x in tree.body if getattr(x, 'name', '') == function)
    calls = sorted((x for x in ast.walk(node) if isinstance(x, ast.Call)
                    and getattr(x.func, 'id', '') == 'has'), key=lambda x: (x.lineno, x.col_offset))
    return [x.args[0].value for x in calls]


with (out/'weights.bin').open('wb') as f:
    for file in ['living_eval_fresh_v8/V8-B.pt', 'living_v9/router-2731.pt', 'living_v9/heads-2731.pt']:
        state = torch.load(verify(base/file), weights_only=True, map_location='cpu')
        for name, value in state.items():
            if name.startswith('fields.'):
                continue
            if value.ndim == 2 and not name.startswith('metadata'):
                value = value.T
            print(name, list(value.shape))
            value.contiguous().numpy().astype('<f4').tofile(f)

(out/'patterns.json').write_text(json.dumps([patterns('v9_heads.py','slots'), patterns('v9_router.py','signals')]))
if '--check' in sys.argv:
    sys.path[:0] = [str(tools), str(base/'living_eval_fresh_v8')]
    import long_context as lc
    import numpy as np
    lc.add(lc.extra, 'train')
    lc.add(lc.b.read(lc.p/'blind.jsonl'), 'test')
    keys = json.loads((test/'units.json').read_text('utf8'))
    lc.cache.update(zip(keys, np.fromfile(test/'units.bin', '<f4').reshape(-1,1024), strict=True))
    with (out/'check.bin').open('wb') as f:
        for row in lc.b.read(test/'blind.jsonl'):
            for item in [m['text'] for m in row['messages'][-16:]] + [c['name'] for c in row['state']['objects']]:
                np.asarray(lc.cache[item], dtype='<f4').tofile(f)
