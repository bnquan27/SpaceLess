from pathlib import Path
import json
import subprocess
import sys
from collections import Counter

from benchmark import read, save


def exact(row, prediction):
    return all(row["expected"][k] == prediction[k] for k in ["scenario", "action", "source"])


def interval(correct, total):
    if total == 0:
        return None
    fraction = correct / total
    z = 1.96
    mid = fraction + z*z/(2*total)
    radius = z*(fraction*(1-fraction)/total+z*z/(4*total*total))**.5
    return [round(100*x/(1+z*z/total), 2) for x in [mid-radius, mid+radius]]


def evaluate(rows, predictions, mode):
    counts = Counter()
    for row, pred in zip(rows, predictions, strict=True):
        truth = row["expected"]
        good = exact(row, pred)
        act = pred["action"]
        counts["correct"] += good
        counts["correctAction"] += act == truth["action"]
        counts["correctScenario"] += pred["scenario"] == truth["scenario"]
        counts["correct_"+row["author"]] += good
        counts["correct_"+truth["action"]] += good
        counts["pred_"+act] += 1
        counts["falseCreate"] += act == "create" and truth["action"] == "ignore"
        counts["miss"] += act == "ignore" and truth["action"] != "ignore"
        counts["matrix_"+truth["action"]+"_"+act] += 1
        if act == "update":
            target = good and pred.get("target") == truth["target"]
            counts["target"] += target
            high = pred["confidence"] == "high" if mode == "rust" else pred["acceptedUpdate"]
            if high:
                counts["accepted"] += 1
                counts["acceptedExact"] += good
                counts["acceptedTarget"] += target
    return dict(counts, interval=interval(counts["acceptedTarget"], counts["accepted"]))


if __name__ == "__main__":
    out, exe = map(Path, sys.argv[1:])
    rows = read(out/"evaluation-600.jsonl")
    mlp = json.loads((out/"predictions.json").read_text("utf8"))
    data = "".join(json.dumps(dict(messages=r["messages"], state=r["state"]))+"\n" for r in rows)
    rust = list(map(json.loads, subprocess.run([exe, "route"], input=data, encoding="utf8",
                                              capture_output=True, check=True).stdout.splitlines()))
    if len(rows) != len(mlp) or any(r["id"] != p["id"] for r,p in zip(rows,mlp)):
        raise ValueError("Unmatched prediction IDs")
    results = {k:evaluate(rows, ps, k) for k,ps in [("rust",rust), ("mlp",mlp)]}
    results["paired"] = dict(Counter(f"{exact(r,a)}-{exact(r,b)}" for r,a,b in zip(rows,rust,mlp)))
    save(out/"metrics.json", results)
    with (out/"paired.jsonl").open("w", encoding="utf8") as f:
        for r, a, b in zip(rows, rust, mlp):
            print(json.dumps(dict(id=r["id"], expected=r["expected"], rust=a, mlp=b),
                             ensure_ascii=False), file=f)
