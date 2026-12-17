import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
import torch
from torch import nn

import benchmark as b


def development(parent):
    files = [parent/"living_chat_supplement/strict-668/living-chat-668.jsonl"]
    files += [parent/f"living_eval_fresh_v{i}/evaluation-600.jsonl" for i in range(1, 7)]
    rows, folds = [], []
    for path in files:
        group = b.read(path)
        authors = sorted({r["author"] for r in group})
        rows.extend(group)
        folds.extend(authors.index(r["author"]) % 3 for r in group)
    if len(rows) != 4268 or len({r["id"] for r in rows}) != len(rows):
        raise ValueError("Unexpected training corpus")
    return rows, torch.tensor(folds)


def units(rows):
    return list(dict.fromkeys(t for r in rows for t in
                              r["messages"] + [c["name"] for c in r.get("state", {}).get("objects", [])]))


def lookup(rows, test, folder):
    train_keys = units(rows)
    keys = train_keys.copy()
    if test:
        keys = list(dict.fromkeys(keys + units(test) + b.texts(test)))
    result = {}
    for label, items in [("train", train_keys), ("test", keys[len(train_keys):])]:
        if not items:
            continue
        with np.load(folder/f"units-{label}.npz") as data:
            digest = hashlib.sha256(json.dumps(items, ensure_ascii=False).encode()).hexdigest()
            if str(data["digest"]) != digest:
                raise ValueError("Wrong unit cache order")
            matrix = torch.from_numpy(data["vectors"])
        if matrix.shape != (len(items), 1024) or not torch.isfinite(matrix).all() or (matrix.norm(dim=1) == 0).any():
            raise ValueError("Invalid unit embedding")
        result.update(zip(items, nn.functional.normalize(matrix)*32))
    return result


def sequences(rows, whole, vectors):
    length = max(min(len(r["messages"]), 9) + len(r.get("state", {}).get("objects", [])) for r in rows)
    data = torch.zeros(len(rows), length + 1, whole.size(1) + 4)
    data[:, 0, :-4] = whole
    data[:, 0, -4] = 1
    for i, row in enumerate(rows):
        turns = row["messages"][-9:]
        for j, text in enumerate(reversed(turns), start=1):
            data[i, j, :1024] = vectors[text]
            data[i, j, -4] = 1+j
        state = row.get("state", {})
        for j, card in enumerate(state.get("objects", []), start=len(turns)+1):
            data[i, j, :1024] = vectors[card["name"]]
            data[i, j, -4:] = torch.tensor([
                11, b.SCENARIOS.index(card["scenario"]),
                1 + ["open", "locked", "closed"].index(card["status"]),
                int(card["id"] == state.get("replyTo"))])
    return data


class Encoder(nn.Module):
    def __init__(self):
        super().__init__()
        self.input = nn.Linear(1054, 128)
        self.metadata = nn.ModuleList(nn.Embedding(n, 128, padding_idx=0) for n in (12, 4, 4, 2))
        block = nn.TransformerEncoderLayer(128, 4, 512, .2, "gelu", batch_first=True, norm_first=True)
        self.layers = nn.TransformerEncoder(block, 2, enable_nested_tensor=False)
        self.output = nn.Sequential(nn.LayerNorm(128), nn.Linear(128, 10))

    def forward(self, data):
        attrs = data[:, :, -4:].long()
        hidden = self.input(data[:, :, :-4])
        for idx, table in enumerate(self.metadata):
            hidden = hidden + .5*table(attrs[:, :, idx])
        hidden = self.layers(hidden, src_key_padding_mask=attrs[:, :, 0] == 0)
        return self.output(hidden[:, 0])


def fit(x, y):
    torch.manual_seed(b.SEED)
    net = Encoder()
    opt = torch.optim.AdamW(net.parameters(), lr=.0005)
    for _ in range(16):
        for ids in torch.randperm(len(x)).split(64):
            logits = net(x[ids])
            loss = nn.functional.cross_entropy(logits[:, :4], y[ids, 0])
            loss += nn.functional.cross_entropy(logits[:, 4:9], y[ids, 1])
            loss += .25*nn.functional.binary_cross_entropy_with_logits(
                logits[:, 9], (y[ids, 1] == b.ACTIONS.index("clarify")).float())
            opt.zero_grad()
            loss.backward()
            nn.utils.clip_grad_norm_(net.parameters(), 1.)
            opt.step()
    return net.eval()


def run(mode, architecture, folder):
    torch.set_num_threads(2)
    training, folds = development(folder.parent)
    test = b.read(folder/"evaluation-600.jsonl") if mode == "infer" else []
    dest = folder/architecture
    dest.mkdir(exist_ok=True)
    if test:
        cache = lookup(training, test, folder)
        matrix = torch.stack([cache[t] for t in b.texts(test)])
        structured = torch.tensor([b.features(r) for r in test], dtype=torch.float32)
        x = torch.cat([matrix, 4*structured], dim=1)
    else:
        prev = folder.parent/"living_eval_fresh_v6"
        x = torch.cat([b.inputs(training[:3668], prev/"train.npz"),
                       b.inputs(training[3668:], prev/"test.npz")])
    if architecture == "encoder":
        x = sequences(test or training, x, cache if test else lookup(training, [], folder))
        if test:
            b.infer(test, x, dest, Encoder(), "encoder.pt")
        else:
            b.train(training, folds, x, dest, fit, "encoder.pt")
    elif test:
        b.infer(test, x, dest)
    else:
        b.train(training, folds, x, dest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["train", "infer"])
    parser.add_argument("architecture", choices=["mlp", "encoder"])
    parser.add_argument("folder", type=Path)
    run(**vars(parser.parse_args()))
