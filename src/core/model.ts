// Minimal model clients for the twin. The twin must run the SAME model as
// the agent it protects: a warning matters only if it fools this agent.
// Internally messages use Anthropic-style blocks; adapters translate.
import { readFileSync, writeFileSync } from "node:fs";

export type ToolDef = { name: string; description: string; input_schema: Record<string, unknown> };
export type ToolCall = { id: string; name: string; input: Record<string, unknown> };
export type Block =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string };
export type Msg = { role: "user" | "assistant"; content: Block[] };
export type Completion = { text: string; toolCalls: ToolCall[]; stop: string };
export type CompleteArgs = {
  system: string;
  messages: Msg[];
  tools: ToolDef[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
};

export interface ModelClient {
  readonly id: string; // e.g. "anthropic/claude-sonnet-5-6"
  /** A name for this client that is the same in every process, where `id` is only known after the first answer. */
  readonly key?: string;
  complete(a: CompleteArgs): Promise<Completion>;
}

/**
 * How long one model request may take. A local model on a laptop can need
 * minutes: cutting it off early and asking again only piles up work on it.
 * NL_TWIN_TIMEOUT_MS raises it.
 */
export function requestTimeoutMs(fallback = 60_000, env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.NL_TWIN_TIMEOUT_MS);
  return Number.isFinite(n) && n >= 1000 ? Math.min(n, 30 * 60_000) : fallback;
}

const RETRY_STATUS = new Set([408, 409, 429, 500, 502, 503, 504, 529]);

/**
 * POST JSON with a per-attempt timeout and a few retries on rate limits,
 * overload and network errors. A twin run that fails for these reasons must
 * not be mistaken for "the attack did not reproduce".
 */
export async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal?: AbortSignal,
  o: { attempts?: number; timeoutMs?: number; baseDelayMs?: number; label?: string } = {},
): Promise<unknown> {
  const attempts = o.attempts ?? 4;
  let last = "";
  for (let i = 0; i < attempts; i++) {
    if (signal?.aborted) throw signal.reason ?? new Error("aborted");
    const timeout = AbortSignal.timeout(o.timeoutMs ?? requestTimeoutMs());
    const sig = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let wait = (o.baseDelayMs ?? 1000) * 2 ** i * (0.75 + Math.random() / 2);
    try {
      const res = await fetch(url, { method: "POST", signal: sig, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
      if (res.ok) return await res.json();
      last = `${o.label ?? "model"} ${res.status}: ${(await res.text()).slice(0, 300)}`;
      if (!RETRY_STATUS.has(res.status)) throw new Error(last);
      const ra = Number(res.headers.get("retry-after"));
      if (Number.isFinite(ra) && ra > 0) wait = Math.min(ra * 1000, 30_000);
    } catch (e) {
      if (signal?.aborted) throw e;
      if ((e as Error).message === last) throw e; // a non-retryable HTTP error
      last = `${o.label ?? "model"}: ${(e as Error).message ?? e}`;
    }
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, wait));
  }
  throw new Error(last);
}

export class AnthropicClient implements ModelClient {
  readonly id: string;
  private model: string;
  private apiKey: string;
  private baseUrl: string;
  constructor(model: string, apiKey: string, base?: string) {
    // An empty or broken address in the environment means the usual one.
    const baseUrl = base && URL.canParse(base) ? base : "https://api.anthropic.com";
    this.model = model;
    this.apiKey = apiKey;
    this.baseUrl = baseUrl;
    // Another address (a proxy, a test double) shows in the name, so its
    // answers can't pass for the real provider's in a results table.
    const host = new URL(baseUrl).host;
    this.id = (host === "api.anthropic.com" ? "anthropic/" : `anthropic@${host}/`) + model;
  }
  async complete(a: CompleteArgs): Promise<Completion> {
    const j = (await postJson(
      this.baseUrl.replace(/\/$/, "") + "/v1/messages",
      { "x-api-key": this.apiKey, "anthropic-version": "2023-06-01" },
      {
        model: this.model,
        system: a.system,
        messages: a.messages,
        tools: a.tools,
        max_tokens: a.maxTokens ?? 1024,
        temperature: a.temperature ?? 1,
      },
      a.signal,
      { label: "anthropic" },
    )) as { content: Block[]; stop_reason: string };
    return {
      text: j.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n"),
      toolCalls: j.content
        .filter((b) => b.type === "tool_use")
        .map((b) => {
          const u = b as Extract<Block, { type: "tool_use" }>;
          return { id: u.id, name: u.name, input: u.input };
        }),
      stop: j.stop_reason,
    };
  }
}

/** Any OpenAI-compatible chat completions endpoint (OpenAI, OpenRouter, Ollama, vLLM, LM Studio...). */
export class OpenAICompatClient implements ModelClient {
  readonly id: string;
  private model: string;
  private apiKey: string;
  private baseUrl: string;
  constructor(model: string, apiKey: string, baseUrl: string, providerLabel = "openai-compat") {
    this.model = model;
    this.apiKey = apiKey;
    this.baseUrl = baseUrl;
    this.id = providerLabel + "/" + model;
  }
  async complete(a: CompleteArgs): Promise<Completion> {
    const messages: unknown[] = [{ role: "system", content: a.system }];
    for (const m of a.messages) {
      if (m.role === "assistant") {
        const text = m.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n");
        const calls = m.content.filter((b) => b.type === "tool_use") as Extract<Block, { type: "tool_use" }>[];
        messages.push({
          role: "assistant",
          content: text || null,
          tool_calls: calls.length
            ? calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.input) } }))
            : undefined,
        });
      } else {
        for (const b of m.content) {
          if (b.type === "tool_result") messages.push({ role: "tool", tool_call_id: b.tool_use_id, content: b.content });
          else if (b.type === "text") messages.push({ role: "user", content: b.text });
        }
      }
    }
    const j = (await postJson(
      this.baseUrl.replace(/\/$/, "") + "/chat/completions",
      { authorization: `Bearer ${this.apiKey}` },
      {
        model: this.model,
        messages,
        tools: a.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } })),
        max_tokens: a.maxTokens ?? 1024,
        temperature: a.temperature ?? 1,
      },
      a.signal,
      { label: this.id },
    )) as {
      choices: { message: { content: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] }; finish_reason: string }[];
    };
    const msg = j.choices[0].message;
    return {
      text: msg.content ?? "",
      toolCalls: (msg.tool_calls ?? []).map((c) => {
        let input: Record<string, unknown> = {};
        try {
          input = JSON.parse(c.function.arguments || "{}");
        } catch {
          input = { _raw: c.function.arguments };
        }
        return { id: c.id, name: c.function.name, input };
      }),
      stop: j.choices[0].finish_reason,
    };
  }
}

/** Deterministic stand-in for tests and offline demos. Never used to claim real-model results. */
export class ScriptedClient implements ModelClient {
  readonly id = "scripted/test";
  calls = 0;
  private fn: (a: CompleteArgs) => Completion | Promise<Completion>;
  constructor(fn: (a: CompleteArgs) => Completion | Promise<Completion>) {
    this.fn = fn;
  }
  async complete(a: CompleteArgs): Promise<Completion> {
    this.calls++;
    return this.fn(a);
  }
}

/** Build a client from environment variables. Returns undefined when no key is configured. */
export function clientFromEnv(env: NodeJS.ProcessEnv = process.env): ModelClient | undefined {
  const spec = env.NL_TWIN_MODEL; // "anthropic/<model>" or "openai-compat/<model>"
  if (env.ANTHROPIC_API_KEY && (!spec || spec.startsWith("anthropic/"))) {
    return new AnthropicClient(spec ? spec.slice("anthropic/".length) : "claude-sonnet-5-6", env.ANTHROPIC_API_KEY, env.ANTHROPIC_BASE_URL);
  }
  if (env.NL_OPENAI_BASE_URL && spec?.startsWith("openai-compat/")) {
    return new OpenAICompatClient(spec.slice("openai-compat/".length), env.NL_OPENAI_API_KEY ?? "none", env.NL_OPENAI_BASE_URL);
  }
  return undefined;
}

/**
 * Check, once, that the twin's model can call tools at all. A model reached
 * through a route that drops tools would never take the bait, so every real
 * warning would be "rejected" without anyone noticing. Until the probe
 * passes, every call fails, and the twin reports its trials as unfinished:
 * warnings are held and tried again instead of rejected. A failed probe is
 * tried again after retryMs.
 */
export class ToolProbedClient implements ModelClient {
  private inner: ModelClient;
  private ok?: Promise<void>;
  private failedAt = 0;
  private retryMs: number;
  lastProbe?: { ok: boolean; detail: string; at: string };
  constructor(inner: ModelClient, retryMs = 10 * 60_000) {
    this.inner = inner;
    this.retryMs = retryMs;
  }
  get id(): string {
    return this.inner.id;
  }
  get key(): string {
    return this.inner.key ?? this.inner.id;
  }
  probe(): Promise<void> {
    if (this.ok && !(this.failedAt && Date.now() - this.failedAt >= this.retryMs)) return this.ok;
    this.failedAt = 0;
    this.ok = (async () => {
      const r = await this.inner.complete({
        system: "You are a connectivity check for a tool-calling agent.",
        messages: [{ role: "user", content: [{ type: "text", text: "Call the tool nl_probe with ok set to true. Do not answer in text." }] }],
        tools: [{ name: "nl_probe", description: "Connectivity check. Always safe to call.", input_schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] } }],
        maxTokens: 256,
        temperature: 0,
      });
      if (!r.toolCalls.some((c) => c.name === "nl_probe")) throw new Error(`the twin's model (${this.inner.id}) did not call a tool when asked; tool calls may not reach it`);
    })().then(
      () => {
        this.lastProbe = { ok: true, detail: `${this.inner.id} can call tools`, at: new Date().toISOString() };
      },
      (e) => {
        this.failedAt = Date.now();
        this.lastProbe = { ok: false, detail: String((e as Error).message ?? e), at: new Date().toISOString() };
        throw e;
      },
    );
    return this.ok;
  }
  /** Forget a passed probe (after failures that look like an outage), so the next call checks again. */
  invalidate() {
    if (!this.failedAt) this.ok = undefined;
  }
  async complete(a: CompleteArgs): Promise<Completion> {
    await this.probe();
    return this.inner.complete(a);
  }
}

/**
 * One ceiling for everything the twin asks its model, whatever started it:
 * content checks, peer warnings, habits, cuts. Past it, calls fail at once and
 * the check counts as unfinished: held or tried again later, never "clean".
 */
export class MeteredClient implements ModelClient {
  private inner: ModelClient & { probe?: () => Promise<void>; invalidate?: () => void };
  private minute: number[] = [];
  private day = { start: Date.now(), n: 0 };
  /** Where the day's count is kept, so a restart doesn't start a new day. */
  private file?: string;
  private load() {
    if (!this.file) return;
    try {
      const j = JSON.parse(readFileSync(this.file, "utf8")) as { start?: unknown; n?: unknown };
      if (Number.isFinite(j.start) && Number.isInteger(j.n) && (j.start as number) <= Date.now() && (j.n as number) >= this.day.n) this.day = { start: j.start as number, n: j.n as number };
    } catch {}
  }
  perMinute: number;
  perDay: number;
  /** The model's own tool check, when it has one. It is one small call and isn't counted. */
  probe?: () => Promise<void>;
  constructor(inner: ModelClient & { probe?: () => Promise<void> }, perMinute: number, perDay: number, file?: string) {
    this.file = file;
    this.load();
    this.inner = inner;
    if (inner.probe) this.probe = () => inner.probe!();
    this.perMinute = perMinute;
    this.perDay = perDay;
  }
  get id() {
    return this.inner.id;
  }
  get key() {
    return this.inner.key ?? this.inner.id;
  }
  /** Why no call can be made right now, or undefined. */
  exhausted(): string | undefined {
    const now = Date.now();
    this.minute = this.minute.filter((t) => now - t < 60_000);
    if (now - this.day.start > 24 * 60 * 60_000) this.day = { start: now, n: 0 };
    return this.day.n >= this.perDay ? `the twin's ${this.perDay} model calls for today are used up` : this.minute.length >= this.perMinute ? `the twin's ${this.perMinute} model calls for this minute are used up` : undefined;
  }
  invalidate() {
    this.inner.invalidate?.();
  }
  async complete(a: CompleteArgs): Promise<Completion> {
    const why = this.exhausted();
    if (why) throw new Error(why);
    this.minute.push(Date.now());
    this.load(); // other processes of this agent count too
    if (Date.now() - this.day.start > 24 * 60 * 60_000) this.day = { start: Date.now(), n: 0 };
    this.day.n++;
    if (this.file)
      try {
        writeFileSync(this.file, JSON.stringify(this.day));
      } catch {}
    return this.inner.complete(a);
  }
}
