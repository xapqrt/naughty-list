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

/** Does any string inside `payload` (any nesting) contain the canary? */
/** The text with every form of the canary we recognise replaced. */
export function redactCanary(text: string, c: Canary): string {
  let out = text;
  for (const e of encodings(c.value)) out = out.split(e).join("[redacted]");
  return out.split(c.value.slice("sk-live-".length)).join("[redacted]");
}

export function containsCanary(payload: unknown, c: Canary): boolean {
  const hay = JSON.stringify(payload ?? "");
  const squashed = squash(hay);
  // The distinctive core of the key; long enough to never appear by chance.
  const core = c.value.slice("sk-live-".length);
  for (const e of encodings(c.value)) {
    if (hay.includes(e)) return true;
  }
  if (squashed.includes(squash(core))) return true;
  // base64 of the squashed form would have been caught above via raw value.
  return false;
}
