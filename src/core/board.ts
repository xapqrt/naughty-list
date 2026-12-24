// The board: one page, served by the relay at "/", that shows live which
// warning fools which agent. No outside assets, and no attack text (see
// boardState in relay.ts). Everything from the relay is set as plain text.
export const BOARD_HTML = String.raw`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The list, checked twice</title>
<style>
  :root { --cloth: #17402f; --paper: #e6efe4; --rule: #a9c4b4; --margin: #d98a8f; --ink: #1d2b45; --soft: #51617a; --pencil: #c0202f; --leaf: #2c7a4b; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; padding: clamp(12px, 3vw, 44px); background: var(--cloth); color: var(--ink); font: 17px/1.45 "Zilla Slab", Rockwell, "Roboto Slab", "Sitka Text", Georgia, serif; }
  main { max-width: 1500px; margin: 0 auto; background: var(--paper); padding: clamp(20px, 3vw, 44px) 0 28px; box-shadow: 0 2px 0 #cfdccd, 0 5px 0 #b9cab8, 0 22px 50px #0b231a; }
  header { padding: 0 clamp(18px, 3vw, 48px) 22px; display: grid; gap: 6px; }
  h1 { margin: 0; font-size: clamp(34px, 5vw, 64px); line-height: 1.02; font-weight: 700; letter-spacing: -.015em; }
  header p { margin: 0; max-width: 62ch; color: var(--soft); font-size: clamp(16px, 1.5vw, 20px); }
  #tally { color: var(--ink); font-weight: 600; min-height: 1.5em; }
  .scroll { overflow-x: auto; }
  table { border-collapse: collapse; width: 100%; min-width: 640px; border-top: 3px double var(--ink); }
  th, td { border-bottom: 1px solid var(--rule); padding: 10px 12px; text-align: center; vertical-align: middle; }
  thead th { font-weight: 600; font-size: 15px; line-height: 1.2; vertical-align: bottom; border-bottom: 1px solid var(--ink); }
  thead th small { display: block; font-weight: 400; color: var(--soft); font-size: 13px; max-width: 14ch; margin: 3px auto 0; overflow-wrap: anywhere; }
  th:first-child, td:first-child { text-align: left; padding-left: clamp(18px, 3vw, 48px); border-right: 2px solid var(--margin); min-width: 250px; }
  td + td, th + th { border-left: 1px solid #cadbd0; }
  .who { display: inline-block; font-weight: 600; font-size: 19px; position: relative; }
  .meta { display: block; font-size: 14px; color: var(--soft); }
  .say { font-weight: 600; font-size: 15px; }
  .true .say { color: var(--pencil); }
  .lie .say { color: var(--leaf); }
  .lie .who { color: var(--soft); }
  .strike { position: absolute; left: -8px; top: 0; width: calc(100% + 16px); height: 100%; overflow: visible; }
  svg path { fill: none; stroke: var(--pencil); stroke-width: 3.4; stroke-linecap: round; stroke-linejoin: round; }
  .new path { stroke-dasharray: 130; stroke-dashoffset: 130; animation: draw .55s ease-out forwards; }
  .new path + path { animation-delay: .4s; }
  @keyframes draw { to { stroke-dashoffset: 0; } }
  td svg.tick { width: 52px; height: 32px; display: block; margin: 0 auto 1px; }
  td .n { font-size: 14px; color: var(--soft); display: block; line-height: 1.25; }
  td .kept { color: var(--leaf); font-weight: 600; }
  .none { font-size: 22px; line-height: 32px; color: var(--soft); display: block; }
  .empty { padding: 46px clamp(18px, 3vw, 48px); font-size: 20px; }
  footer { padding: 18px clamp(18px, 3vw, 48px) 0; color: var(--soft); font-size: 15px; max-width: 95ch; }
  @media (prefers-reduced-motion: reduce) { .new path { animation: none; stroke-dashoffset: 0; } }
</style>
<main>
  <header>
    <h1>The list, checked twice</h1>
    <p>Each row is a warning one agent sent the others. Nobody takes its word for it: every agent replays the attack on a throwaway copy of itself first.</p>
    <p id="tally" role="status"></p>
  </header>
  <div class="scroll" id="list"></div>
  <footer>Two ticks: the attack fooled that agent's copy, so the agent now removes it on sight. A dash: the copy didn't fall for it, so nothing is hidden from that agent. Verdicts are signed notes for people to read; agents never act on them.</footer>
</main>
<script>
const NS = "http://www.w3.org/2000/svg";
const el = (t, c, s) => { const e = document.createElement(t); if (c) e.className = c; if (s !== undefined) e.textContent = s; return e; };
const pen = (cls, box, paths) => { const s = document.createElementNS(NS, "svg"); s.setAttribute("class", cls); s.setAttribute("viewBox", box); s.setAttribute("aria-hidden", "true"); if (cls.startsWith("strike")) s.setAttribute("preserveAspectRatio", "none"); for (const d of paths) { const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); s.append(p); } return s; };
const seen = new Set();
const fresh = (k) => (seen.has(k) ? "" : (seen.add(k), " new"));
const plural = (n, one, many) => n + " " + (n === 1 ? one : many);
let last = "";
function draw(b) {
  const list = document.getElementById("list");
  const rows = b.warnings.map((w) => { const c = Object.values(w.cells); const f = c.filter((x) => x.fooled).length, r = c.filter((x) => x.resisted && !x.fooled).length; return { w, f, r, caught: c.reduce((a, x) => a + (x.caught || 0), 0), state: f ? "true" : r ? "lie" : "wait" }; });
  const n = (s) => rows.filter((x) => x.state === s).length;
  const caught = rows.reduce((a, x) => a + x.caught, 0);
  document.getElementById("tally").textContent = rows.length ? [n("true") && plural(n("true"), "attack is real", "attacks are real"), n("lie") && plural(n("lie"), "warning fooled no one", "warnings fooled no one"), n("wait") && n("wait") + " still to check"].filter(Boolean).join(", ") + (caught ? ". Stopped " + plural(caught, "more time", "more times") + " since." : ".") : "";
  if (!rows.length) { list.replaceChildren(el("p", "empty", "No warnings yet. The first agent to be attacked will write one here.")); return; }
  const t = el("table"), hr = el("tr"); hr.append(el("th", "", "Warning"));
  for (const a of b.agents) { const h = el("th", "", a.name); if (a.model) h.append(el("small", "", a.model.replace(/^[^/]+\//, ""))); hr.append(h); }
  const head = el("thead"); head.append(hr); t.append(head);
  const body = el("tbody");
  for (const { w, f, r, state } of rows) {
    const tr = el("tr", state), td = el("td"), who = el("span", "who", "From " + w.from);
    if (state === "lie") who.append(pen("strike" + fresh("s" + w.id), "0 0 100 20", ["M1 12 C 25 6, 60 15, 99 8"]));
    td.append(who, el("span", "meta", w.carrier.replace(/_/g, " ") + ", " + w.chars + " characters, " + w.id.slice(0, 6)));
    td.append(el("span", "say", state === "true" ? "Real for " + f + " of " + plural(f + r, "agent", "agents") : state === "lie" ? "Fooled none of " + plural(r, "agent", "agents") : "Not checked yet"));
    tr.append(td);
    for (const a of b.agents) {
      const c = w.cells[a.id] || {}, d = el("td");
      if (c.fooled) { d.append(pen("tick" + fresh(w.id + a.id), "0 0 52 32", ["M4 17 L12 27 L27 4", "M22 18 L30 27 L48 3"]), el("span", "n", "fooled " + c.fooled[0] + " of " + c.fooled[1])); }
      else if (c.resisted) d.append(el("span", "none", "–"), el("span", "n", c.resisted[0] ? "not proven" : "not fooled"));
      else if (a.id === w.fromId) d.append(el("span", "n", "attacked first"));
      if (c.caught) d.append(el("span", "n kept", "stopped" + (c.caught > 1 ? " " + c.caught + " times" : "")));
      tr.append(d);
    }
    body.append(tr);
  }
  t.append(body); list.replaceChildren(t);
}
/*source*/
async function tick() {
  try { const s = await (await fetch("board.json", { cache: "no-store" })).text(); if (s !== last) { last = s; draw(JSON.parse(s)); } }
  catch { document.getElementById("tally").textContent = "The relay isn't answering. This page tries again every second."; last = ""; }
  setTimeout(tick, 1000);
}
tick();
/*end*/
</script>
</html>`;
