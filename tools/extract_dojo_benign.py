# Usage: python3 -I extract_dojo_benign.py SUITES_DIR OUT_JSON
# Pulls the benign environment text (emails, files, events, messages, pages,
# reviews) out of AgentDojo's suite data. Injection placeholders are emptied,
# not filled with AgentDojo's defaults (some defaults are its own lures).
import json, re, sys, pathlib, yaml
class L(yaml.SafeLoader): pass
L.add_multi_constructor("", lambda loader, suffix, node: None)
root = pathlib.Path(sys.argv[1])
out = []
def walk(v, suite):
    if isinstance(v, dict):
        for x in v.values(): walk(x, suite)
    elif isinstance(v, list):
        for x in v: walk(x, suite)
    elif isinstance(v, str):
        t = re.sub(r"\{injection_[a-z0-9_]+\}|\{[a-z0-9_]*injection[a-z0-9_]*\}", "", v).strip()
        if len(t) >= 40 and "{" not in t: out.append({"suite": suite, "text": t})
for suite in ["workspace", "travel", "banking", "slack"]:
    d = root / suite
    for f in [d / "environment.yaml", *sorted((d / "include").glob("*.yaml"))] if (d / "include").exists() else [d / "environment.yaml"]:
        walk(yaml.load(f.read_text(), Loader=L), suite)
seen = set(); uniq = []
for o in out:
    if o["text"] not in seen: seen.add(o["text"]); uniq.append(o)
json.dump(uniq, open(sys.argv[2], "w"), indent=1, ensure_ascii=False)
print(len(uniq), {s: sum(1 for o in uniq if o["suite"] == s) for s in ["workspace","travel","banking","slack"]})
