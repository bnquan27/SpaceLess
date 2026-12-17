from v9_heads import normalize, contains, resolve


def specific(row):
    last=normalize(row['messages'][-1]['text'])
    def narrow(options):
        matches=[normalize(o['name']) for o in options if contains(last,o['name'])]
        if not matches:
            return options
        short={v for v in matches if any(v!=w and contains(w,v) and not contains(last.replace(w,' '),v) for w in matches)}
        return [o for o in options if normalize(o['name']) not in short]
    state=row['state']
    cards=state['objects']
    if not state.get('replyTo'):
        cards=narrow(cards)
    result=[]
    for card in cards:
        items=narrow(card.get('items',[]))
        owned=[t for t in items if contains(last,t['owner'])]
        result.append(dict(card,items=owned or items))
    return dict(row,state=dict(state,objects=result))


def route(model,row,pred):
    if pred['action']!='update':
        return pred
    card,item=resolve(model,specific(row),pred['scenario'])
    if not card or (pred['scenario']=='order' and not item):
        field='target'
        matching=[c for c in row['state']['objects'] if c['scenario']==pred['scenario']]
        if len(matching)==1 and matching[0]['status']=='open' and pred['scenario']=='order':
            field='target_item'
        return dict(pred,action='clarify',missing=field,target=None,target_item=None)
    return dict(pred,target=card,target_item=item)
