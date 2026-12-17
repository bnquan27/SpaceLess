import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import torch
from torch import nn

SCENARIOS = ["none", "meal", "order", "expense"]
ACTIONS = ["ignore", "create", "update", "clarify", "conflict"]
SEED = 2731


def read(path):
    return [json.loads(line) for line in path.read_text("utf-8-sig").splitlines()]


def save(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2), "utf8")


def texts(rows):
    return ["\n".join(r["messages"][:-1] + ["> " + r["messages"][-1]]) for r in rows]


def digest(rows):
    return hashlib.sha256(json.dumps(texts(rows), ensure_ascii=False).encode()).hexdigest()


def features(row):
    state = row.get("state", {})
    objects = state.get("objects", [])
    last = row["messages"][-1].casefold()
    result = ["state" in row, bool(state.get("replyTo")), min(len(objects), 3)]
    for scenario in SCENARIOS[1:]:
        cards = [c for c in objects if c["scenario"] == scenario]
        for group in [cards, [c for c in cards if c["id"] == state.get("replyTo")],
                      [c for c in cards if c["name"].casefold() in last]]:
            result.extend(min(2, sum(c["status"] == status for c in group))
                          for status in ("open", "locked", "closed"))
    return result


def inputs(rows, cache):
    data = np.load(cache)
    if str(data["digest"]) != digest(rows):
        raise ValueError("Embedding cache does not match ordered conversations")
    matrix = torch.from_numpy(data["vectors"]).float()
    if matrix.shape != (len(rows), 1024) or not torch.isfinite(matrix).all() or (matrix.norm(dim=1) == 0).any():
        raise ValueError("Invalid BGE-M3 embeddings")
    state = torch.tensor([features(r) for r in rows], dtype=torch.float32)
    return torch.cat([nn.functional.normalize(matrix) * 32, state * 4], dim=1)


def labels(rows):
    return torch.tensor([[SCENARIOS.index(r["expected"]["scenario"]),
                          ACTIONS.index(r["expected"]["action"])] for r in rows])


def model(width):
    return nn.Sequential(nn.Linear(width, 256), nn.GELU(), nn.Dropout(.25),
                         nn.Linear(256, 128), nn.GELU(), nn.Dropout(.2), nn.Linear(128, 9))


def fit(x, y):
    torch.manual_seed(SEED)
    net = model(x.size(1))
    optimizer = torch.optim.AdamW(net.parameters(), lr=.001)
    for _ in range(16):
        for ids in torch.randperm(len(x)).split(64):
            logits = net(x[ids])
            loss = nn.functional.cross_entropy(logits[:, :4], y[ids, 0])
            loss += nn.functional.cross_entropy(logits[:, 4:], y[ids, 1])
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
    return net.eval()


def decisions(logits, temperature):
    scenario = torch.softmax(logits[:, :4] / temperature, dim=1)
    action = torch.softmax(logits[:, 4:] / temperature, dim=1)
    act = action.argmax(1)
    domain = torch.where(act == 0, 0, scenario[:, 1:].argmax(1) + 1)
    conf = action.max(1).values * scenario.gather(1, domain[:, None]).flatten()
    return torch.stack([domain, act], 1), conf


def target(row, scenario):
    state = row.get("state", {})
    cards = state.get("objects", [])
    if state.get("replyTo"):
        matches = [c for c in cards if c["id"] == state["replyTo"]]
    else:
        matches = [c for c in cards if c["scenario"] == scenario]
    if len(matches) == 1 and matches[0]["status"] == "open" and matches[0]["scenario"] == scenario:
        return matches[0]["id"]
    return None


def train(rows, folds, x, folder, fit_model=fit, weights='mlp.pt'):
    y = labels(rows)
    logits = torch.empty((len(x), 9))
    with torch.no_grad():
        for fold in range(3):
            valid = folds == fold
            with torch.enable_grad():
                net = fit_model(x[~valid], y[~valid])
            logits[valid] = net(x[valid])[:, :9]
    def nll(t):
        return float(nn.functional.cross_entropy(logits[:, :4]/t, y[:, 0]) +
                     nn.functional.cross_entropy(logits[:, 4:]/t, y[:, 1]))
    temp = min([i/10 for i in range(5, 41)], key=nll)
    pred, conf = decisions(logits, temp)
    correct = (pred == y).all(1)
    eligible = torch.tensor([target(r, SCENARIOS[int(p[0])]) is not None for r,p in zip(rows,pred)])
    candidates = []
    for n in range(0, 101):
        keep = eligible & (pred[:, 1] == 2) & (conf >= n/100)
        count = int(keep.sum())
        if count >= 20:
            candidates.append((n/100, count, int(correct[keep].sum())))
    threshold = next((t for t,n,c in candidates if c/n >= .95), 1.01)
    save(folder/"calibration.json", dict(temperature=temp, threshold=threshold, grid=candidates,
         correct=int(correct.sum()), count=len(rows), digest=digest(rows)))
    fitted = fit_model(x, y)
    torch.save(fitted.state_dict(), folder/weights)
    print("OOF", len(rows), int(correct.sum()), temp, threshold, candidates[:1], candidates[-1:])


def infer(rows, x, folder, net=None, weights="mlp.pt"):
    config = json.loads((folder/"calibration.json").read_text())
    if net is None:
        net = model(x.size(1))
    net.load_state_dict(torch.load(folder/weights, weights_only=True))
    with torch.no_grad():
        logits = net.eval()(x)
        pred, conf = decisions(logits[:, :9], config["temperature"])
    results = []
    for r, (s,a), score in zip(rows,pred.tolist(),conf.tolist()):
        card = target(r, SCENARIOS[s]) if a == 2 else None
        high = bool(card and score >= config["threshold"])
        results.append(dict(id=r["id"], scenario=SCENARIOS[s], action=ACTIONS[a],
                            source=len(r["messages"])-1, target=card, score=score, acceptedUpdate=high))
    if logits.size(1) == 10:
        for obj, prob in zip(results, logits[:, 9].sigmoid().tolist()):
            obj["needsClarification"] = prob
    save(folder/"predictions.json", results)


if __name__ == "__main__":
    torch.set_num_threads(2)
    mode, directory = sys.argv[1:]
    folder = Path(directory)
    if mode == "train":
        base = folder.parent
        files = [base/"living_chat_supplement/strict-668/living-chat-668.jsonl"]
        files += [base/f"living_eval_fresh_v{i}/evaluation-600.jsonl" for i in range(1,6)]
        groups = [read(p) for p in files]
        rows = [r for g in groups for r in g]
        folds = []
        for group in groups:
            authors = sorted({r["author"] for r in group})
            folds += [authors.index(r["author"]) % 3 for r in group]
        assert len(rows) == len({r["id"] for r in rows}) == 3668
        train(rows, torch.tensor(folds), inputs(rows, folder/"train.npz"), folder)
    elif mode == "infer":
        rows = read(folder/"evaluation-600.jsonl")
        infer(rows, inputs(rows, folder/"test.npz"), folder)
    else:
        raise ValueError("Use train or infer")
