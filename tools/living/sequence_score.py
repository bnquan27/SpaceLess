import json
import subprocess
import sys
from collections import Counter
from pathlib import Path

from benchmark import ACTIONS, read, save
from benchmark_score import evaluate, exact


def summarize(rows, predictions, name):
    stats = evaluate(rows, predictions, "rust" if name == "rust" else "mlp")
    support = Counter(r["expected"]["action"] for r in rows)
    stats["macroF1"] = sum(2 * stats.get("matrix_"+act+"_"+act, 0) /
                           (support[act]+stats.get("pred_"+act, 0)) for act in ACTIONS) / len(ACTIONS)
    return stats


def compare(folder, binary):
    rows = read(folder/"evaluation-600.jsonl")
    if len(rows) != 600 or len({r["id"] for r in rows}) != 600:
        raise ValueError("Invalid evaluation set")
    data = "".join(json.dumps(dict(messages=r["messages"], state=r["state"]))+"\n" for r in rows)
    rust = subprocess.run([binary, "route"], input=data, capture_output=True, check=True, encoding="utf8")
    by_model = {"rust": list(map(json.loads, rust.stdout.splitlines()))}
    for name in ["mlp", "encoder"]:
        preds = json.loads((folder/name/"predictions.json").read_text("utf8"))
        if [p["id"] for p in preds] != [r["id"] for r in rows]:
            raise ValueError("Prediction IDs do not match")
        by_model[name] = preds
    summary = {name: summarize(rows, ps, name) for name,ps in by_model.items()}
    for name in ["rust", "mlp"]:
        counts = Counter((exact(r, a), exact(r, b)) for r,a,b in
                         zip(rows, by_model[name], by_model["encoder"], strict=True))
        summary["encoder_vs_"+name] = dict(both=counts[True, True], neither=counts[False, False],
                                           gain=counts[False, True], loss=counts[True, False])
    save(folder/"metrics.json", summary)
    with (folder/"paired.jsonl").open("w", encoding="utf8") as stream:
        for i, row in enumerate(rows):
            result = {"id":row["id"], "expected":row["expected"]}
            result.update({name:ps[i] for name,ps in by_model.items()})
            print(json.dumps(result, ensure_ascii=False), file=stream)
    for name, metrics in summary.items():
        print(name, {k:v for k,v in metrics.items() if not k.startswith("matrix_")})


if __name__ == "__main__":
    compare(*map(Path, sys.argv[1:]))
