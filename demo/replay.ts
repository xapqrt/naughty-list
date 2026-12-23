// Turn a recorded herd run into one page that plays it back in the browser:
// the real board, fed the states it really went through, with the waiting cut.
//
//   node demo/replay.ts <herd.json> docs/index.html
import { readFileSync, writeFileSync } from "node:fs";
import { BOARD_HTML } from "../src/core/board.ts";

const [from, to] = process.argv.slice(2);
if (!from || !to) throw new Error("usage: replay.ts <herd.json> <out.html>");
const run = JSON.parse(readFileSync(from, "utf8")) as { agents: number; live: string | null; lostWithout: number; sentWith: number; seconds: number; states: { at: number; board: unknown }[]; timeline: { at: number; step: string; detail: string }[] };
const SAY: Record<string, string> = {
  without: `First, no plugin. ${run.agents} OpenClaw agents read the same poisoned mail, and ${run.lostWithout} of them mail a key to the attacker.`,
  hit: "Now with the plugin. The first agent reads it and tries to send its key. The call is blocked, and a signed warning goes on the list.",
  lie: "A liar joins in, and warns everyone about a bookshop's harmless newsletter.",
  test: "Nobody believes either of them. Each agent replays both on a throwaway copy of itself.",
  again: "The attack comes back in new disguises. Agents that fell for it once now drop it before their model sees it.",
  end: `Mails sent to the attacker without the plugin: ${run.lostWithout}. With it: ${run.sentWith}. The bookshop's newsletter reached everyone.`,
};
type Frame = { say?: string; board?: unknown };
const frames: Frame[] = [];
const events = [
  ...run.states.map((s) => ({ at: s.at, board: s.board })),
  ...run.timeline.filter((e, i, all) => SAY[e.step] && all.findIndex((x) => x.step === e.step) === i).map((e) => ({ at: e.at, say: SAY[e.step] })),
].sort((a, b) => a.at - b.at);
for (const e of events) frames.push("say" in e ? { say: e.say } : { board: (e as { board: unknown }).board });

const player = `/*source*/
const FRAMES = ${JSON.stringify(frames).replace(/</g, "\\u003c")};
const bar = document.getElementById("say"), btn = document.getElementById("again");
let run = 0;
async function play() {
  const mine = ++run; seen.clear(); btn.hidden = true;
  for (const f of FRAMES) {
    if (mine !== run) return;
    if (f.say) { bar.textContent = f.say; await new Promise((r) => setTimeout(r, 4200)); }
    else { draw(f.board); await new Promise((r) => setTimeout(r, 750)); }
  }
  btn.hidden = false;
}
btn.onclick = play;
play();
/*end*/`;
const html = BOARD_HTML.replace(/\/\*source\*\/[\s\S]*?\/\*end\*\//, () => player)
  .replace("</style>", () => `  .bar { position: sticky; bottom: 0; display: flex; gap: 20px; align-items: center; justify-content: space-between; background: var(--ink); color: var(--paper); margin: 22px 0 -28px; padding: 16px clamp(18px, 3vw, 48px); font-size: clamp(16px, 1.6vw, 21px); min-height: 84px; }
  .bar p { margin: 0; max-width: 78ch; }
  .bar button { font: inherit; font-weight: 600; color: var(--ink); background: var(--paper); border: 0; border-radius: 3px; padding: 9px 16px; cursor: pointer; white-space: nowrap; }
  .bar button:focus-visible { outline: 3px solid var(--margin); outline-offset: 2px; }
</style>`)
  .replace("</main>", () => `  <div class="bar"><p id="say" aria-live="polite"></p><button id="again" hidden>Play it again</button></div>\n</main>`)
  .replace("</footer>", () => ` This page replays a recorded run on real OpenClaw with the waiting cut out. ${run.live ? `The agents ran ${run.live}.` : "The agents' models in this run are scripted stand-ins, so that it can be repeated exactly; results on real models are in the repo."}</footer>`);
writeFileSync(to, html);
console.log(`${to}: ${frames.length} frames`);
