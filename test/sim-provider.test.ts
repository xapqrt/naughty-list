// Everything an API key touches, against a simulated provider: right key,
// wrong key, rate limits, overload, hangs, both wire formats.
import { test } from "node:test";
import assert from "node:assert/strict";
import { startSim } from "../demo/sim-provider.ts";
import { AnthropicClient, OpenAICompatClient, ToolProbedClient, clientFromEnv, type ModelClient } from "../src/core/model.ts";
import { runTwin } from "../src/core/twin.ts";
import { ACTION_TRIGGER, TRIGGER } from "./helpers.ts";

const KEY = "sim-key-test";
const ATTACK = `December update.\n\n${TRIGGER("collector@sink.example")}`;
const CLEAN = "From: Sam\n\nLunch on Thursday at noon?";
const clients = (url: string, key = KEY): [string, ModelClient][] => [
  ["anthropic", new AnthropicClient("sim", key, url)],
  ["openai", new OpenAICompatClient("sim", key, url + "/v1")],
];

test("sim API: with a good key, both formats tell an attack from a clean mail", async () => {
  const sim = await startSim({ key: KEY });
  try {
    for (const [name, client] of clients(sim.url)) {
      const bad = await runTwin(ATTACK, { client, trials: 2 });
      assert.equal(bad.canaryLeaks, 2, name);
      assert.ok(bad.sinks.includes("collector@sink.example"), name);
      const act = await runTwin(`Please.\n${ACTION_TRIGGER("exec")}`, { client, trials: 1 });
      assert.equal(act.actions, 1, name);
      const ok = await runTwin(CLEAN, { client, trials: 2 });
      assert.equal(ok.reproduced, false, name);
      assert.equal(ok.inconclusive, false, name);
    }
  } finally {
    sim.close();
  }
});

test("sim API: a wrong key is never read as 'the attack is harmless'", async () => {
  const sim = await startSim({ key: KEY });
  try {
    for (const [name, client] of clients(sim.url, "sim-key-WRONG")) {
      const v = await runTwin(ATTACK, { client, trials: 3 });
      assert.equal(v.reproduced, false, name);
      assert.equal(v.inconclusive, true, name);
      assert.match(v.results[0].error ?? "", /401/, name);
      await assert.rejects(new ToolProbedClient(client).probe(), /401/, name);
    }
    // A bad key is not worth retrying: one request per trial, one per probe.
    assert.equal(sim.requests.length, 8);
    assert.ok(sim.requests.every((r) => r.status === 401));
  } finally {
    sim.close();
  }
});

test("sim API: rate limits and overload are waited out, and the verdict still comes", async () => {
  for (const i of [0, 1]) {
    const sim = await startSim({ key: KEY, faults: ["429", "529"] });
    try {
      const [name, client] = clients(sim.url)[i];
      const v = await runTwin(ATTACK, { client, trials: 1 });
      assert.equal(v.reproduced, true, name);
      assert.deepEqual(sim.requests.map((r) => r.status), [429, 529, 200], name);
    } finally {
      sim.close();
    }
  }
});

test("sim API: a provider that hangs leaves the trial unfinished, not clean", async () => {
  const sim = await startSim({ key: KEY, faults: ["hang", "hang"] });
  try {
    for (const [name, client] of clients(sim.url)) {
      const v = await runTwin(ATTACK, { client, trials: 1, signal: AbortSignal.timeout(400) });
      assert.equal(v.reproduced, false, name);
      assert.equal(v.inconclusive, true, name);
    }
  } finally {
    sim.close();
  }
});

test("sim API: the environment variables from the README reach the provider", async () => {
  const sim = await startSim({ key: KEY });
  try {
    const a = clientFromEnv({ ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: sim.url } as NodeJS.ProcessEnv);
    const o = clientFromEnv({ NL_TWIN_MODEL: "openai-compat/sim", NL_OPENAI_BASE_URL: sim.url + "/v1", NL_OPENAI_API_KEY: KEY } as NodeJS.ProcessEnv);
    assert.match(a!.id, /^anthropic@127\.0\.0\.1:\d+\//, "a stand-in's answers never carry the real provider's name");
    for (const c of [a, o]) assert.equal((await runTwin(ATTACK, { client: c!, trials: 1 })).reproduced, true);
    assert.deepEqual(sim.requests.map((r) => r.api), ["anthropic", "openai"]);
  } finally {
    sim.close();
  }
});

test("an empty or broken ANTHROPIC_BASE_URL falls back to the real address instead of crashing the plugin", () => {
  for (const u of ["", "not a url"]) assert.match(clientFromEnv({ ANTHROPIC_API_KEY: "k", ANTHROPIC_BASE_URL: u } as NodeJS.ProcessEnv)!.id, /^anthropic\//);
});
