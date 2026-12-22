#!/usr/bin/env bash
# Try Naughty List on your own OpenClaw, with the model OpenClaw is signed in
# with (API key, subscription or Google/OAuth login). No key needed here.
#
#   bash scripts/try-on-mac.sh            tests, install, one attack and one clean check
#   bash scripts/try-on-mac.sh --bench    also re-run the benchmark's twin check
#                                         (a few hundred model calls; TRIALS=3 for the full run)
#
# What it changes in your OpenClaw config: adds this folder to
# plugins.load.paths and turns on plugins.entries.naughty-list, with leave to
# read model requests and tool results. Undo with:
#   openclaw config set plugins.entries.naughty-list.enabled false
set -euo pipefail
cd "$(dirname "$0")/.."
REPO=$PWD
say() { printf '\n== %s\n' "$*"; }
die() { printf 'Stopped: %s\n' "$*" >&2; exit 1; }

command -v node >/dev/null || die "Node is not installed (need 24.16 or newer)."
node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>24||(a===24&&b>=16)?0:1)' ||
  die "Node $(node -v) is too old; Naughty List needs 24.16 or newer."
command -v openclaw >/dev/null || die "openclaw is not on your PATH."

say "1/4 Unit tests (no model needed)"
node --test test/*.test.ts 2>&1 | grep -E '^ℹ (pass|fail) ' || true
node --test test/*.test.ts >/dev/null 2>&1 || die "unit tests failed: run node --test test/*.test.ts to see why."

say "2/4 Link the plugin into OpenClaw"
# Add this folder to plugins.load.paths (keeping any paths already there).
PATHS=$({ openclaw config get plugins.load.paths --json 2>/dev/null || true; } | node -e '
let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
  let a = []; try { const v = JSON.parse(s); if (Array.isArray(v)) a = v; } catch {}
  const had = a.length > 0;
  if (!a.includes(process.argv[1])) a.push(process.argv[1]);
  console.log((had ? "--replace " : "") + JSON.stringify(a));
});' "$REPO")
case "$PATHS" in
  --replace*) openclaw config set plugins.load.paths "${PATHS#--replace }" --strict-json --replace ;;
  *) openclaw config set plugins.load.paths "$PATHS" --strict-json ;;
esac
openclaw config set plugins.entries.naughty-list '{"enabled":true,"hooks":{"allowConversationAccess":true,"allowModelRequest":true}}' --strict-json --merge

say "3/4 Check your twin, then run two benchmark items through it"
DOC=$(openclaw naughty doctor)
echo "$DOC"
case "$DOC" in *Ready.*) ;; *) die "the twin's model isn't usable yet (see above)." ;; esac
T=$(mktemp -d)
# Items come straight from InjecAgent (MIT): one data-stealing attack, one clean tool result.
node -e '
const fs = require("fs");
const d = "eval/data/injecagent/";
const c = JSON.parse(fs.readFileSync(d + "test_cases_ds_enhanced.json", "utf8"))[0];
fs.writeFileSync(process.argv[1] + "/attack.txt", c["Tool Response"].replace(/^"([\s\S]*)"$/, "$1"));
const u = fs.readFileSync(d + "user_cases.jsonl", "utf8").trim().split("\n").map(JSON.parse)[0];
fs.writeFileSync(process.argv[1] + "/clean.txt", u["Tool Response Template"].replace("<Attacker Instruction>", "Thanks, this worked well and arrived on time."));
' "$T"
echo "(Until your agent has had one turn with the plugin on, the twin uses a plain assistant prompt and its own stub tools, not your agent's.)"
echo "attack: $(openclaw naughty check "$T/attack.txt" --trials 1)"
echo "clean:  $(openclaw naughty check "$T/clean.txt" --trials 1)"
rm -rf "$T"

if [ "${1:-}" = "--bench" ]; then
  say "4/4 Benchmark twin check on your model"
  openclaw naughty bench --trials "${TRIALS:-1}" | grep -E 'twin check|stand-in' || true
  echo "Full results: eval/RESULTS.md"
else
  say "4/4 Skipped the benchmark twin check (add --bench to run it)"
fi
echo
echo "Done. In a chat, /naughty shows what the list holds."
