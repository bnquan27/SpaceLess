import json
import sys
from pathlib import Path

from PIL import Image


def check(condition, detail):
    if not condition:
        raise SystemExit(f"FAIL {detail}")


def frame(name):
    with Image.open(folder / f"{name}.png") as shot:
        scale = float((folder / f"{name}.scale").read_text())
        check(all(abs(actual - expected * scale) <= 1 for actual, expected in zip(shot.size, (1100, 790))), name)
        return shot.convert("RGB").resize((1100, 790), Image.Resampling.NEAREST)


def color(name):
    return frame(name).getpixel((615, 390))


def shared_window(name):
    shot = frame(name)
    samples = [shot.getpixel((x, y)) for y in range(180, 720, 10) for x in range(450, 950, 25)]
    greens = sorted(g for r, g, b in samples if 140 < r < 205 and 90 < b < 150)
    if len(greens) < 200:
        return None
    return greens[len(greens) // 2]


def stroke(name):
    canvas = frame(name)
    return max(sum(max(canvas.getpixel((x, y))) < 80 for x in range(425, 735)) for y in range(560, 670))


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
        check(mascot("hide-home", 45, 574) and not mascot("hidden", 45, 574), "launcher visibility")
        check(max(frame("display").getpixel((370, 170))) < 80, "launcher setting initially off")
        check(min(frame("unchecked").getpixel((370, 170))) > 220, "launcher setting still on")
        check(mascot("expanded", 912, 122), "expanded avatar")
        check(not mascot("unavailable", 300, 38), "call survived rejected token")
        check(mascot("unavailable", 45, 574), "launcher missing after token rejection")
        home = frame("mochi-home")
        for state in ["compact", "expanded", "settings"]:
            check(mascot(state, 300, 38), f"{state} missing call bar")
            shot = frame(state)
            for region in [(0, 80, 92, 300), (100, 10, 260, 220)]:
                check(shot.crop(region) == home.crop(region), f"{state} moved the workspace")
    elif (folder / "host.json").exists():
        clients = ["host", "guest"]
        samples = {name: shared_window(name) for name in ["live", "watch", "motion"]}
        for name, green in samples.items():
            check(green is not None, f"{name} missing shared window")
        check(abs(samples["watch"] - samples["motion"]) > 15, "static guest frames")
        for name in ["stopped", "guestStopped"]:
            check(shared_window(name) is None, f"{name} share still visible")
        check(stroke("board") < 100, "board already marked")
        for name in ["drawn", "received"]:
            check(stroke(name) >= 300, f"{name} missing stroke")
    elif (folder / "listing.png").exists():
        clients = ["owner"]
        for name, first, fourth in [("listing", True, False), ("reopened", False, True)]:
            shot = frame(name)
            for x, y, selected in [(136, 274, first), (339, 274, True), (541, 274, True), (136, 322, fourth)]:
                check((max(shot.getpixel((x, y))) < 80) == selected, f"{name} topic {x},{y}")
        check(min(frame("back").getpixel((136, 274))) > 180, "channel settings did not reopen")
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
    elif (folder / "social.json").exists():
        clients = ["sender", "recipient", "block"]
        state = json.loads((folder / "social.json").read_text(encoding="utf8"))
        check(state["name"] == "Quan QA" and "Công nghệ" in state["topics"], "profile or interests")
        check(state["requests"] == len(state["blocks"]) == 1 and not state["friends"], "social state")
        for name in ["suggestions", "restored"]:
            shot = frame(name)
            check(max(shot.getpixel((931, 180))) < 80, f"{name} add friend")
            check(min(shot.getpixel((991, 180))) < 120, f"{name} hide")
        check(min(frame("removed").getpixel((931, 180))) > 220, "suggestion still shown")
    else:
        raise SystemExit(f"FAIL {folder} incomplete or unknown journey")
    for client in clients:
        run = json.loads((folder / f"{client}.json").read_text(encoding="utf8"))
        check(run["exit"] == 0 and not Path(run["data"]).exists(), client)
        frame(client + "-home")
        frame(client + "-end")
        for token in run["actions"].split():
            if token.startswith("shot:"):
                frame(token[5:])
    print("PASS", folder)
