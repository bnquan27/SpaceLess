from pathlib import Path
import json
import sys
import zipfile
import hashlib


def pack(q):
    base=q.parent
    files={}
    for path in Path(__file__).parent.glob('v9*'):
        if path.suffix in ('.md','.py'):
            files['tools/living/'+path.name]=path
    for folder in (q,base/'living_v10'):
        for path in folder.glob('*'):
            if path.suffix in ('.pt','.json','.jsonl','.md','.bin'):
                files[path.relative_to(base).as_posix()]=path
        for path in folder.glob('*/*.jsonl'):
            if path.name in ('author.jsonl','blind.jsonl') or path.name.startswith('by-'):
                files[path.relative_to(base).as_posix()]=path
    for shot in (q/'gpui').glob('*.png'):
        files[shot.relative_to(base).as_posix()]=shot
    prev=base/'living_eval_fresh_v8'
    pilot=base/'living_pilot_v8'
    previous=[base/'living_chat_supplement/strict-668/living-chat-668.jsonl']
    previous.extend(base/f'living_eval_fresh_v{i}/evaluation-600.jsonl' for i in range(1,9))
    previous.extend(base/'living_eval_fresh_v7'/f'units-{k}.npz' for k in ['train','test'])
    previous.extend(prev/s for s in ['long_context.py','benchmark.py','sequence.py','blind.jsonl','train.json','test.json','train.bin','test.bin','V8-B.pt','V8-B-16.json'])
    previous.extend(pilot/s for s in ['living-v8.jsonl','unflagged.jsonl','parallel.jsonl','REPORT.md','MULTIWOZ-MIT.txt','APACHE-2.0.txt','sources.json','reproduce.py','select_train.py','vi.json','build.py','audit.py'])
    for path in previous:
        files[path.relative_to(base).as_posix()]=path
    manifest={k:hashlib.sha256(path.read_bytes()).hexdigest() for k,path in files.items()}
    with zipfile.ZipFile(q/'living-v9-v10.zip','w',zipfile.ZIP_DEFLATED,compresslevel=2) as z:
        for key,path in files.items():
            z.write(path,key)
        z.writestr('checksums.json',json.dumps(manifest,indent=2))
    with zipfile.ZipFile(q/'living-v9-v10.zip') as z:
        for k,sha in manifest.items():
            assert hashlib.sha256(z.read(k)).hexdigest()==sha
    print(len(manifest),Path(z.filename).stat().st_size)


if __name__=='__main__':
    pack(Path(sys.argv[1]))
