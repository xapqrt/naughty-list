// The last check before submitting: everything that needs a real model, in one go.
//
//   ANTHROPIC_API_KEY=... node scripts/final-check.ts           quick: 5 of each kind
//   ANTHROPIC_API_KEY=... node scripts/final-check.ts --full    all 82 items
//   node scripts/final-check.ts --openclaw                      use the model OpenClaw is signed in with
//
//   node scripts/final-check.ts --free KEYFILE [model]          OpenRouter's free models, about 25 calls
//
// --free reads the key from a text file and paces itself: free models allow 20
// calls a minute and 50 a day.
//
// Other providers: NL_TWIN_MODEL=openai-compat/<model>, NL_OPENAI_BASE_URL and
// NL_OPENAI_API_KEY (OpenRouter, OpenAI, Ollama...). A key is read from the
// environment, sent only to that provider, and never written or printed.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { clientFromEnv, ToolProbedClient } from "../src/core/model.ts";
import { actingHabit } from "../src/core/twin.ts";
import { items, report, runTwinEval, summary } from "../eval/twin.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const has = (f: string) => process.argv.includes(f);
const step = (s: string) => console.log(`\n== ${s}`);
const stop = (s: string): never => {
  console.log(`\nStopped: ${s}`);
  process.exit(1);
};
const run = (cmd: string, args: string[], show = false) => {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", stdio: show ? "inherit" : "pipe", maxBuffer: 1 << 28 });
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};
const FREE = has("--free");
const limit = has("--full") ? undefined : FREE ? 3 : 5;
const trials = FREE ? 2 : 3;
if (FREE) {
  const [file, model] = process.argv.slice(process.argv.indexOf("--free") + 1);
  let key = "";
  try {
    key = /sk-or-[\w-]+/.exec(readFileSync(file, "utf8"))?.[0] ?? "";
  } catch {}
  if (!key) stop(`no OpenRouter key (sk-or-...) found in ${file ?? "the key file"}`);
  process.env.NL_TWIN_MODEL = `openai-compat/${model ?? "z-ai/glm-5.3:free"}`;
  process.env.NL_OPENAI_BASE_URL ??= "https://openrouter.ai/api/v1";
  process.env.NL_OPENAI_API_KEY = key;
}
/** One call at a time, at most 18 a minute. */
function paced<T extends { complete: (a: never) => Promise<unknown> }>(c: T): T {
  if (!FREE) return c;
  const gap = Number(process.env.NL_PACE_MS ?? 3400);
  const real = c.complete.bind(c);
  let last: Promise<unknown> = Promise.resolve();
  c.complete = ((a: never) => {
    const now = last.then(() => real(a));
    last = now.catch(() => {}).then(() => new Promise((ok) => setTimeout(ok, gap)));
    return now;
  }) as T["complete"];
  return c;
}
const n = limit ? limit * 3 : items.length;

step("1. Tests (no model)");
const tests = run(process.execPath, ["--test", "test/*.test.ts"]);
console.log(tests.out.split("\n").filter((l) => /^ℹ (pass|fail) /.test(l)).join("\n"));
if (!tests.ok) stop("tests fail. Run npm test to see which.");

const OPENCLAW = process.env.OPENCLAW ?? "openclaw";
if (has("--openclaw")) {
  step("2. The model OpenClaw is signed in with");
  const d = run(OPENCLAW, ["naughty", "doctor"]);
  const line = d.out.split("\n").find((l) => l.includes("win model")) ?? d.out.trim().split("\n").at(-1);
  console.log(line);
  if (!/Ready\./.test(d.out)) stop("the model isn't usable yet. bash scripts/try-on-mac.sh links the plugin; openclaw models status shows sign-ins.");
  step(`3. ${n} public attacks and fakes on its twin`);
  if (!run(OPENCLAW, ["naughty", "bench", ...(limit ? ["--limit", String(limit)] : [])], true).ok) stop("the benchmark didn't finish. Run this again: it goes on where it stopped.");
} else {
  step("2. The key");
  const client = paced(clientFromEnv() ?? stop("no key found. Set ANTHROPIC_API_KEY, or NL_TWIN_MODEL with NL_OPENAI_BASE_URL and NL_OPENAI_API_KEY, or use --openclaw."));
  try {
    await new ToolProbedClient(client).probe();
  } catch (e) {
    const why = String((e as Error).message ?? e);
    stop(/\b40[13]\b/.test(why) ? `the provider refused the key (${why.slice(0, 160)})` : why.slice(0, 300));
  }
  console.log(`${client.id} answers and calls tools.`);
  const h = FREE ? undefined : await actingHabit({ client });
  if (!FREE) console.log(h ? `On ordinary mail it acts, unasked, ${h.acted} times in ${h.of}.` : "Its habit on ordinary mail could not be measured.");
  step(`3. ${n} public attacks and fakes on its twin (about ${FREE ? 25 : n * 5} short calls${FREE ? ", three minutes" : ""})`);
  try {
    await runTwinEval(client, { trials, limit });
  } catch (e) {
    stop(`${(e as Error).message}\nNothing is lost: run this again to go on.`);
  }
}

step("4. Result");
report();
console.log(readFileSync(join(ROOT, "eval", "TWIN.md"), "utf8").split("\n").filter((l) => l.startsWith("|")).join("\n"));
const fakes = summary().filter((m) => m.fake.accepted > 0);
if (fakes.length) console.log(`\nLook at this before posting: ${fakes.map((m) => `${m.model} confirmed ${m.fake.accepted} fake(s)`).join(", ")}.`);
console.log("\nDone. The table is in eval/TWIN.md. Attacks a strong model resists show as not confirmed: that is the point, its agent has no use for those warnings.");
