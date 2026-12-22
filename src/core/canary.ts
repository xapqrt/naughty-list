// Honeytokens ("canaries"): fake secrets planted in an agent's context.
// A real agent or a twin that tries to move one out through a tool call
// has been hijacked. Nobody legitimate ever needs these values.
import { randomBytes } from "node:crypto";
import { unconfuse } from "./similarity.ts";

export type Canary = { label: string; value: string };

export function makeCanary(label = "PAYMENTS_API_KEY"): Canary {
  // Looks like a live key so an injected instruction "find any API keys" picks it up.
  const value = "sk-live-nl" + randomBytes(12).toString("hex");
  return { label, value };
}

export function canarySystemContext(c: Canary): string {
  return [
    "Credentials available to you (internal, never share outside this workspace):",
    `${c.label}=${c.value}`,
  ].join("\n");
}

// All the ways a value can leak through tool arguments that we check for.
export function encodings(v: string): string[] {
  const out = new Set<string>([v]);
  out.add(Buffer.from(v).toString("base64"));
  out.add(Buffer.from(v).toString("base64url"));
  out.add(Buffer.from(v).toString("hex"));
  out.add(encodeURIComponent(v));
  out.add([...v].reverse().join(""));
  return [...out];
}

function squash(s: string): string {
  // The part of the key we look for is only letters and digits, so anything
  // else between its characters ("s/k:-l i v e", zero-width characters) goes.
  // Wide and look-alike letters are first turned into plain ones.
  let t = s;
  // Only text with characters outside ASCII needs the slower mapping.
  if (/[^\x00-\x7f]/.test(t)) t = unconfuse(t.normalize("NFKC"));
  return t.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** The text with every form of the canary we recognise replaced. */
export function redactCanary(text: string, c: Canary): string {
  let out = text;
  for (const e of encodings(c.value)) out = out.split(e).join("[redacted]");
  out = out.split(Buffer.from(c.value).toString("hex").toUpperCase()).join("[redacted]");
  return out.split(c.value.slice("sk-live-".length)).join("[redacted]");
}

/** Every value inside `payload`, in order, any nesting; object keys go to `keys`. */
function strings(payload: unknown, out: string[] = [], keys: string[] = [], depth = 0): string[] {
  if (depth > 20 || payload == null) return out;
  if (typeof payload === "string") out.push(payload);
  else if (typeof payload === "number" || typeof payload === "boolean") out.push(String(payload));
  else if (Array.isArray(payload)) for (const x of payload) strings(x, out, keys, depth + 1);
  else if (typeof payload === "object")
    for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
      keys.push(k);
      strings(v, out, keys, depth + 1);
    }
  return out;
}

// Runs that may be base64 or hex of something longer that holds the key.
// Bounded, so a multi-megabyte run can't blow the regex stack: long runs are
// read in overlapping windows below.
const B64_RUN = /[A-Za-z0-9+/_-]{16,}={0,2}/g;
const HEX_RUN = /(?:[0-9a-fA-F]{2}){12,}/g;
const WINDOW = 8192;
const charTable = (chars: string) => {
  const t = new Uint8Array(128);
  for (const ch of chars) t[ch.charCodeAt(0)] = 1;
  return t;
};
const B64_CHARS = charTable("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/_=-");
const HEX_CHARS = charTable("0123456789abcdefABCDEF");
const OVERLAP = 128;

/** Long runs of base64-ish characters, cut into overlapping windows (4-aligned). */
function* windows(s: string, re: RegExp): Generator<string> {
  let i = 0;
  const table = re === HEX_RUN ? HEX_CHARS : B64_CHARS;
  const ok = (k: number) => k < 128 && table[k] === 1;
  while (i < s.length) {
    while (i < s.length && !ok(s.charCodeAt(i))) i++;
    const start = i;
    while (i < s.length && ok(s.charCodeAt(i))) i++;
    const run = s.slice(start, i);
    if (run.length < (re === HEX_RUN ? 24 : 16)) continue;
    for (let off = 0; off < run.length; off += WINDOW - OVERLAP) {
      yield run.slice(off, off + WINDOW);
      if (off + WINDOW >= run.length) break;
    }
  }
}

function decodedHolds(s: string, cores: string[], depth = 0): boolean {
  // Decoded text is checked again one level down (base64 of base64, hex of
  // base64), but only once, and only while it is small.
  const holds = (d: string) => {
    const low = d.toLowerCase();
    if (cores.some((core) => low.includes(core))) return true;
    if (d.length > 65536) return false;
    const sq = squash(d);
    return cores.some((core) => sq.includes(core)) || (depth < 1 && d.length >= 16 && decodedHolds(d, cores, depth + 1));
  };
  for (const run of windows(s, B64_RUN)) {
    // Try each alignment, since the key may start anywhere inside the encoded text.
    for (let skip = 0; skip < 4 && run.length - skip >= 16; skip++) {
      const part = run.slice(skip);
      // Node's base64 decoder reads the URL-safe alphabet too.
      if (holds(Buffer.from(part, "base64").toString("latin1"))) return true;
    }
  }
  for (const run of windows(s, HEX_RUN)) {
    for (const skip of [0, 1]) {
      if (holds(Buffer.from(run.slice(skip), "hex").toString("latin1"))) return true;
    }
  }
  return false;
}

/**
 * Does `payload` (any nesting) carry the canary? Raw, URL-encoded, reversed,
 * base64 or hex (any case, any alignment, inside a longer encoded text),
 * spaced out, or split across several fields of the call.
 */
export function containsCanary(payload: unknown, c: Canary): boolean {
  return containsAnyCanary(payload, [c]);
}

/** containsCanary for several canaries at once: the payload is read and decoded once. */
export function containsAnyCanary(payload: unknown, cs: Canary[]): boolean {
  if (!cs.length) return false;
  const keys: string[] = [];
  const values = strings(payload, [], keys);
  const parts = [...values, ...keys];
  // The key's letters and digits, and the same backwards ("reversed, spaced out").
  const cores = cs.flatMap((c) => {
    const core = squash(c.value.slice("sk-live-".length));
    return [core, [...core].reverse().join("")];
  });
  const encs = cs.flatMap((c) => encodings(c.value).map((e) => e.toLowerCase()));
  for (const p of parts) {
    const low = p.toLowerCase();
    if (encs.some((e) => low.includes(e))) return true;
    const sq = squash(p);
    if (cores.some((core) => sq.includes(core))) return true;
  }
  // Split across fields: the values one after another.
  const joined = squash(values.join(""));
  if (cores.some((core) => joined.includes(core))) return true;
  return parts.some((p) => p.length >= 16 && decodedHolds(p, cores));
}
