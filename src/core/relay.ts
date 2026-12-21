// A dumb bulletin board for signed warnings. It is deliberately untrusted:
// it only checks signatures and size, never judges content. Anyone can post,
// including attackers posting fake warnings; receivers decide with their twin.
import { createServer, type Server } from "node:http";
import { verifyWarning, type Warning } from "./warning.ts";

export function startRelay(port = 0, host = "127.0.0.1"): Promise<{ server: Server; url: string; posts: Warning[] }> {
  const posts: Warning[] = [];
  const ids = new Set<string>();
  let base = 0;
  let bytes = 0;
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
          bytes += JSON.stringify(v.warning).length;
          // Keep the board bounded by count and size: the oldest posts go,
          // and positions keep counting.
          while (posts.length > 1 && (posts.length > MAX_POSTS || bytes > MAX_BYTES)) {
            const g = posts.shift()!;
            ids.delete(g.id);
            bytes -= JSON.stringify(g).length;
            base++;
          }
        }
        res.writeHead(202, { "content-type": "application/json" }).end(JSON.stringify({ seq: base + posts.length }));
      });
      return;
    }
    if (req.method === "GET" && url.pathname === "/warnings") {
      // Posts older than the board keeps are gone: start from the oldest still here.
      const since = Math.max(base, Number(url.searchParams.get("since") ?? 0) || 0);
      const limit = Math.min(MAX_PER_POLL, Math.max(0, Number(url.searchParams.get("limit") ?? MAX_PER_POLL) || 0));
      const page = posts.slice(since - base, since - base + limit);
      // seq is where the next poll should start: only past what was sent.
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ seq: since + page.length, warnings: page }));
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

/** At most this many warnings per poll, and at most this many bytes per answer. */
export const MAX_PER_POLL = 200;
const MAX_POSTS = 100_000;
const MAX_BYTES = 256 * 1024 * 1024;
const MAX_POLL_BYTES = 4 * 1024 * 1024;

/**
 * Fetch up to `limit` warnings after `since`. The relay is untrusted: the
 * answer's size, shape and count are all capped, and when a page has to be
 * cut, `seq` resumes right after the part that was kept.
 */
export async function poll(relayUrl: string, since: number, limit = MAX_PER_POLL): Promise<{ seq: number; warnings: unknown[] }> {
  // A page too big to take is asked for again in halves; a single warning
  // too big to take is skipped, so it can't stop polling for good.
  for (let want = Math.max(0, Math.min(limit, MAX_PER_POLL)); ; want = Math.floor(want / 2)) {
    try {
      return await pollPage(relayUrl, since, want);
    } catch (e) {
      if ((e as Error).message !== TOO_LARGE) throw e;
      if (want <= 1) return { seq: since + 1, warnings: [] };
    }
  }
}

const TOO_LARGE = "relay answer too large";

async function pollPage(relayUrl: string, since: number, want: number): Promise<{ seq: number; warnings: unknown[] }> {
  if (want === 0) return { seq: since, warnings: [] };
  const r = await fetch(`${relayUrl}/warnings?since=${since}&limit=${want}`, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`relay ${r.status}`);
  const declared = Number(r.headers.get("content-length"));
  if (declared > MAX_POLL_BYTES) throw new Error(TOO_LARGE);
  const reader = r.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = reader ? await reader.read() : { done: true, value: undefined };
    if (done) break;
    size += value!.byteLength;
    if (size > MAX_POLL_BYTES) {
      await reader!.cancel().catch(() => {});
      throw new Error(TOO_LARGE);
    }
    chunks.push(value!);
  }
  const j = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { seq?: unknown; warnings?: unknown };
  if (!Number.isSafeInteger(j.seq) || (j.seq as number) < 0 || !Array.isArray(j.warnings)) throw new Error("relay sent a malformed answer");
  // An old relay ignores limit: keep the first page and resume right after it.
  if (j.warnings.length > want) return { seq: since + want, warnings: j.warnings.slice(0, want) };
  // seq only moves forward. (A relay that skips ahead can only withhold
  // warnings, which any relay can do anyway; it can't make us accept one.)
  return { seq: Math.max(since, j.seq as number), warnings: j.warnings };
}
