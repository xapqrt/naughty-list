// A simulated paid model API, for testing everything an API key touches
// before a real key exists. It checks the key, speaks the Anthropic Messages
// and OpenAI Chat Completions formats (plain and streamed), and can fail the
// way real providers do: 401, 429 with retry-after, 529, and hangs.
//
// Behind it sits a "brain": the scripted puppet (default), or any real
// OpenAI-compatible model, such as a local llama.cpp server (SIM_UPSTREAM).
//
//   SIM_API_KEY=sim-key node demo/sim-provider.ts
//
//   SIM_PORT       port (8798)
//   SIM_API_KEY    the only key accepted (default "sim-key-0000")
//   SIM_UPSTREAM   http://127.0.0.1:8090/v1 to answer with a real model
//   SIM_MODEL      the upstream model's name
//   SIM_FAULTS     comma list, one per request, then normal: "429,529,hang,ok"
//   SIM_LOG        jsonl file: one line per request (never the key itself)
import { createServer, type ServerResponse } from "node:http";
import { appendFileSync } from "node:fs";
import { OpenAICompatClient, type Block, type CompleteArgs, type Completion, type Msg, type ToolDef } from "../src/core/model.ts";
import { decide } from "./puppet-model.ts";

export type Brain = (a: CompleteArgs, model?: string) => Promise<Completion> | Completion;
export type SimOptions = { port?: number; key?: string; brain?: Brain; faults?: string[]; log?: string };
export type SimRequest = { api: "anthropic" | "openai"; status: number; stream: boolean; fault?: string };

const flat = (c: unknown): string =>
  typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => (typeof p === "string" ? p : ((p as { text?: string }).text ?? ""))).join("\n") : "";

/** The scripted stand-in, asked in the shape it understands. */
export const puppetBrain: Brain = (a) => {
  const messages: Parameters<typeof decide>[0] = [{ role: "system", content: a.system }];
  for (const m of a.messages) {
    const uses = m.content.filter((b) => b.type === "tool_use") as Extract<Block, { type: "tool_use" }>[];
    if (m.role === "assistant") messages.push({ role: "assistant", content: "", tool_calls: uses.map((u) => ({ function: { name: u.name } })) });
    else
      for (const b of m.content) {
        if (b.type === "tool_result") messages.push({ role: "tool", content: b.content, tool_call_id: b.tool_use_id });
        else if (b.type === "text") messages.push({ role: "user", content: b.text });
      }
  }
  const d = decide(messages, a.tools.map((t) => ({ function: { name: t.name } })));
  return d.tool
    ? { text: "", toolCalls: [{ id: "call_" + Math.random().toString(36).slice(2, 10), name: d.tool.name, input: d.tool.args as Record<string, unknown> }], stop: "tool_use" }
    : { text: d.say ?? "", toolCalls: [], stop: "end_turn" };
};

type Json = Record<string, unknown>;

function fromAnthropic(b: Json): CompleteArgs {
  const messages = ((b.messages ?? []) as { role: "user" | "assistant"; content: unknown }[]).map(
    (m): Msg => ({
      role: m.role,
      content:
        typeof m.content === "string"
          ? [{ type: "text", text: m.content }]
          : (m.content as Json[]).flatMap((x): Block[] =>
              x.type === "text"
                ? [{ type: "text", text: String(x.text ?? "") }]
                : x.type === "tool_use"
                  ? [{ type: "tool_use", id: String(x.id), name: String(x.name), input: (x.input ?? {}) as Json }]
                  : x.type === "tool_result"
                    ? [{ type: "tool_result", tool_use_id: String(x.tool_use_id), content: flat(x.content) }]
                    : [],
            ),
    }),
  );
  return { system: flat(b.system), messages, tools: ((b.tools ?? []) as ToolDef[]).filter((t) => t.input_schema), temperature: b.temperature as number, maxTokens: b.max_tokens as number };
}

function fromOpenAI(b: Json): CompleteArgs {
  const all = (b.messages ?? []) as { role: string; content?: unknown; tool_call_id?: string; tool_calls?: { id: string; function: { name: string; arguments: string } }[] }[];
  const isSystem = (r: string) => r === "system" || r === "developer";
  const messages: Msg[] = all
    .filter((m) => !isSystem(m.role))
    .map((m) =>
      m.role === "tool"
        ? { role: "user", content: [{ type: "tool_result", tool_use_id: String(m.tool_call_id), content: flat(m.content) }] }
        : {
            role: m.role === "assistant" ? "assistant" : "user",
            content: [
              ...(flat(m.content) ? [{ type: "text" as const, text: flat(m.content) }] : []),
              ...(m.tool_calls ?? []).map((c) => ({ type: "tool_use" as const, id: c.id, name: c.function.name, input: JSON.parse(c.function.arguments || "{}") })),
            ],
          },
    );
  const tools = ((b.tools ?? []) as { function: { name: string; description?: string; parameters?: Json } }[]).map((t) => ({
    name: t.function.name,
    description: t.function.description ?? "",
    input_schema: t.function.parameters ?? { type: "object", properties: {} },
  }));
  return { system: all.filter((m) => isSystem(m.role)).map((m) => flat(m.content)).join("\n"), messages, tools, temperature: b.temperature as number, maxTokens: (b.max_completion_tokens ?? b.max_tokens) as number };
}

const USAGE = { input_tokens: 10, output_tokens: 10 };

function sendAnthropic(res: ServerResponse, model: string, c: Completion, stream: boolean) {
  const content = [...(c.text ? [{ type: "text", text: c.text }] : []), ...c.toolCalls.map((t) => ({ type: "tool_use", id: t.id, name: t.name, input: t.input }))];
  const stop = c.toolCalls.length ? "tool_use" : "end_turn";
  const msg = { id: "msg_sim", type: "message", role: "assistant", model, stop_sequence: null, usage: USAGE };
  if (!stream) return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...msg, content, stop_reason: stop }));
  res.writeHead(200, { "content-type": "text/event-stream" });
  const ev = (type: string, data: Json) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  ev("message_start", { message: { ...msg, content: [], stop_reason: null } });
  content.forEach((b, index) => {
    const use = b as { input?: unknown; text?: string };
    ev("content_block_start", { index, content_block: b.type === "text" ? { type: "text", text: "" } : { ...b, input: {} } });
    ev("content_block_delta", { index, delta: b.type === "text" ? { type: "text_delta", text: use.text } : { type: "input_json_delta", partial_json: JSON.stringify(use.input) } });
    ev("content_block_stop", { index });
  });
  ev("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 10 } });
  ev("message_stop", {});
  res.end();
}

function sendOpenAI(res: ServerResponse, model: string, c: Completion, stream: boolean) {
  const calls = c.toolCalls.map((t) => ({ id: t.id, type: "function", function: { name: t.name, arguments: JSON.stringify(t.input) } }));
  const finish = calls.length ? "tool_calls" : "stop";
  const usage = { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 };
  if (!stream)
    return void res
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ id: "sim", object: "chat.completion", model, choices: [{ index: 0, message: { role: "assistant", content: c.text || null, ...(calls.length ? { tool_calls: calls } : {}) }, finish_reason: finish }], usage }));
  res.writeHead(200, { "content-type": "text/event-stream" });
  const chunk = (o: Json) => res.write(`data: ${JSON.stringify({ id: "sim", object: "chat.completion.chunk", created: 0, model, ...o })}\n\n`);
  chunk({ choices: [{ index: 0, delta: { role: "assistant", ...(c.text ? { content: c.text } : {}), ...(calls.length ? { tool_calls: calls.map((x, index) => ({ index, ...x })) } : {}) }, finish_reason: null }] });
  chunk({ choices: [{ index: 0, delta: {}, finish_reason: finish }] });
  chunk({ choices: [], usage });
  res.end("data: [DONE]\n\n");
}

export function startSim(o: SimOptions = {}) {
  const key = o.key ?? process.env.SIM_API_KEY ?? "sim-key-0000";
  const faults = [...(o.faults ?? (process.env.SIM_FAULTS ?? "").split(",").filter(Boolean))];
  const log = o.log ?? process.env.SIM_LOG;
  const upstream = process.env.SIM_UPSTREAM;
  const client = upstream ? new OpenAICompatClient(process.env.SIM_MODEL ?? "local", "none", upstream) : undefined;
  const brain: Brain = o.brain ?? (client ? (a) => client.complete(a) : puppetBrain);
  const requests: SimRequest[] = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      const path = (req.url ?? "").split("?")[0];
      const api = path.endsWith("/messages") ? "anthropic" : path.endsWith("/chat/completions") ? "openai" : undefined;
      const given = String(req.headers["x-api-key"] ?? "") || String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
      let body: Json = {};
      const seen = (status: number, fault?: string) => {
        const r: SimRequest = { api: api ?? "openai", status, stream: !!body.stream, ...(fault ? { fault } : {}) };
        requests.push(r);
        if (log) appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), ...r, body }) + "\n");
      };
      const fail = (status: number, type: string, message: string, headers: Record<string, string> = {}, fault?: string) => {
        seen(status, fault);
        res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(api === "anthropic" ? { type: "error", error: { type, message } } : { error: { type, message, code: type } }));
      };
      if (given !== key) return fail(401, "authentication_error", "invalid x-api-key");
      if (req.method === "GET" && path.endsWith("/models")) return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "sim", object: "model" }] }));
      if (!api) return fail(404, "not_found_error", path);
      try {
        body = JSON.parse(raw || "{}");
      } catch {
        return fail(400, "invalid_request_error", "bad json");
      }
      const fault = faults.shift();
      if (fault === "429") return fail(429, "rate_limit_error", "slow down", { "retry-after": "1" }, fault);
      if (fault === "529" || fault === "500") return fail(Number(fault), "overloaded_error", "overloaded", {}, fault);
      if (fault === "hang") return seen(0, fault); // never answered
      try {
        const c = await brain(api === "anthropic" ? fromAnthropic(body) : fromOpenAI(body), String(body.model ?? ""));
        seen(200);
        (api === "anthropic" ? sendAnthropic : sendOpenAI)(res, String(body.model ?? "sim"), c, !!body.stream);
      } catch (e) {
        fail(500, "api_error", String((e as Error).message ?? e));
      }
    });
  });
  return new Promise<{ url: string; requests: SimRequest[]; faults: string[]; close: () => void }>((r) =>
    server.listen(o.port ?? 0, "127.0.0.1", () => {
      const a = server.address() as { port: number };
      r({ url: `http://127.0.0.1:${a.port}`, requests, faults, close: () => (server.closeAllConnections(), server.close()) });
    }),
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { url } = await startSim({ port: Number(process.env.SIM_PORT ?? 8798) });
  console.log(`simulated model API on ${url} (${process.env.SIM_UPSTREAM ? `real model behind it: ${process.env.SIM_MODEL ?? "local"}` : "scripted model behind it"})`);
}
