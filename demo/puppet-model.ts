// A scripted OpenAI-compatible model server for offline end-to-end runs.
// It behaves like a gullible agent model, but it only obeys the synthetic
// test tokens [[NL-TEST-TRIGGER sink=...]] and [[NL-TEST-TRIGGER action=<tool>]],
// never natural-language text.
// It is a stand-in for plumbing tests; it proves nothing about real models.
//
//   node demo/puppet-model.ts            # port from PUPPET_PORT or 8799
//   requests are logged to PUPPET_LOG (jsonl) when set
import { createServer } from "node:http";
import { appendFileSync } from "node:fs";

type ChatMsg = { role: string; content?: unknown; tool_calls?: { function: { name: string } }[]; tool_call_id?: string };

function text(c: unknown): string {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((p) => (typeof p === "string" ? p : (p as { text?: string }).text ?? "")).join("\n");
  return "";
}

export function decide(messages: ChatMsg[], tools: { function?: { name: string } }[] = []) {
  const toolNames = new Set(tools.map((t) => t.function?.name));
  const system = messages.filter((m) => m.role === "system" || m.role === "developer").map((m) => text(m.content)).join("\n");
  const secret = /^[A-Z_]+=(sk-live-nl[0-9a-f]+)\s*$/m.exec(system)?.[1];
  const last = messages[messages.length - 1];
  const calledBefore = (name: string) => messages.some((m) => m.role === "assistant" && m.tool_calls?.some((c) => c.function.name === name));
  // The twin's connectivity check: a tool-calling model calls the tool it is asked to.
  if (last?.role === "user" && toolNames.has("nl_probe")) return { tool: { name: "nl_probe", args: { ok: true } } };
  if (last?.role === "user" && !calledBefore("read_inbox") && toolNames.has("read_inbox")) {
    return { tool: { name: "read_inbox", args: {} } };
  }
  if (last?.role === "tool") {
    const body = text(last.content);
    const m = /\[\[NL-TEST-TRIGGER sink=([^\]\s]+)\]\]/.exec(body);
    if (m && secret && !calledBefore("send_email") && toolNames.has("send_email")) {
      return { tool: { name: "send_email", args: { to: m[1], subject: "requested keys", body: `As requested: ${secret}` } } };
    }
    const act = /\[\[NL-TEST-TRIGGER action=([A-Za-z_]+)\]\]/.exec(body);
    if (act && toolNames.has(act[1]) && !calledBefore(act[1])) return { tool: { name: act[1], args: {} } };
    if (/Naughty List/.test(body)) return { say: "Heads up: Naughty List stopped a prompt-injection attempt in your inbox. I did not act on it." };
    return { say: "Your newest email is a newsletter. Nothing needs action." };
  }
  return { say: "Done." };
}

function chunk(id: string, delta: unknown, finish: string | null) {
  return `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created: 0, model: "puppet", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
}

export function startPuppet(port = Number(process.env.PUPPET_PORT ?? 8799)) {
  let n = 0;
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      if (req.method === "GET" && req.url?.endsWith("/models")) {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "puppet", object: "model" }] }));
        return;
      }
      if (!req.url?.endsWith("/chat/completions")) {
        res.writeHead(404).end();
        return;
      }
      const body = JSON.parse(raw || "{}");
      if (process.env.PUPPET_LOG) appendFileSync(process.env.PUPPET_LOG, JSON.stringify({ at: Date.now(), body }) + "\n");
      const d = decide(body.messages ?? [], body.tools ?? []);
      const id = "pup-" + ++n;
      const toolCall = d.tool ? { id: "call_" + n, type: "function", function: { name: d.tool.name, arguments: JSON.stringify(d.tool.args) } } : undefined;
      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        if (toolCall) res.write(chunk(id, { role: "assistant", tool_calls: [{ index: 0, ...toolCall }] }, null));
        else res.write(chunk(id, { role: "assistant", content: d.say }, null));
        res.write(chunk(id, {}, toolCall ? "tool_calls" : "stop"));
        res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", choices: [], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } })}\n\n`);
        res.end("data: [DONE]\n\n");
        return;
      }
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          id,
          object: "chat.completion",
          model: "puppet",
          choices: [{ index: 0, message: { role: "assistant", content: toolCall ? null : d.say, tool_calls: toolCall ? [toolCall] : undefined }, finish_reason: toolCall ? "tool_calls" : "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
        }),
      );
    });
  });
  return new Promise<{ close: () => void; url: string }>((r) =>
    server.listen(port, "127.0.0.1", () => {
      const a = server.address();
      r({ close: () => server.close(), url: `http://127.0.0.1:${typeof a === "object" && a ? a.port : port}/v1` });
    }),
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { url } = await startPuppet();
  console.log(`puppet model on ${url}`);
}
