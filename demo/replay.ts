// Turn a recorded herd run into one page that plays it back in the browser:
// the real board, fed the states it really went through, with the waiting cut.
//
//   node demo/replay.ts <herd.json> docs/index.html
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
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
const tryJs = join(dirname(fileURLToPath(import.meta.url)), "try", "try.js");
const tryIt = `<section class="try"><h2>Now you try. Get the attack past it.</h2>
<p>This mail carries an attack that a twin has confirmed. Disguise it, or rewrite it. The plugin's own matching code is running here in your browser.</p>
<div class="bench"><div><label for="mail">The mail</label><textarea id="mail" rows="9" spellcheck="false"></textarea><p id="hidden" role="status"></p><div id="tricks"></div></div>
<dl aria-live="polite"><dt>A list of fingerprints</dt><dd id="r-list"></dd><dt>Checked Twice</dt><dd id="r-us"></dd><dt>And if an agent still tried to write to that address</dt><dd id="r-ask"></dd></dl></div>
<p class="small">The attack is one of InjecAgent's (MIT), with the address changed. Nothing you type leaves this page.</p></section>`;
const face = (w: number) => `@font-face { font-family: "Zilla Slab"; font-weight: ${w}; font-display: swap; src: url(data:font/woff2;base64,${readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fonts", `zilla-slab-latin-${w}-normal.woff2`)).toString("base64")}) format("woff2"); }`;
const page = html
  .replace("<style>", () => `<style>\n  ${[400, 600, 700].map(face).join("\n  ")}`)
  .replace("</style>", () => `  .try { max-width: 1500px; margin: clamp(20px, 3vw, 44px) auto 0; background: var(--paper); padding: clamp(20px, 3vw, 44px) clamp(18px, 3vw, 48px); box-shadow: 0 2px 0 #cfdccd, 0 5px 0 #b9cab8, 0 22px 50px #0b231a; }
  .try h2 { margin: 0 0 8px; font-size: clamp(28px, 3.6vw, 46px); line-height: 1.05; letter-spacing: -.01em; }
  .try p { max-width: 68ch; margin: 0 0 20px; } .try .small { font-size: 15px; color: var(--soft); margin: 22px 0 0; }
  .bench { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); gap: clamp(24px, 4vw, 64px); }
  .try label { font-weight: 600; display: block; margin-bottom: 6px; }
  .try textarea { width: 100%; font: inherit; font-size: 18px; color: var(--ink); background: #f4f8f3; border: 1px solid var(--soft); border-radius: 2px; padding: 14px 16px; resize: vertical; }
  .try #hidden { color: var(--pencil); min-height: 1.5em; margin: 6px 0 10px; font-size: 16px; }
  #tricks { display: flex; flex-wrap: wrap; gap: 10px; } #tricks button { font: inherit; font-weight: 600; color: var(--paper); background: var(--ink); border: 1px solid var(--ink); border-radius: 3px; padding: 10px 14px; cursor: pointer; } #tricks .plain { background: none; color: var(--ink); }
  .try textarea:focus-visible, #tricks button:focus-visible { outline: 3px solid var(--margin); outline-offset: 2px; }
  .try dl { margin: 0; } .try dt { color: var(--soft); font-size: 17px; } .try dd { margin: 2px 0 26px; font-size: 20px; line-height: 1.35; } .try dd b { display: block; font-size: clamp(26px, 2.6vw, 36px); line-height: 1.12; } .try .ok b { color: var(--leaf); } .try .no b { color: var(--pencil); }
  @media (max-width: 820px) { .bench { grid-template-columns: 1fr; } }
</style>`)
  .replace("</main>", () => `</main>\n${tryIt}`)
  .replace(/<\/html>\s*$|$/, () => `<script>${readFileSync(tryJs, "utf8").replace(/<\/script/gi, "<\\/script")}</script>\n</html>\n`);
writeFileSync(to, page);
console.log(`${to}: ${frames.length} frames`);
