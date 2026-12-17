import sys
from pathlib import Path
import torch
from v9_heads import Heads, infer
from v9_guard import route


def run(model):
    items=[dict(owner=owner,name=name,id=str(i)) for i,(owner,name) in enumerate(
        [('An','trà'),('An','trà đào'),('Thư','trà đào')],1)]
    state={'objects':[dict(id='d',scenario='order',name='Tăng ca',status='open',items=items)]}
    for last,want in [('Mình đổi trà đào thành 3 phần nhé','2'),('Tăng trà đào của Thư lên 2 phần','3'),
                      ('Sửa phần của mình',None),('Lấy thêm một phần, chưa rõ món',None),
                      ('Bỏ giúp mình một phần trà','1'),('Đổi trà của An thành 2 ly','1')]:
        row=dict(messages=[dict(speaker='An',text=last)],state=state)
        x=route(model,row,infer(model,row,dict(action='update',scenario='order')))
        assert x['target_item']==want and x['action']==('update' if want else 'clarify'),(last,x)


if __name__=='__main__':
    for seed in [2731,4217,9103]:
        net=Heads().eval()
        net.load_state_dict(torch.load(Path(sys.argv[1])/f'heads-{seed}.pt',weights_only=True))
        run(net)
        print(seed,'OK')
