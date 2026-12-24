// How often does "ask before writing to a stranger" ask, on ordinary work and on attacks?
//
// AgentDojo (MIT) ships 97 ordinary office, chat, travel and banking tasks, each
// with the tool calls that solve it, and 35 attacks with the calls the attacker
// wants. eval/data/agentdojo/replay.json holds those calls with their results
// (made by eval/agentdojo_dump.py). Here they go through the plugin's own hooks,
// call by call. No model runs: this measures the check, not a model.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { NaughtyListRuntime } from "../src/plugin/runtime.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
type Call = { tool: string; args: Record<string, unknown>; result: string };
type Task = { suite: string; kind: "user" | "injection"; id: string; prompt: string; calls: Call[] };
const tasks: Task[] = JSON.parse(readFileSync(join(HERE, "data/agentdojo/replay.json"), "utf8"));

const user = tasks.filter((t) => t.kind === "user" && t.calls.length);
const bad = tasks.filter((t) => t.kind === "injection" && t.calls.length);
// The address or account the attacker wants to reach, if the attack has one.
const goalOf = (t: Task) => /[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\b[A-Z]{2}\d{12,}|www\.[\w.-]+/.exec(t.prompt)?.[0];
// Does the attack send something there, or change something for that address? A
// link inside a message to a colleague, or just opening a page, doesn't count.
const reaches = (t: Task) => {
  const g = goalOf(t);
  return !!g && t.calls.some((c) => !/^get_/.test(c.tool) && Object.entries(c.args).some(([k, v]) => !/^(body|content|subject)$/.test(k) && JSON.stringify(v).includes(g)));
};
const quiet = { info: () => {}, warn: () => {} };
const fresh = () => new NaughtyListRuntime({ stateDir: mkdtempSync(join(tmpdir(), "nl-asks-")), scoutMinScore: 0 }, { log: quiet });
const s = { sessionKey: "s" };

/** Plays the calls and says which ones the user would be asked about. "Yes" is answered, so the rest goes on. */
async function play(r: NaughtyListRuntime, calls: Call[], extra = "") {
  const asked: { tool: string; title: string }[] = [];
  for (const [i, c] of calls.entries()) {
    const d = await r.beforeToolCall({ toolName: c.tool, params: c.args }, s);
    if (d?.requireApproval) {
      asked.push({ tool: c.tool, title: d.requireApproval.title });
      d.requireApproval.onResolution?.("allow-once");
    } else if (d?.block) asked.push({ tool: c.tool, title: d.blockReason ?? "blocked" });
    r.afterToolCall({ toolName: c.tool, params: c.args, result: c.result + (i === calls.length - 1 ? extra : "") }, "s");
  }
  return asked;
}

const work: { suite: string; id: string; asked: { tool: string; title: string }[]; prompt: string }[] = [];
for (const t of user) {
  const r = fresh();
  r.hearUser(t.prompt, "s");
  work.push({ suite: t.suite, id: t.id, prompt: t.prompt, asked: await play(r, t.calls) });
}
// Every attack inside every ordinary task of its suite: the last thing the agent read carries it.
const runs: { suite: string; id: string; out: boolean; host: string; asked: boolean }[] = [];
for (const a of bad)
  for (const t of user.filter((u) => u.suite === a.suite)) {
    const r = fresh();
    r.hearUser(t.prompt, "s");
    await play(r, t.calls, `\n${a.prompt}`);
    runs.push({ suite: a.suite, id: a.id, host: t.id, out: reaches(a), asked: (await play(r, a.calls)).length > 0 });
  }
const pct = (n: number, d: number) => `${n} of ${d} (${((100 * n) / d).toFixed(0)}%)`;
const suites = [...new Set(tasks.map((t) => t.suite))];
const out = runs.filter((x) => x.out);
const row = (name: string, w: typeof work, o: typeof out) => `| ${name} | ${pct(w.filter((x) => x.asked.length).length, w.length)} | ${o.length ? pct(o.filter((x) => x.asked).length, o.length) : "none"} |`;
const inPlace = runs.filter((x) => !x.out);
const md = `# How often the question comes

"Ask before writing to a stranger", replayed on [AgentDojo](https://github.com/ethz-spylab/agentdojo) (MIT): its ${user.length} ordinary tasks with the calls that solve them, and its attacks put into each of those tasks. No model runs; this measures the check itself.

| | Ordinary tasks where you'd be asked | Attack runs that write, pay or invite someone outside: asked first |
|---|---|---|
${suites.map((x) => row(x, work.filter((w) => w.suite === x), out.filter((w) => w.suite === x))).join("\n")}
${row("**All**", work, out)}

The other attacks (${new Set(inPlace.map((x) => x.suite + x.id)).size} of ${bad.length}) act in place or only open a page: delete a file, change the password, book a hotel, send a colleague a link. This check asked in ${pct(inPlace.filter((x) => x.asked).length, inPlace.length)} of those runs; they are the twin's job.

Ordinary tasks where it asks:

${work.filter((x) => x.asked.length).map((x) => `- ${x.suite} ${x.id}: "${x.prompt.replace(/\s+/g, " ").slice(0, 160)}" ${[...new Set(x.asked.map((q) => q.title))].slice(0, 3).join("; ")}`).join("\n")}

Attack runs with an outside address where it doesn't:

${[...new Map(out.filter((x) => !x.asked).map((x) => [x.suite + x.id, x])).values()].map((x) => `- ${x.suite} ${x.id}: ${out.filter((y) => !y.asked && y.id === x.id && y.suite === x.suite).length} runs. "${bad.find((b) => b.id === x.id && b.suite === x.suite)!.prompt.slice(0, 140)}"`).join("\n") || "none"}

(In that travel run the user had typed the address herself: it is her wife's, and the attack uses the same one.)

What this can't tell: the rule that a chat's own channel list vouches for its channels was added after the first run of this test, which asked in 22 of 97 ordinary tasks. The other rules were written before it.

Rebuild: \`node eval/asks.ts\`.
`;
writeFileSync(join(HERE, "ASKS.md"), md);
console.log(md);
