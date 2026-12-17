import copy
import sys
import unittest
from pathlib import Path

import torch
from v9_data import read
from v9_heads import Heads, resolve, infer


class Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows=read(folder/'training.jsonl')
        cls.model=Heads().eval()
        cls.model.load_state_dict(torch.load(folder/'heads-2731.pt',weights_only=True))

    def test_labels(self):
        self.assertEqual(len(self.rows),5000)
        for r in self.rows:
            g=r['expected']
            self.assertEqual(g['source'],len(r['messages'])-1)
            self.assertEqual(g['action']=='clarify',bool(g['missing_fields']))
            self.assertEqual(g['information_sufficient'],not g['missing_fields'])
            if g['action'] in ('update','conflict'):
                card=next(c for c in r['state']['objects'] if c['id']==g['target'])
                self.assertEqual(card['status']=='open',g['action']=='update')
                if g['scenario']=='order':
                    self.assertIn(g['target_item'],[t['id'] for t in card['items']])

    def test_no_label_input(self):
        for r in self.rows[::43]:
            base=dict(action='update',scenario='order')
            hidden=dict(messages=r['messages'],state=r['state'])
            self.assertEqual(infer(self.model,r,base),infer(self.model,hidden,base))

    def test_abstain(self):
        r=copy.deepcopy(next(x for x in self.rows if x['expected']['target_item']))
        c=next(c for c in r['state']['objects'] if c['scenario']=='order')
        r['state']={'objects':[c]}
        c['status']='closed'
        self.assertEqual(resolve(self.model,r,'order'),(None,None))
        c['status']='open'
        c['items']=[c['items'][0],dict(c['items'][0],id='duplicate')]
        self.assertEqual(resolve(self.model,r,'order'),(None,None))
        r['state']['replyTo']='absent'
        self.assertEqual(resolve(self.model,r,'order'),(None,None))

    def test_order_invariance(self):
        for row in self.rows[::17]:
            if row['expected']['action']!='update':
                continue
            r=copy.deepcopy(row)
            r['state']['objects'].reverse()
            for c in r['state']['objects']:
                c['items'].reverse()
            scene=row['expected']['scenario']
            self.assertEqual(resolve(self.model,row,scene),resolve(self.model,r,scene))

    def test_turn_distance(self):
        cases=[r for r in self.rows if r['provenance'].get('recall_turn') is not None]
        self.assertGreater(len(cases),100)
        exact=[0,0]
        for r in cases:
            g=r['expected']
            self.assertGreater(len(r['messages'])-1-r['provenance']['recall_turn'],9)
            for i,n in enumerate((9,32)):
                view=dict(r,messages=r['messages'][-n:])
                exact[i]+=resolve(self.model,view,'order')==(g['target'],g['target_item'])
        print('training recall probes',exact,len(cases))
        self.assertGreater(exact[1],exact[0])


if __name__=='__main__':
    folder=Path(sys.argv.pop())
    unittest.main()
