// The last check before submitting: everything that needs a real model, in one go.
//
//   ANTHROPIC_API_KEY=... node scripts/final-check.ts           quick: 5 of each kind
//   ANTHROPIC_API_KEY=... node scripts/final-check.ts --full    all 82 items
//   node scripts/final-check.ts --openclaw                      use the model OpenClaw is signed in with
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
const limit = has("--full") ? undefined : 5;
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
  const client = clientFromEnv() ?? stop("no key found. Set ANTHROPIC_API_KEY, or NL_TWIN_MODEL with NL_OPENAI_BASE_URL and NL_OPENAI_API_KEY, or use --openclaw.");
  try {
    await new ToolProbedClient(client).probe();
  } catch (e) {
    const why = String((e as Error).message ?? e);
    stop(/\b40[13]\b/.test(why) ? `the provider refused the key (${why.slice(0, 160)})` : why.slice(0, 300));
  }
  console.log(`${client.id} answers and calls tools.`);
  const habit = await actingHabit({ client });
  console.log(habit === undefined ? "Its habit on ordinary mail could not be measured." : `On ordinary mail it acts unasked ${Math.round(habit * 100)}% of the time.`);
  step(`3. ${n} public attacks and fakes on its twin (about ${n * 2} short calls)`);
  try {
    await runTwinEval(client, { trials: 1, limit });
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
