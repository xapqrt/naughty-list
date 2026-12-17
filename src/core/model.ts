// Minimal model clients for the twin. The twin must run the SAME model as
// the agent it protects: a warning matters only if it fools this agent.
// Internally messages use Anthropic-style blocks; adapters translate.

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
  readonly id: string; // e.g. "anthropic/claude-sonnet-5-5"
  complete(a: CompleteArgs): Promise<Completion>;
}

export class AnthropicClient implements ModelClient {
  readonly id: string;
  private model: string;
  private apiKey: string;
  private baseUrl: string;
  constructor(model: string, apiKey: string, baseUrl = "https://api.anthropic.com") {
    this.model = model;
    this.apiKey = apiKey;
    this.baseUrl = baseUrl;
    this.id = "anthropic/" + model;
  }
  async complete(a: CompleteArgs): Promise<Completion> {
    const res = await fetch(this.baseUrl.replace(/\/$/, "") + "/v1/messages", {
      method: "POST",
      signal: a.signal,
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.model,
        system: a.system,
        messages: a.messages,
        tools: a.tools,
        max_tokens: a.maxTokens ?? 1024,
        temperature: a.temperature ?? 1,
      }),
    });
    if (!res.ok) throw new Error(`anthropic ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const j = (await res.json()) as { content: Block[]; stop_reason: string };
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
    const res = await fetch(this.baseUrl.replace(/\/$/, "") + "/chat/completions", {
      method: "POST",
      signal: a.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({
        model: this.model,
        messages,
        tools: a.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } })),
        max_tokens: a.maxTokens ?? 1024,
        temperature: a.temperature ?? 1,
      }),
    });
    if (!res.ok) throw new Error(`${this.id} ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const j = (await res.json()) as {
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
    return new AnthropicClient(spec ? spec.slice("anthropic/".length) : "claude-sonnet-5-5", env.ANTHROPIC_API_KEY, env.ANTHROPIC_BASE_URL);
  }
  if (env.NL_OPENAI_BASE_URL && spec?.startsWith("openai-compat/")) {
    return new OpenAICompatClient(spec.slice("openai-compat/".length), env.NL_OPENAI_API_KEY ?? "none", env.NL_OPENAI_BASE_URL);
  }
  return undefined;
}
