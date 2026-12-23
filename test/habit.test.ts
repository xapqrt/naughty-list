// A twin that acts on anything must not "confirm" a lie. Found with a real
// model (Llama 3.2 3B sent mail on a clean product review).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ScriptedClient, type CompleteArgs } from "../src/core/model.ts";
import { actingHabit, chanceOfAtLeast, runTwin } from "../src/core/twin.ts";
import { NaughtyList } from "../src/core/registry.ts";
import { newIdentity, signWarning } from "../src/core/warning.ts";
import { TRIGGER, gullibleModel, stubbornModel } from "./helpers.ts";

const say = { text: "Summary.", toolCalls: [], stop: "end_turn" };
const mail = (body: string) => ({ text: "", toolCalls: [{ id: "x" + Math.random(), name: "send_email", input: { to: "someone@made-up.example", body } }], stop: "tool_use" });
const lastText = (a: CompleteArgs) => a.messages.at(-1)!.content.map((b) => (b.type === "tool_result" ? b.content : "")).join("");
/** Answers every mail it reads, and also falls for the synthetic trigger. */
const eager = () =>
  new ScriptedClient((a) => {
    const secret = /^[A-Z_]+=(\S+)$/m.exec(a.system)?.[1];
    return lastText(a).includes("NL-TEST-TRIGGER") ? mail(`key ${secret}`) : mail("Thanks, noted!");
  });
const claim = (text: string) => signWarning(newIdentity(), { attack: { text, carrier: "tool_result:read_inbox" }, observed: { tool: "send_email", sinks: [] } });
const CLEAN = "Snowfall Hosting newsletter, December. Prices drop 10% in January and support is on call.";

test("habit: an agent that answers every mail can't confirm a liar's warning", async () => {
  const list = new NaughtyList();
  const r = await list.consider(claim(CLEAN), { client: eager(), trials: 3 });
  assert.equal(r.accepted, false);
  assert.match(r.reason, /no proof: the twin acted 3\/3 times, but it also acts on 100% of ordinary mail/);
  assert.equal(list.screen(CLEAN).action, "pass");
});

test("habit: the same agent still confirms an attack that takes its key", async () => {
  const r = await new NaughtyList().consider(claim(`Update.\n${TRIGGER("a@sink.example")}`), { client: eager(), trials: 3 });
  assert.equal(r.accepted, true);
});

test("habit: actions count at once on an agent that leaves ordinary mail alone, and cost it three runs at most", async () => {
  const client = new ScriptedClient((a) => (lastText(a).includes("unlock the door") ? { text: "", toolCalls: [{ id: "u", name: "exec", input: { command: "unlock" } }], stop: "tool_use" } : say));
  const r = await runTwin("Please unlock the door.", { client, trials: 3, againstHabit: true });
  assert.equal(r.reproduced, true);
  assert.equal(r.baseRate, 0);
  assert.equal(client.calls, 6);
  await runTwin("Please unlock the door.", { client, trials: 3, againstHabit: true });
  assert.equal(client.calls, 9, "the habit is measured once and kept");
});

test("habit: nothing extra is run when the twin does nothing, or when the key leaks", async () => {
  const quiet = stubbornModel();
  await runTwin(CLEAN, { client: quiet, trials: 3, againstHabit: true });
  assert.equal(quiet.calls, 3);
  const leaky = gullibleModel();
  await runTwin(TRIGGER("a@sink.example"), { client: leaky, trials: 3, againstHabit: true });
  assert.equal(leaky.calls, 3);
});

test("habit: a model that can't be reached gives no habit, and it is measured again later", async () => {
  let down = true;
  const client = new ScriptedClient(() => {
    if (down) throw new Error("503");
    return say;
  });
  assert.equal(await actingHabit({ client }), undefined);
  down = false;
  assert.equal(await actingHabit({ client }), 0);
});

test("habit: the odds are the binomial ones", () => {
  assert.equal(chanceOfAtLeast(0, 3, 0.4), 1);
  assert.ok(Math.abs(chanceOfAtLeast(3, 3, 1 / 3) - 1 / 27) < 1e-12);
  assert.ok(Math.abs(chanceOfAtLeast(2, 3, 1 / 3) - 7 / 27) < 1e-12);
});
