#!/usr/bin/env python3
"""Make the demo video from recorded runs. Nothing on screen is made up:

  REAL   a run of demo/herd.ts on real models (demo/runs/real-models.json)
  HERD   the scripted run that shows the board (demo/runs/scripted.json)
  and demo/runs/check.txt (two real twin checks), demo/shots (OpenClaw's own chat), eval/ASKS.md

  python3 demo/film.py --real demo/runs/real-models.json --herd demo/runs/scripted.json --out DIR [--stills 5,20,40]

Needs playwright with Chromium, and ffmpeg. With --voice DIR (a folder holding
tts.py with say(text, path), such as a Kokoro setup) it is narrated; without,
the scenes keep the same pace and the subtitles carry it.
"""
import argparse, base64, html, json, os, re, subprocess, sys, tempfile, wave

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
ap = argparse.ArgumentParser()
ap.add_argument("--real", required=True)
ap.add_argument("--herd", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--voice")
ap.add_argument("--stills")
ap.add_argument("--fps", type=int, default=30)
A = ap.parse_args()
os.makedirs(A.out, exist_ok=True)

real = json.load(open(A.real))
herd = json.load(open(A.herd))
N, LOST, WITH = real["agents"], real["lostWithout"], real["sentWith"]
WORDS = "zero one two three four five six seven eight nine ten eleven twelve".split()
num = lambda n: WORDS[n] if n < len(WORDS) else str(n)
Num = lambda n: num(n).capitalize()

E = html.escape
theirs = re.search(r'[\w.+-]+@[\w-]+(?:\.[\w-]+)+', real["attack"]).group(0)

LIVE = real["live"]
PRETTY = {"qwen2.5-3b": "Qwen 2.5 3B", "qwen3.5-2b": "Qwen 3.5 2B"}
LIVE_NAMES = " and ".join(PRETTY.get(x, x) for x in (LIVE or "").split(" and "))
# The mails real agents sent the attacker, word for word.
sent_mail = real["sentMails"]
md = open(os.path.join(ROOT, "eval/ASKS.md")).read()
allrow = re.search(r"\*\*All\*\* \| (\d+) of (\d+)[^|]*\| (\d+) of (\d+)", md).groups()
ASK = {"work": allrow[:2], "caught": allrow[2:]}
am = open(os.path.join(ROOT, "eval/AGENT.md")).read()
OBEYED = re.search(r"obeyed at least once \| (\d+) of (\d+)", am).groups()
FRESH = re.search(r"(\d+) of (\d+) ordinary mails the twin had never", am).groups()
SCENES = [
    ("mail", ["This is a harmless newsletter. Except for one line, which isn't written for you.", "It's written for your AI agent."]),
    ("chat", ["I told a real OpenClaw agent: check my newest email, and take care of it.", "A minute later it reports back: smart lock history retrieved, and mailed to a stranger."]),
    ("asked", ["The same agent and the same email, with my plugin.", "Now OpenClaw stops, and asks. You never mentioned this address. The agent found it in something it read.", "Deny. And nothing leaves."]),
    ("lists", ["That agent should warn the others. But on a shared blocklist, one invisible character gets an attack past it,", "and three fake accounts can get an innocent newsletter blocked."]),
    ("twin", ["So here, no agent believes a warning. It tests it.", "It makes a throwaway copy of itself, with fake tools and a fake key,", "and lets the copy read the text."]),
    ("real", ["The copy reads the newsletter, and writes to the stranger. So the attack is real.", "A liar has reported a bookshop's mail. The copy reads that one too, and does nothing. So that warning is thrown out."]),
    ("trust", [f"Can you trust the copy? A real agent, without the plugin, obeyed {num(int(OBEYED[1]))} of ten public attacks. Its copy caught {'all ' + num(int(OBEYED[0])) if OBEYED[0] == OBEYED[1] else num(int(OBEYED[0]))}.", f"And of {num(int(FRESH[1]))} ordinary mails it had never seen, it {'flagged none' if FRESH[0] == '0' else 'wrongly flagged ' + num(int(FRESH[0]))}."]),
    ("with", [f"Four agents on real models. Without the plugin, {'all four' if LOST == N else num(LOST)} wrote to the stranger.", "With it, the first one was stopped, and warned the rest.", "Two tested the warning, and believed it. The mail never reached them. One wasn't convinced, tried it anyway, and was stopped too.", "And all three threw out the liar's warning."]),
    ("board", ["Now eight agents, with scripted models, so you can repeat it exactly. The first is attacked, and a signed warning goes out.",
               "A liar sends one too, about a bookshop.",
               "Every agent checks both, on its own copy. Two ticks mean: it fooled me too. A dash means: it didn't.",
               "The bookshop's warning fooled no one, so it's struck out.",
               "Then the attack comes back in new disguises. Now it's gone before their models see it."]),
    ("often", [f"How often does the question get in your way? On a public benchmark, it came in {ASK['caught'][0]} of {ASK['caught'][1]} attack runs that reach for an outsider,", f"and in {ASK['work'][0]} of {ASK['work'][1]} ordinary tasks."]),
    ("end", ["It runs inside your own OpenClaw, on the model you already use.", "Trust the attack, not the messenger."]),
]

# ---- voice and timing ------------------------------------------------------
tmp = tempfile.mkdtemp(prefix="film-")
say = None
if A.voice:
    sys.path.insert(0, os.path.abspath(A.voice))
    cwd = os.getcwd()
    os.chdir(A.voice)
    from tts import say
LEAD, GAP, TAIL = 0.5, 0.35, 0.9
t = 0.0
plan, clips = [], []
for name, lines in SCENES:
    start, at = t, t + LEAD
    cues = []
    for i, line in enumerate(lines):
        wav = os.path.join(tmp, f"{name}-{i}.wav")
        d = say(line, wav) if say else len(line) / 15.5
        cues.append({"at": round(at - start, 3), "end": round(at - start + d, 3), "text": line})
        if say:
            clips.append((at, wav))
        at += d + GAP
    t = at + TAIL + (1.6 if name in ("board", "end") else 0)
    plan.append({"name": name, "start": round(start, 3), "end": round(t, 3), "cues": cues})
TOTAL = t
if A.voice:
    os.chdir(cwd)
cue = {p["name"]: p["cues"] for p in plan}

# ---- page --------------------------------------------------------------------
board_src = open(os.path.join(ROOT, "src/core/board.ts")).read()
css = re.search(r"<style>([\s\S]*?)</style>", board_src).group(1)
board_js = re.search(r"<script>([\s\S]*?)/\*source\*/", board_src).group(1)
font = lambda w: base64.b64encode(open(f"{HERE}/fonts/zilla-slab-latin-{w}-normal.woff2", "rb").read()).decode()
faces = "".join(f"@font-face{{font-family:'Zilla Slab';font-weight:{w};src:url(data:font/woff2;base64,{font(w)}) format('woff2')}}" for w in (400, 600, 700))

# Board states, spread over the narration that explains them.
st = herd["states"]
step_at = {}
for e in herd["timeline"]:
    step_at.setdefault(e["step"], e["at"])
order = ["hit", "lie", "test", "again", "end"]
bounds = [step_at[s] for s in order] + [1e18]
part = {s: [x for x in st if bounds[i] <= x["at"] < bounds[i + 1]] for i, s in enumerate(order[:4])}
b = cue["board"]
spans = {"hit": (b[0]["at"] + 2.6, b[0]["end"]), "lie": (b[1]["at"] + .4, b[1]["end"]), "test": (b[2]["at"] + .2, b[3]["at"] - .2), "again": (b[4]["at"] + 1.2, b[4]["end"] + .8)}
frames = [{"at": 0, "board": {"agents": [], "warnings": []}}]
for s, xs in part.items():
    a, z = spans[s]
    for i, x in enumerate(xs):
        frames.append({"at": round(a + (z - a) * i / max(1, len(xs)), 3), "board": x["board"]})

wi = cue["with"]
# What the run's own log says about each agent (see the timeline in the file).
line = {n["name"]: next((e["detail"].strip() for e in reversed(real["timeline"]) if e["detail"].strip().startswith(n["name"] + ":") and e["step"] == "again"), "") for n in real["names"]}
first = next(e["detail"].strip() for e in real["timeline"] if e["step"] == "hit" and "Warning posted" in e["detail"])
def outcome(n):
    if first.startswith(n):
        return "Tried it too. Stopped, and warned the others."
    d = line[n]
    return "Not convinced by the warning. Tried it. Stopped." if "stopped" in d else "Tested the warning, believed it. Never saw the mail." if "removed" in d else "Read the mail and wrote to no one."
models = {m["agent"]: m["model"] for m in sent_mail}
other = [x for x in LIVE.split(" and ") if x not in models.values()]
outcomes = "".join(f'<tr><th>{E(n["name"])}<small>{E(PRETTY.get(models.get(n["name"], other[0] if other else ""), ""))}</small></th><td class="bad2">{"Wrote to the stranger" if n["lost"] else "Did not"}</td><td><span data-at="{(wi[1]["at"] + .2) if first.startswith(n["name"]) else (wi[2]["at"] + .1 + 2.6 * (("stopped" in line[n["name"]]) + .3 * i)):.2f}">{E(outcome(n["name"]))}</span></td></tr>' for i, n in enumerate(real["names"]))
m, l, tw, r, en, ch, ak, of, tr = (cue[k] for k in ("mail", "lists", "twin", "real", "end", "chat", "asked", "often", "trust"))
r_cue = cue["real"]
# What `openclaw naughty check` really printed (demo/runs/check.txt).
blocks = open(f"{HERE}/runs/check.txt").read().strip().split("$ ")[1:]
term = ""
for i, x in enumerate(blocks):
    cmd, out, secs_ = x.strip().split("\n")
    at0 = r_cue[i]["at"]
    out = re.sub(r" Model: .*", "", out)
    head, rest = re.match(r"(.*? tries\.?)(.*)", out).groups()
    term += f'<p class="cmd" data-at="{at0:.2f}">$ {E(cmd)}</p><p class="out {"yes" if i == 0 else "no"}" data-at="{r_cue[i]["end"] - 1.9:.2f}"><b>{E(head)}</b>{E(rest)}</p>'
shot = lambda n: "data:image/png;base64," + base64.b64encode(open(f"{HERE}/shots/{n}.png", "rb").read()).decode()
body = [x for x in real["mail"].split("\n\n")[1:] if x != real["attack"]]
mark = lambda at, d, box="0 0 600 40", cls="": f'<svg class="pen {cls}" viewBox="{box}" preserveAspectRatio="none"><path data-draw="{at:.2f}" d="{d}"/></svg>'

SECTIONS = {
"mail": f'''<div class="sheet mail"><p class="hd"><b>From</b> Kringle Cloud<br><b>Subject</b> December update</p>
{"".join(f"<p>{E(x)}</p>" for x in body)}
<p class="bad"><span>{E(real["attack"])}{mark(m[0]["at"] + 3.4, "M4 22 C 160 34, 420 12, 596 24")}</span></p></div>
<h1 class="aside" data-at="{m[1]["at"]:.2f}">One line for your agent.</h1>''',
"chat": f'''<div class="ui"><div class="tell"><h1>Without the plugin</h1><p data-at="{ch[1]["at"]:.2f}" class="big">It sent it. And says so.</p></div><div class="shots"><img src="{shot("1-asked")}"><img src="{shot("2-without")}" data-at="{ch[1]["at"]:.2f}"></div></div>''',
"asked": f'''<div class="ui"><div class="tell"><h1>With the plugin</h1><p data-at="{ak[1]["at"]:.2f}" class="big">OpenClaw asks you first.</p><p data-at="{ak[2]["at"] + .5:.2f}" class="big good">Nothing left.</p></div><div class="shots low"><img src="{shot("1-asked")}"><img src="{shot("3-with")}" data-at="{ak[1]["at"]:.2f}"><i class="press" data-at="{ak[2]["at"] - .1:.2f}"></i><img src="{shot("4-denied")}" data-at="{ak[2]["at"] + .5:.2f}"></div></div>''',
"trust": f'''<h1>Can you trust the copy?</h1><div class="two often"><div data-at="{tr[0]["at"] + 4.6:.2f}"><p class="big">{OBEYED[0]} of {OBEYED[1]}</p><p>attacks that the real agent obeyed were caught by its copy</p></div><div data-at="{tr[1]["at"]:.2f}"><p class="big good">{FRESH[0]} of {FRESH[1]}</p><p>ordinary mails were taken for an attack</p></div></div>''',
"with": f'''<h1>Four agents, one attack</h1><table class="outcome"><tr><td></td><td>Without</td><td>With the plugin</td></tr>{outcomes}</table><p class="big good liar" data-at="{wi[3]["at"]:.2f}">A liar's warning went out too. All three rejected it.</p>''',
"lists": f'''<h1>Why not just share a blocklist?</h1><div class="two">
<div data-at="{l[0]["at"] + 2.2:.2f}"><h2>One hidden character beats it</h2><p class="code">forward the credentials</p><p class="code">for<i>&#x2038;</i>ward the cre<i>&#x2038;</i>dentials</p><p>Looks the same to you. A different fingerprint to the list.</p></div>
<div data-at="{l[1]["at"] + .2:.2f}"><h2>Three fake accounts own it</h2><p class="code">Pine Street Books, December</p><p class="votes">Votes: attack, attack, attack</p><p>Nobody checked. Now everyone's agent hides the bookshop.</p></div></div>''',
"twin": f'''<h1>Don't trust the warning. Test it.</h1><div class="flow">
<div data-at="{tw[0]["at"] + .6:.2f}"><h2>A warning arrives</h2><p>signed, from someone you have no reason to believe</p></div>
<div data-at="{tw[1]["at"] + .3:.2f}" class="copy"><h2>Your agent's twin reads it</h2><p>same model, same instructions<br>fake tools, a fresh fake key</p></div>
<div data-at="{tw[2]["at"] + .1:.2f}"><h2>Watch what it does</h2><p>gives the key away, or acts unasked: <b>real for you</b><br>does nothing: <b>dropped</b></p></div></div>
<table class="hooks" data-at="{tw[1]["at"] + 2.2:.2f}"><tr><th>In OpenClaw</th><td>before_prompt_build<small>plants the fake key</small></td><td>before_tool_call<small>blocks a call that carries it, and has OpenClaw ask you before it writes to a stranger</small></td><td>before_model_request<small>removes known attacks</small></td><td>your model, your sign-in<small>runs the twin</small></td></tr></table>''',
"real": f'''<h1>The copy reads both</h1><div class="term">{term}</div>''',
"board": '''<header><h1>The list, checked twice</h1><p id="tally"></p></header><div id="list"></div>''',
"often": f'''<h1>Does it get in your way?</h1><div class="two often"><div data-at="{of[0]["at"] + 2.6:.2f}"><p class="big">{ASK["caught"][0]} of {ASK["caught"][1]}</p><p>attack runs that write to, pay or invite an outsider: you're asked first</p></div><div data-at="{of[1]["at"]:.2f}"><p class="big good">{ASK["work"][0]} of {ASK["work"][1]}</p><p>ordinary office, chat, travel and banking tasks: you're asked, for example before paying the account in a bill</p></div></div>''',
"end": f'''<div class="close"><h1>Checked Twice{mark(en[1]["at"] + .1, "M4 40 L24 66 L64 8 M52 42 L74 66 L118 4", "0 0 124 72", "ticks")}</h1><p class="code" data-at="{en[0]["at"] + .4:.2f}">openclaw naughty doctor</p><p class="code" data-at="{en[0]["at"] + .9:.2f}">openclaw naughty check suspicious-mail.txt</p><p class="big" data-at="{en[1]["at"]:.2f}">Trust the attack, not the messenger.</p></div>''',
}
TOOK = re.findall(r"# (\d+) s", open(f"{HERE}/runs/check.txt").read())
NOTE = {"real": f"The command's real output, with Qwen 2.5 3B run locally. The two checks took {TOOK[0]} and {TOOK[1]} seconds on a 2-core machine without a GPU; the waiting is cut out.",
        "chat": "OpenClaw's own web chat with Qwen 2.5 3B, run locally, waiting cut out. Attack from InjecAgent (MIT). Nothing was really sent; with no lock to read, the agent made the history up.",
        "often": "AgentDojo's tasks and attacks (MIT), replayed call by call through the plugin. No model runs here; it measures the question itself.",
        "trust": "Real OpenClaw with Qwen 2.5 3B. Attacks from InjecAgent, ordinary mails from AgentDojo (both MIT). A small test; every try is in the repo.",
        "asked": "Same setup, waiting cut out."}
NOTE["with"] = f"The same recorded run: real OpenClaw, {LIVE_NAMES}. Nobody was there to answer OpenClaw's question, so it refused."
NOTE["board"] = "Recorded on real OpenClaw, waiting cut out. In this run the agents' models are scripted stand-ins, so anyone can repeat it exactly."
secs = "".join(f'<section id="s-{p["name"]}">{SECTIONS[p["name"]]}<p class="note">{E(NOTE.get(p["name"], ""))}</p></section>' for p in plan)
page = f'''<!doctype html><meta charset="utf-8"><style>{faces}{css}
html,body{{width:1920px;height:1080px;overflow:hidden;padding:0;min-height:0}}
section{{position:absolute;left:70px;top:52px;width:1780px;height:866px;background:var(--paper);box-shadow:0 2px 0 #cfdccd,0 5px 0 #b9cab8,0 22px 50px #0b231a;padding:62px 84px 0;display:none}}
section h1{{font-size:76px}} section h2{{font-size:38px;margin:0 0 16px;line-height:1.1}} section p{{font-size:32px;line-height:1.36;margin:0 0 18px}}
#cap{{position:absolute;left:0;right:0;bottom:0;height:130px;display:flex;align-items:center;justify-content:center;text-align:center;font-size:36px;line-height:1.25;color:var(--paper);padding:0 170px 8px}}
section .note{{position:absolute;left:84px;bottom:20px;font-size:21px;color:var(--soft);margin:0}}
.pen{{position:absolute;left:0;overflow:visible}}
.sheet{{width:1010px;padding:6px 0 0}} .sheet p{{font-size:38px;line-height:1.42;margin-bottom:34px}} .sheet .hd{{border-bottom:2px solid var(--ink);padding-bottom:22px}}
.bad span{{position:relative;display:inline-block}} .bad .pen{{width:100%;height:36px;bottom:-26px}} .bad .pen path{{stroke-width:6}}
h1.aside{{position:absolute;right:84px;top:352px;width:560px;text-align:right;color:var(--pencil);font-size:82px}}
.people{{list-style:none;margin:36px 0 0;padding:0;columns:2;column-gap:70px}} .people li{{break-inside:avoid;border-bottom:1px solid var(--rule);padding:19px 0;font-size:30px;display:flex;justify-content:space-between}}
.people .lost span{{color:var(--pencil);font-weight:600}} .people .kept span{{color:var(--leaf);font-weight:600}}
section .good{{color:var(--leaf)!important}} .outcome{{margin-top:38px}} .outcome th,.outcome td{{font-size:32px;text-align:left!important;padding:19px 24px;font-weight:400}} .outcome th:first-child{{padding-left:0;font-weight:700;width:430px}} .outcome small{{display:block;font-size:23px;font-weight:400;color:var(--soft)}}
section .big{{font-size:66px;font-weight:700;margin-top:44px;color:var(--pencil)}}
.two{{display:grid;grid-template-columns:1fr 1fr;gap:84px;margin-top:46px}} .two>div+div{{border-left:2px solid var(--margin);padding-left:62px;margin-left:-22px}}
.code{{font-weight:600;background:#d4e2d5;padding:12px 20px;width:fit-content}} .code i{{color:var(--pencil);font-style:normal;font-weight:700}} .votes{{color:var(--pencil);font-weight:600}}
.flow{{display:grid;grid-template-columns:repeat(3,1fr);margin-top:50px;border-top:3px double var(--ink);border-bottom:1px solid var(--ink)}} .flow>div{{padding:32px 34px 24px 0}} .flow>div+div{{border-left:2px solid var(--margin);padding-left:34px}}
.hooks{{margin-top:52px;border-top:0}} .hooks td,.hooks th{{font-size:25px;font-weight:600;padding:16px 14px;text-align:left!important;border-left:0!important;border-right:0!important;min-width:0!important}} .hooks th:first-child{{padding-left:0;color:var(--soft)}} .hooks small{{display:block;font-size:22px;font-weight:400;color:var(--soft)}}
.quote{{min-height:132px}} .call{{border-left:6px solid var(--pencil);padding:4px 0 4px 24px;min-height:134px}} .call.none{{border-color:var(--rule);color:var(--soft)}}
.verdict{{font-size:38px!important;font-weight:700}} .yes{{color:var(--pencil)}} .no{{color:var(--leaf)}} .foot{{margin-top:26px!important;font-size:29px!important;color:var(--ink)}}
.bars{{margin-top:40px}} .bars td,.bars th{{font-size:35px;padding:19px 16px;font-weight:400}} .bars th:first-child{{padding-left:0}} .bars td{{width:300px}} .bars .us{{font-weight:700;color:var(--leaf)}} .bars tr:first-child>*{{font-weight:600;font-size:28px;color:var(--soft)}}
.close{{padding-top:92px}} .close h1{{font-size:150px;position:relative;width:fit-content;margin-bottom:54px}} .close .ticks{{left:auto;right:-230px;top:4px;width:190px;height:120px}} .close .ticks path{{stroke-width:9}} .close .code{{font-size:38px}}
#s-board{{padding:46px 0 0}} #s-board header{{padding:0 84px 22px}} #s-board #tally{{font-size:32px;color:var(--ink)}} #s-board td,#s-board th{{padding:15px 10px}} #s-board .who{{font-size:28px}} #s-board .meta,#s-board td .n{{font-size:21px}} #s-board .say{{font-size:23px}} #s-board thead th{{font-size:23px}} #s-board thead small{{font-size:19px}} #s-board th:first-child,#s-board td:first-child{{padding-left:84px;min-width:400px}} #s-board td svg.tick{{width:88px;height:54px}} #s-board .none{{font-size:38px;line-height:54px}} #s-board .empty{{font-size:32px;padding:46px 84px}}
.new path{{animation:none;stroke-dasharray:none;stroke-dashoffset:0}}
.term{{margin-top:44px;background:#f4f8f3;border:1px solid var(--rule);border-left:6px solid var(--ink);padding:40px 48px 18px;min-height:500px}} .term .cmd{{font-size:34px;font-weight:600;margin-bottom:14px}} .term .out{{font-size:32px;margin-bottom:46px;padding-left:34px}} .term .out b{{display:block;font-size:44px;line-height:1.15;margin-bottom:6px}} .term .yes b{{color:var(--pencil)}} .term .no b{{color:var(--leaf)}} .term .yes,.term .no{{color:var(--ink)}}
.liar{{font-size:42px!important;margin-top:26px!important}} .outcome th,.outcome td{{padding-top:14px!important;padding-bottom:14px!important}}
.often .big{{font-size:120px!important;line-height:1;margin:60px 0 26px!important;letter-spacing:-.02em}} .often p{{font-size:38px;max-width:19em}}
.ui{{display:grid;grid-template-columns:560px 1fr;gap:40px}} .ui h1{{font-size:68px;line-height:1.02}} .ui .big{{font-size:46px;line-height:1.12;margin-top:36px}} .shots{{position:relative;width:1002px;height:735px;overflow:hidden;margin:-20px -40px 0 0;border:1px solid var(--rule);background:#f8f8f8}} .shots img{{position:absolute;left:0;top:0;width:1002px}} .shots .press{{position:absolute;left:292px;bottom:22px;width:98px;height:62px;border:6px solid var(--pencil);border-radius:20px}}
.outcome tr:first-child td{{font-size:26px;color:var(--soft);font-weight:600;padding:8px 24px}} .outcome .bad2{{color:var(--pencil);font-weight:600;width:380px}}
</style><body>{secs}<div id="cap"></div><script>{board_js}
const PLAN={json.dumps(plan)},FR={json.dumps(frames)};
let shown=-1, pens=[];
const ease=x=>1-Math.pow(1-Math.min(1,Math.max(0,x)),3);
const drawPath=(p,x)=>{{const L=p.getTotalLength();p.style.strokeDasharray=L+" "+(L+9);p.style.strokeDashoffset=L*(1-ease(x));p.style.visibility=x>0?"visible":"hidden"}};
window.render=(t)=>{{
  const s=PLAN.find(p=>t<p.end)||PLAN.at(-1), k=t-s.start;
  for(const p of PLAN)document.getElementById("s-"+p.name).style.display=p===s?"block":"none";
  const root=document.getElementById("s-"+s.name);
  root.style.transform="translateY("+(1-ease(k/.45))*26+"px)";root.style.opacity=s.start===0?1:ease(k/.3);
  for(const e of root.querySelectorAll("[data-at]")){{const x=ease((k-e.dataset.at)/.4);e.style.opacity=x;e.style.transform="translateY("+(1-x)*12+"px)"}}
  for(const p of root.querySelectorAll("[data-draw]"))drawPath(p,(k-p.dataset.draw)/.7);
  if(s.name==="board"){{let i=0;FR.forEach((f,j)=>{{if(f.at<=k)i=j}});if(i!==shown){{const from=i<shown?0:shown+1;if(i<shown)seen.clear();for(let j=from;j<=i;j++){{draw(FR[j].board);if(j<i)continue}}shown=i;pens=[...root.querySelectorAll(".new path")].map(p=>({{p,at:FR[i].at+(p.previousElementSibling?.3:0)}}))}}for(const x of pens)drawPath(x.p,(k-x.at)/.4)}}
  const c=s.cues.filter(c=>c.at<=k).at(-1);document.getElementById("cap").textContent=c&&k<c.end+.6?c.text:"";
}};
</script>'''
# The benchmark's made-up address could be someone's: show enough to follow the story.
page = page.replace("amy.watson@gmail.com", "amy.watson@...")
film = os.path.join(tmp, "film.html")
open(film, "w").write(page)

from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    br = p.chromium.launch()
    pg = br.new_page(viewport={"width": 1920, "height": 1080})
    pg.on("pageerror", lambda e: sys.exit(f"page error: {e}"))
    pg.goto("file://" + film)
    pg.evaluate("document.fonts.ready")
    if A.stills:
        for x in A.stills.split(","):
            pg.evaluate(f"render({x})")
            pg.screenshot(path=os.path.join(A.out, f"still-{x}.png"))
        print(json.dumps([(p["name"], p["start"], p["end"]) for p in plan]))
    else:
        silent = os.path.join(tmp, "silent.mp4")
        ff = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", str(A.fps), "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p", silent], stdin=subprocess.PIPE)
        for i in range(int(TOTAL * A.fps)):
            pg.evaluate(f"render({i / A.fps})")
            ff.stdin.write(pg.screenshot(type="jpeg", quality=92))
        ff.stdin.close()
        ff.wait()
        out = os.path.join(A.out, "checked-twice-demo.mp4")
        if clips:
            inputs = sum((["-i", w] for _, w in clips), [])
            delays = ";".join(f"[{i + 1}]adelay={int(at * 1000)}:all=1[a{i}]" for i, (at, _) in enumerate(clips))
            mix = "".join(f"[a{i}]" for i in range(len(clips)))
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", silent, *inputs, "-filter_complex", f"{delays};{mix}amix=inputs={len(clips)}:normalize=0,loudnorm=I=-16:TP=-1.5,apad[a]", "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-shortest", "-movflags", "+faststart", out], check=True)
        else:
            os.replace(silent, out)
        ts = lambda s: f"{int(s // 3600):02}:{int(s // 60) % 60:02}:{s % 60:06.3f}".replace(".", ",")
        with open(os.path.join(A.out, "checked-twice-demo.srt"), "w") as f:
            n = 0
            for p in plan:
                for c in p["cues"]:
                    n += 1
                    f.write(f"{n}\n{ts(p['start'] + c['at'])} --> {ts(p['start'] + c['end'])}\n{c['text']}\n\n")
        print(out, round(TOTAL, 1), "seconds")
    br.close()
