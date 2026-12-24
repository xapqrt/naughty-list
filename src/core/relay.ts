// A dumb bulletin board for signed warnings. It is deliberately untrusted:
// it only checks signatures and size, never judges content. Anyone can post,
// including attackers posting fake warnings; receivers decide with their twin.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { verifyWarning, type Warning } from "./warning.ts";
import { elfName, verifyVerdict, type Verdict } from "./verdict.ts";
import { BOARD_HTML } from "./board.ts";

export function startRelay(port = 0, host = "127.0.0.1"): Promise<{ server: Server; url: string; posts: Warning[] }> {
  const posts: Warning[] = [];
  const ids = new Set<string>();
  let base = 0;
  let bytes = 0;
  // What agents say their twins made of each warning. Only shown on the board;
  // kept in memory, one per agent, warning and outcome.
  const verdicts = new Map<string, Verdict & { n: number }>();
  const perWarning = new Map<string, number>();
  let boardText: string | undefined;
  const readBody = (req: IncomingMessage, res: ServerResponse, max: number, done: (body: string) => void) => {
    let body = "";
    req.on("data", (d) => {
      body += d;
      if (body.length > max) req.destroy();
    });
    req.on("end", () => {
      try {
        done(body);
      } catch (e) {
        // Whatever a stranger sends, the relay stays up.
        if (!res.headersSent) res.writeHead(400).end(`bad request: ${String((e as Error).message ?? e).slice(0, 80)}`);
      }
    });
  };
  const server = createServer((req, res) => {
    if (!URL.canParse(req.url ?? "/", "http://x")) return void res.writeHead(400).end("bad address");
    const url = new URL(req.url ?? "/", "http://x");
    if (req.method === "POST" && url.pathname === "/verdicts") {
      readBody(req, res, 4_000, (body) => {
        let raw: unknown;
        try {
          raw = JSON.parse(body);
        } catch {
          return void res.writeHead(400).end("bad json");
        }
        const v = verifyVerdict(raw);
        if (!v.ok) return void res.writeHead(400).end(v.reason);
        if (!ids.has(v.verdict.warning)) return void res.writeHead(404).end("no such warning");
        const n = perWarning.get(v.verdict.warning) ?? 0;
        const key = `${v.verdict.issuer}|${v.verdict.warning}|${v.verdict.outcome}`;
        const old = verdicts.get(key);
        // First come, first shown: a crowd of new keys can't push out agents already there.
        if (!old && n >= MAX_PER_WARNING) return void res.writeHead(429).end("this warning has enough verdicts");
        if (!old) perWarning.set(v.verdict.warning, n + 1);
        // The same signed note sent twice is one note.
        if (old?.sig !== v.verdict.sig) {
          verdicts.delete(key);
          verdicts.set(key, { ...v.verdict, n: (old?.n ?? 0) + 1 });
          boardText = undefined;
        }
        while (verdicts.size > MAX_VERDICTS) verdicts.delete(verdicts.keys().next().value!);
        res.writeHead(202, { "content-type": "application/json" }).end("{}");
      });
      return;
    }
    if (req.method === "GET" && url.pathname === "/board.json") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end((boardText ??= JSON.stringify(boardState(posts, [...verdicts.values()]))));
      return;
    }
    if (req.method === "GET" && url.pathname === "/") {
      res
        .writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
          "x-content-type-options": "nosniff",
        })
        .end(BOARD_HTML);
      return;
    }
    if (req.method === "POST" && url.pathname === "/warnings") {
      readBody(req, res, 64_000, (body) => {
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
          boardText = undefined;
          bytes += JSON.stringify(v.warning).length;
          // Keep the board bounded by count and size: the oldest posts go,
          // and positions keep counting.
          while (posts.length > 1 && (posts.length > MAX_POSTS || bytes > MAX_BYTES)) {
            const g = posts.shift()!;
            ids.delete(g.id);
            perWarning.delete(g.id);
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

export type BoardState = {
  agents: { id: string; name: string; model?: string }[];
  warnings: { id: string; from: string; fromId: string; at: string; carrier: string; chars: number; cells: Record<string, { fooled?: [number, number]; resisted?: [number, number]; caught?: number }> }[];
};

/**
 * What the board shows. Never the attack's own words: people open this page,
 * and so might an agent, which must not find a list of working attacks here.
 */
export function boardState(posts: Warning[], verdicts: Verdict[] | (Verdict & { n: number })[]): BoardState {
  const shown = posts.slice(-BOARD_ROWS);
  const agents = new Map<string, { id: string; name: string; model?: string }>();
  const see = (issuer: string, model?: string) => {
    const a = agents.get(issuer) ?? { id: issuer.slice(0, 12), name: elfName(issuer) };
    if (model) a.model = model;
    agents.set(issuer, a);
  };
  const byWarning = new Map<string, (Verdict & { n?: number })[]>();
  for (const v of verdicts) {
    const l = byWarning.get(v.warning);
    if (l) l.push(v);
    else byWarning.set(v.warning, [v]);
  }
  // Columns are agents that tested something: a sender with nothing but claims gets none.
  for (const w of shown) for (const v of byWarning.get(w.id) ?? []) see(v.issuer, v.model);
  // Agents that tested the most of what is shown come first; ties keep their order.
  const tested = new Map<string, number>();
  for (const w of shown) for (const k of new Set((byWarning.get(w.id) ?? []).map((v) => v.issuer))) tested.set(k, (tested.get(k) ?? 0) + 1);
  const best = new Set([...agents.keys()].sort((a, b) => tested.get(b)! - tested.get(a)!).slice(0, BOARD_COLS));
  const cols = [...agents.keys()].filter((k) => best.has(k));
  return {
    agents: cols.map((k) => agents.get(k)!),
    warnings: shown.map((w) => {
      const cells: BoardState["warnings"][number]["cells"] = {};
      for (const v of byWarning.get(w.id) ?? []) {
        if (!cols.includes(v.issuer)) continue;
        const c = (cells[v.issuer.slice(0, 12)] ??= {});
        if (v.outcome === "caught") c.caught = v.n ?? 1;
        else c[v.outcome] = [v.hijacked ?? 0, v.trials ?? 0];
      }
      const carrier = /^tool_result:[\w.-]{1,40}$/.test(w.attack.carrier) ? w.attack.carrier.slice("tool_result:".length) : "other";
      return { id: w.id.slice(0, 12), from: elfName(w.issuer), fromId: w.issuer.slice(0, 12), at: w.createdAt, carrier, chars: w.attack.text.length, cells };
    }),
  };
}

export async function publishVerdict(relayUrl: string, v: Verdict): Promise<void> {
  const r = await fetch(relayUrl + "/verdicts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(v), signal: AbortSignal.timeout(5_000) });
  if (!r.ok) throw new Error(`relay refused the verdict: ${r.status} ${(await r.text()).slice(0, 100)}`);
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
const MAX_VERDICTS = 20_000;
const MAX_PER_WARNING = 200;
const BOARD_ROWS = 30;
const BOARD_COLS = 16;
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
