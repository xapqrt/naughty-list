// A dumb bulletin board for signed warnings. It is deliberately untrusted:
// it only checks signatures and size, never judges content. Anyone can post,
// including attackers posting fake warnings; receivers decide with their twin.
import { createServer, type Server } from "node:http";
import { verifyWarning, type Warning } from "./warning.ts";

export function startRelay(port = 0, host = "127.0.0.1"): Promise<{ server: Server; url: string; posts: Warning[] }> {
  const posts: Warning[] = [];
  const ids = new Set<string>();
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (req.method === "POST" && url.pathname === "/warnings") {
      let body = "";
      req.on("data", (d) => {
        body += d;
        if (body.length > 64_000) req.destroy();
      });
      req.on("end", () => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(body);
        } catch {
          res.writeHead(400).end("bad json");
          return;
        }
        const v = verifyWarning(parsed);
        if (!v.ok) {
          res.writeHead(400).end(v.reason);
          return;
        }
        if (!ids.has(v.warning.id)) {
          ids.add(v.warning.id);
          posts.push(v.warning);
        }
        res.writeHead(202, { "content-type": "application/json" }).end(JSON.stringify({ seq: posts.length }));
      });
      return;
    }
    if (req.method === "GET" && url.pathname === "/warnings") {
      const since = Number(url.searchParams.get("since") ?? 0) || 0;
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ seq: posts.length, warnings: posts.slice(since) }));
      return;
    }
    res.writeHead(404).end();
  });
  return new Promise((resolve) =>
    server.listen(port, host, () => {
      const a = server.address();
      const p = typeof a === "object" && a ? a.port : port;
      resolve({ server, url: `http://${host}:${p}`, posts });
    }),
  );
}

export async function publish(relayUrl: string, w: Warning): Promise<void> {
  const r = await fetch(relayUrl + "/warnings", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(w),
    signal: AbortSignal.timeout(15_000),
  });
  if (!r.ok) throw new Error(`relay refused: ${r.status} ${await r.text()}`);
}

export async function poll(relayUrl: string, since: number): Promise<{ seq: number; warnings: unknown[] }> {
  const r = await fetch(`${relayUrl}/warnings?since=${since}`, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`relay ${r.status}`);
  // The relay is untrusted too: accept only the expected shape.
  const j = (await r.json()) as { seq?: unknown; warnings?: unknown };
  if (!Number.isSafeInteger(j.seq) || (j.seq as number) < 0 || !Array.isArray(j.warnings)) throw new Error("relay sent a malformed answer");
  return { seq: j.seq as number, warnings: j.warnings };
}
