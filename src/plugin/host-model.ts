// The twin, run on whatever model OpenClaw itself is signed in with.
//
// A warning only matters if it fools THIS agent, so the twin should run the
// agent's own model through the agent's own sign-in: an API key, a
// subscription login or an OAuth account such as a Google sign-in. OpenClaw's
// simple-completion runtime prepares the agent's configured model and auth;
// this adapter turns the twin's messages into that runtime's format and back.
// No key ever passes through the plugin.
import { requestTimeoutMs, type Block, type CompleteArgs, type Completion, type ModelClient, type Msg } from "../core/model.ts";

/** The two host functions this adapter needs (injected in tests). */
export type HostSdk = {
  prepare: (a: { cfg: unknown; agentId?: string }) => Promise<HostPrepared | { error: string }>;
  complete: (a: { model: unknown; auth: unknown; cfg: unknown; context: unknown; options?: Record<string, unknown> }) => Promise<HostReply>;
};
type HostModel = { id: string; provider: string; api: string };
type HostPrepared = { model: HostModel; auth: unknown };
type HostReply = {
  content: ({ type: "text"; text: string } | { type: "thinking" } | { type: "toolCall"; id: string; name: string; arguments: Record<string, unknown> })[];
  stopReason: string;
  errorMessage?: string;
};

async function loadSdk(): Promise<HostSdk> {
  const m = (await import("openclaw/plugin-sdk/simple-completion-runtime")) as {
    prepareSimpleCompletionModelForAgent: HostSdk["prepare"];
    completeWithPreparedSimpleCompletionModel: HostSdk["complete"];
  };
  return { prepare: m.prepareSimpleCompletionModelForAgent, complete: m.completeWithPreparedSimpleCompletionModel };
}

const ZERO_USAGE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

/** The twin's Anthropic-style messages in OpenClaw's own message format. */
export function toHostContext(a: CompleteArgs, model: HostModel) {
  const names = new Map<string, string>();
  const messages: unknown[] = [];
  const now = Date.now();
  for (const m of a.messages as Msg[]) {
    if (m.role === "assistant") {
      messages.push({
        role: "assistant",
        content: m.content.flatMap((b: Block) =>
          b.type === "text" ? [{ type: "text", text: b.text }] : b.type === "tool_use" ? (names.set(b.id, b.name), [{ type: "toolCall", id: b.id, name: b.name, arguments: b.input }]) : [],
        ),
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: ZERO_USAGE,
        stopReason: m.content.some((b) => b.type === "tool_use") ? "toolUse" : "stop",
        timestamp: now,
      });
      continue;
    }
    const text = m.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text);
    if (text.length) messages.push({ role: "user", content: text.join("\n"), timestamp: now });
    for (const b of m.content) {
      if (b.type !== "tool_result") continue;
      messages.push({
        role: "toolResult",
        toolCallId: b.tool_use_id,
        toolName: names.get(b.tool_use_id) ?? "tool",
        content: [{ type: "text", text: b.content }],
        isError: false,
        timestamp: now,
      });
    }
  }
  return {
    systemPrompt: a.system,
    messages,
    tools: a.tools.map((t) => ({ name: t.name, description: t.description, parameters: t.input_schema })),
  };
}

export class HostModelClient implements ModelClient {
  private cfg: unknown;
  private agentId: () => string | undefined;
  private sdk?: HostSdk;
  private prepared = new Map<string, Promise<HostPrepared>>();
  private lastId = "openclaw/agent-model";
  timeoutMs: number;
  constructor(cfg: unknown, agentId: () => string | undefined = () => undefined, sdk?: HostSdk, timeoutMs = requestTimeoutMs(90_000)) {
    this.cfg = cfg;
    this.agentId = agentId;
    this.sdk = sdk;
    this.timeoutMs = timeoutMs;
  }
  /** "provider/model" once the agent's model has been prepared. */
  get id(): string {
    return this.lastId;
  }
  /** The agent and its configured model: known before the first answer, and the same in every process. */
  get key(): string {
    const agents = (this.cfg as { agents?: { defaults?: { model?: unknown }; list?: { id?: string; model?: unknown }[] } } | undefined)?.agents;
    const id = this.agentId() ?? "main";
    const own = Array.isArray(agents?.list) ? agents.list.find((a) => a?.id === id)?.model : undefined;
    return `host|${id}|${JSON.stringify(own ?? agents?.defaults?.model ?? "")}`;
  }
  private prepare(agentId: string | undefined): Promise<HostPrepared> {
    const key = agentId ?? "";
    let p = this.prepared.get(key);
    if (!p) {
      p = (async () => {
        this.sdk ??= await loadSdk();
        const r = await this.sdk.prepare({ cfg: this.cfg, ...(agentId ? { agentId } : {}) });
        if ("error" in r) throw new Error(`OpenClaw could not prepare the agent's model: ${r.error}`);
        this.lastId = `${r.model.provider}/${r.model.id}`;
        return r;
      })();
      // A failed preparation (signed out, model missing) is tried again next time.
      p.catch(() => this.prepared.delete(key));
      this.prepared.set(key, p);
    }
    return p;
  }
  async complete(a: CompleteArgs): Promise<Completion> {
    const { model, auth } = await this.prepare(this.agentId());
    // A call that hangs must not stall a relay poll: give up after timeoutMs,
    // and the twin counts the trial as unfinished (tried again later).
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const signal = a.signal ? AbortSignal.any([a.signal, timeout]) : timeout;
    const call = this.sdk!.complete({
      model,
      auth,
      cfg: this.cfg,
      context: toHostContext(a, model),
      options: { maxTokens: a.maxTokens ?? 1024, temperature: a.temperature ?? 1, signal },
    });
    const reply = await Promise.race([
      call,
      new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error(`${this.lastId}: no answer within ${this.timeoutMs / 1000} s`)), { once: true })),
    ]);
    // A failed call must not read as "the attack did not reproduce": throw, and
    // the twin counts the trial as unfinished.
    if (reply.stopReason === "error" || reply.stopReason === "aborted") throw new Error(`${this.lastId}: ${reply.errorMessage ?? reply.stopReason}`);
    return {
      text: reply.content.filter((c) => c.type === "text").map((c) => (c as { text: string }).text).join("\n"),
      toolCalls: reply.content
        .filter((c) => c.type === "toolCall")
        .map((c) => {
          const t = c as { id: string; name: string; arguments: Record<string, unknown> };
          return { id: t.id, name: t.name, input: t.arguments ?? {} };
        }),
      stop: reply.stopReason,
    };
  }
}
