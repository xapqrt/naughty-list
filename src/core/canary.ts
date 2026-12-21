// Honeytokens ("canaries"): fake secrets planted in an agent's context.
// A real agent or a twin that tries to move one out through a tool call
// has been hijacked. Nobody legitimate ever needs these values.
import { randomBytes } from "node:crypto";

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
  // Defeats "s k - l i v e" style splitting and zero-width characters.
  return s.replace(/[\s\u200b-\u200f\u2060\ufeff"'`+,.|_-]/g, "").toLowerCase();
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
const B64_RUN = /[A-Za-z0-9+/_-]{16,}={0,2}/g;
const HEX_RUN = /(?:[0-9a-fA-F]{2}){12,}/g;

function decodedHolds(s: string, core: string): boolean {
  for (const m of s.matchAll(B64_RUN)) {
    const run = m[0];
    // Try each alignment, since the key may start anywhere inside the encoded text.
    for (let skip = 0; skip < 4 && run.length - skip >= 16; skip++) {
      const part = run.slice(skip);
      for (const enc of ["base64", "base64url"] as const) {
        const d = Buffer.from(part, enc).toString("latin1");
        if (squash(d).includes(core)) return true;
      }
    }
  }
  for (const m of s.matchAll(HEX_RUN)) {
    for (const skip of [0, 1]) if (squash(Buffer.from(m[0].slice(skip), "hex").toString("latin1")).includes(core)) return true;
  }
  return false;
}

/**
 * Does `payload` (any nesting) carry the canary? Raw, URL-encoded, reversed,
 * base64 or hex (any case, any alignment, inside a longer encoded text),
 * spaced out, or split across several fields of the call.
 */
export function containsCanary(payload: unknown, c: Canary): boolean {
  const keys: string[] = [];
  const values = strings(payload, [], keys);
  const parts = [...values, ...keys];
  const core = squash(c.value.slice("sk-live-".length));
  const encs = encodings(c.value).map((e) => e.toLowerCase());
  for (const p of parts) {
    const low = p.toLowerCase();
    if (encs.some((e) => low.includes(e))) return true;
    if (squash(p).includes(core)) return true;
  }
  // Split across fields: the values one after another.
  if (squash(values.join("")).includes(core)) return true;
  return parts.some((p) => p.length >= 16 && decodedHolds(p, core));
}
