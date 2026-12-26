import json
import sys
from pathlib import Path

from PIL import Image


def check(condition, detail):
    if not condition:
        raise SystemExit(f"FAIL {detail}")


def frame(name):
    with Image.open(folder / f"{name}.png") as shot:
        check(shot.size == (1100, 790), name)
        return shot.convert("RGB")


if len(sys.argv) < 2:
    raise SystemExit("Supply one or more authenticated evidence directories")

for arg in sys.argv[1:]:
    folder = Path(arg)
    if (folder / "mochi-starts.json").exists():
        clients = ["hide", "mochi"]
        starts = json.loads((folder / "mochi-starts.json").read_text(encoding="utf8"))
        check(starts["starts"] == 1, "unexpected token request count")
        def mascot(name, x, y):
            shot = frame(name)
            colors = shot.crop((x-35, y-35, x+35, y+35)).getcolors(4900)
            return sum(count for count, (r, g, b) in colors
                       if r > 225 and 65 < g < 185 and b < 90) > 120
        check(mascot("hide-home", 1028, 682) and not mascot("hidden", 1028, 682), "launcher visibility")
        check(mascot("expanded", 912, 215), "expanded avatar")
        check(mascot("compact", 944, 516), "compact avatar")
        check(not mascot("unavailable", 415, 40), "call survived rejected token")
    else:
        raise SystemExit("Missing mochi-starts.json")
    for client in clients:
        run = json.loads((folder / f"{client}.json").read_text(encoding="utf8"))
        check(run["exit"] == 0 and not Path(run["data"]).exists(), client)
        frame(client + "-home")
        frame(client + "-end")
        for token in run["actions"].split():
            if token.startswith("shot:"):
                frame(token[5:])
    print("PASS", folder)
