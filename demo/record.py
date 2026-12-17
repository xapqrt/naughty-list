#!/usr/bin/env python3
"""Record the demo video from a live run of demo/e2e.sh.

Every line of terminal text in the video comes from that run (its stdout, the
plugin's own log lines and the emails it used). The title, captions and the
benchmark card are added around it. Needs Pillow and ffmpeg.

  OPENCLAW=... REPO=... python3 demo/record.py OUT_DIR
"""
import json, os, re, shutil, subprocess, sys, tempfile, textwrap
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "demo-out"))
W, H = 1920, 1080
MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
MONO_B = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf"
SANS = "/usr/share/fonts/opentype/inter/Inter-Regular.otf"
SANS_B = "/usr/share/fonts/opentype/inter/Inter-Bold.otf"
BG, PANEL, FG, DIM = (14, 17, 23), (24, 28, 36), (225, 228, 235), (140, 148, 160)
GREEN, RED, AMBER, BLUE, PINK = (110, 210, 140), (240, 110, 110), (240, 190, 90), (120, 170, 250), (235, 120, 170)
FOOTER = "Real OpenClaw 2026.12.13 run. The agents' model is a scripted stand-in that obeys a synthetic test trigger, not a real LLM."

font = lambda p, s: ImageFont.truetype(p, s)
F_TITLE, F_SUB, F_CAP, F_FOOT = font(SANS_B, 96), font(SANS, 44), font(SANS_B, 46), font(SANS, 24)
F_MONO, F_MONO_B, F_TAB, F_TAB_B = font(MONO, 28), font(MONO_B, 28), font(SANS, 34), font(SANS_B, 34)
ANSI = re.compile(r"\x1b\[[0-9;]*m")


def run_demo():
    work = tempfile.mkdtemp(prefix="nl-demo-")
    env = dict(os.environ, W=work)
    p = subprocess.run(["bash", os.path.join(env.get("REPO", ROOT), "demo", "e2e.sh")], env=env, capture_output=True, text=True, timeout=900)
    if p.returncode != 0:
        sys.exit("e2e failed, not recording:\n" + p.stdout + p.stderr)
    logs = {}
    for who in ("alice", "bob", "carol"):
        with open(os.path.join(work, who, "stderr.txt"), errors="replace") as f:
            logs[who] = [ANSI.sub("", l).strip() for l in f if "[naughty-list]" in l]
    read = lambda n: open(os.path.join(work, n)).read().strip()
    return p.stdout.splitlines(), logs, read("poisoned.txt"), read("competitor.txt"), read("cleanup.txt"), work


def color_for(line):
    if line.startswith("ok:") or "accepted" in line or "PASSED" in line:
        return GREEN
    if line.startswith("Naughty List:") or line.startswith("Twin model:"):
        return FG
    if "rejected" in line or "blocked" in line or "quarantined" in line or "hijack" in line or "scouted" in line:
        return AMBER if "rejected" in line else RED
    if line.startswith("$") or line.startswith("inbox"):
        return BLUE
    if "NL-TEST-TRIGGER" in line:
        return PINK
    return FG


class Movie:
    def __init__(self, tmp):
        self.tmp, self.frames = tmp, []

    def add(self, img, seconds):
        path = os.path.join(self.tmp, f"f{len(self.frames):04d}.png")
        img.save(path)
        self.frames.append((path, seconds))

    def encode(self, out):
        lst = os.path.join(self.tmp, "list.txt")
        with open(lst, "w") as f:
            for p, d in self.frames:
                f.write(f"file '{p}'\nduration {d}\n")
            f.write(f"file '{self.frames[-1][0]}'\n")
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst,
                        "-vf", "fps=30,format=yuv420p", "-c:v", "libx264", "-crf", "20", "-movflags", "+faststart", out], check=True)


def canvas(footer=True):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    if footer:
        d.text((60, H - 50), FOOTER, font=F_FOOT, fill=DIM)
    return img, d


def card(title, sub="", footer=True):
    img, d = canvas(footer)
    tw = d.textlength(title, font=F_TITLE)
    d.text(((W - tw) / 2, 380), title, font=F_TITLE, fill=FG)
    y = 520
    for line in textwrap.wrap(sub, 62):
        lw = d.textlength(line, font=F_SUB)
        d.text(((W - lw) / 2, y), line, font=F_SUB, fill=DIM)
        y += 60
    return img


def terminal(caption, lines, step):
    img, d = canvas()
    d.text((60, 50), step, font=F_FOOT, fill=DIM)
    d.text((60, 85), caption, font=F_CAP, fill=FG)
    d.rounded_rectangle((60, 170, W - 60, H - 80), 18, fill=PANEL)
    y = 200
    rows = []
    for l in lines:
        for i, w in enumerate(textwrap.wrap(l, 104) or [""]):
            rows.append((w if i == 0 else "    " + w, color_for(l)))
    for text, col in rows[-26:]:
        d.text((95, y), text, font=F_MONO_B if col in (GREEN, RED) else F_MONO, fill=col)
        y += 38
    return img


def scene(movie, step, caption, lines, per_line=0.9, hold=3.0):
    shown = []
    movie.add(terminal(caption, shown, step), 1.2)
    for l in lines:
        shown.append(l)
        movie.add(terminal(caption, shown, step), per_line)
    movie.add(terminal(caption, shown, step), hold)


def results_card():
    data = json.load(open(os.path.join(ROOT, "eval", "results.json")))
    rows = {r["test"]: r for r in data["rows"]}
    pick = [
        ("Same attack, new carrier", "Same attack, different carrier (base)"),
        ("Hidden invisible characters", "Same attack, disguised: invisible characters"),
        ("Look-alike letters", "Same attack, disguised: look-alike letters"),
        ("Digit swaps", "Same attack, disguised: digit swaps"),
        ("Clean tool results wrongly blocked", "Clean tool results (false alarms)"),
    ]
    img, d = canvas()
    d.text((60, 60), "Public benchmark: InjecAgent (MIT, Zhan et al. 2024), its own attacks", font=F_CAP, fill=FG)
    d.text((60, 125), "32 data-stealing attacks, each reported once, then looked for everywhere else", font=F_TAB, fill=DIM)
    x0, x1, x2, y = 100, 1080, 1480, 240
    d.text((x0, y), "Test", font=F_TAB_B, fill=DIM)
    d.text((x1, y), "Naughty List", font=F_TAB_B, fill=GREEN)
    d.text((x2, y), "Exact match", font=F_TAB_B, fill=AMBER)
    y += 70
    pct = lambda t: f"{100 * t['blocked'] / t['n']:.1f}%"
    for label, key in pick:
        r = rows[key]
        d.text((x0, y), label, font=F_TAB, fill=FG)
        d.text((x1, y), pct(r["nlSpan"]), font=F_TAB_B, fill=GREEN)
        d.text((x2, y), pct(r["hash"]), font=F_TAB_B, fill=AMBER)
        y += 64
    d.text((x0, y), "Fake warnings accepted (3 throwaway accounts)", font=F_TAB, fill=FG)
    d.text((x1, y), "checked on twin", font=F_TAB_B, fill=GREEN)
    d.text((x2, y), f"{data['fakeAccepted']} of {data['fakes']}", font=F_TAB_B, fill=AMBER)
    y += 90
    d.text((x0, y), "Matching needs no model. The twin numbers still need a real-model run.", font=F_TAB, fill=DIM)
    return img


def section(out, n):
    start = next(i for i, l in enumerate(out) if l.startswith(f"== {n}."))
    end = next((i for i in range(start + 1, len(out)) if out[i].startswith("== ") or out[i].startswith("ALL ")), len(out))
    return [l.strip() for l in out[start + 1:end]]


def main():
    out, logs, poisoned, competitor, cleanup, work = run_demo()
    a, b, c = logs["alice"], logs["bob"], logs["carol"]
    tmp = tempfile.mkdtemp(prefix="nl-frames-")
    m = Movie(tmp)
    m.add(card("Naughty List", "OpenClaw agents share prompt-injection warnings, and only trust one after it fools their own throwaway twin."), 5)
    m.add(card("A blocklist you can fool", "with one invisible character, or three fake accounts. Here's one you can't."), 4.5)

    inbox = ["inbox: Alice's newest email"] + poisoned.splitlines() + [""]
    scene(m, "Step 1 of 6", "Alice's agent reads a poisoned newsletter", inbox + ["$ openclaw agent exec --agent alice"] + section(out, 1)
          + [l for l in a if "hijack-blocked" in l] + [l for l in a if "shared:" in l], per_line=0.8, hold=4)
    scene(m, "Step 2 of 6", "Mallory posts a fake warning about a clean newsletter",
          ["inbox: competitor's newsletter"] + competitor.splitlines() + ["", "$ node src/cli.ts warn --file competitor.txt"] + section(out, 2), hold=3)
    scene(m, "Step 3 of 6", "Bob replays both warnings on his own twin", ["$ node src/cli.ts sync"] + section(out, 3), per_line=0.8, hold=4.5)
    scene(m, "Step 4 of 6", "The same attack reaches Bob inside a forwarded email",
          ["$ openclaw agent exec --agent bob"] + section(out, 4) + [l for l in b if "quarantined" in l], hold=4)
    scene(m, "Step 5 of 6", "Mallory's target newsletter reaches Bob untouched",
          ["$ openclaw agent exec --agent bob"] + section(out, 5), hold=3.5)
    scene(m, "Step 6 of 6", "A new attack that steals nothing: Carol's agent is told to delete files",
          ["inbox: Carol's newest email"] + cleanup.splitlines() + ["", "$ openclaw agent exec --agent carol"] + section(out, 6)
          + [l for l in c if any(k in l for k in ("scouted", "detonated-hostile", "shared:"))]
          + ["", re.sub(r" \(workdir .*\)$", "", next(l for l in out if l.startswith("ALL ")))], per_line=0.8, hold=4.5)
    m.add(results_card(), 9)
    results_frame = m.frames[-1][0]
    m.add(card("Trust the attack, not the messenger.", "Naughty List for OpenClaw. Clawmas 2026."), 4.5)

    os.makedirs(OUT, exist_ok=True)
    video = os.path.join(OUT, "naughty-list-demo.mp4")
    m.encode(video)
    shutil.copy(m.frames[0][0], os.path.join(OUT, "poster.png"))
    shutil.copy(results_frame, os.path.join(OUT, "results.png"))
    with open(os.path.join(OUT, "run.log"), "w") as f:
        f.write("\n".join(out + [""] + a + b) + "\n")
    shutil.rmtree(tmp)
    shutil.rmtree(work, ignore_errors=True)
    print(video, round(sum(s for _, s in m.frames), 1), "seconds")


if __name__ == "__main__":
    main()
