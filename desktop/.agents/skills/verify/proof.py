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


def color(name):
    return frame(name).getpixel((615, 390))


def stroke(name):
    canvas = frame(name)
    return sum(max(canvas.getpixel((x, 390))) < 80 for x in range(425, 735))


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
    elif (folder / "host.json").exists():
        clients = ["host", "guest"]
        for name in ["live", "watch", "motion"]:
            r, g, b = color(name)
            check(140 < r < 205 and 90 < b < 150, f"{name} missing shared window")
        check(abs(color("watch")[1] - color("motion")[1]) > 15, "static guest frames")
        check(min(color("stopped")) > 230, "share still visible")
        check(stroke("board") < 10, "board already marked")
        for name in ["drawn", "received"]:
            check(stroke(name) >= 300, f"{name} missing stroke")
    elif (folder / "viewer.json").exists():
        clients = ["viewer"]
        state = json.loads((folder / "discovery.json").read_text(encoding="utf8"))
        event, = state["rows"]
        card, = [item for item in state["before"] if item["id"] == event["channel_id"]]
        if len(state["before"]) > 1:
            clients.append("returning")
            check(card["members"] == 4 and len(state["before"]) == 3, "popular channel")
        else:
            check(card["members"] == 3, "channel identity")
        check(event["topics"] == ["Công nghệ"], "interests")
        for key in ["shown", "preview", "joined", "via_feed", "member"]:
            check(event[key] is True, key)
        check(set(state["after"]) == {c["id"] for c in state["before"]} - {card["id"]}, "joined channel still suggested")
        person = state["people"][0]
        check(person["name"] == "Thanh Binh" and person["shared"] == 2, "shared channels")
    elif (folder / "media.json").exists():
        clients = ["media"]
        check(max(color("image")) < 65, "missing poster")
        check(max(abs(a-b) for a, b in zip(color("video"), color("later"))) > 60, "static clip")
        history = json.loads((folder / "history.json").read_text(encoding="utf8"))
        links = {item["content"] for item in history}
        check({"https://example.org/video", "https://example.org/broken"} <= links, "missing links")
    else:
        clients = ["sender", "recipient", "block"]
        state = json.loads((folder / "social.json").read_text(encoding="utf8"))
        check(state["name"] == "Quan QA" and "Công nghệ" in state["topics"], "profile or interests")
        check(state["requests"] == len(state["blocks"]) == 1 and not state["friends"], "social state")
    for client in clients:
        run = json.loads((folder / f"{client}.json").read_text(encoding="utf8"))
        check(run["exit"] == 0 and not Path(run["data"]).exists(), client)
        frame(client + "-home")
        frame(client + "-end")
        for token in run["actions"].split():
            if token.startswith("shot:"):
                frame(token[5:])
    print("PASS", folder)
