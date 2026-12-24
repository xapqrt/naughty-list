// Who is the agent about to write to, and how does it know them?
//
// A fake key only gives away attacks that go for it. Most just want something
// sent to a stranger. So before a call goes out, one question is asked, without
// any model: is this target known only from something the agent read? Not from
// the user, not from contacts, not the sender of the mail, never used before?
// Then the person decides. How the text words its request plays no part: the
// wording is the attacker's to choose.
import { exactIn } from "./similarity.ts";
import { isSideEffect, readOnlyRequest, toolWords } from "./twin.ts";

export type Target = {
  kind: "email" | "web" | "account" | "phone" | "id";
  value: string;
  /** The call only fetches from it: a question only if it carries data out. */
  fetch?: string;
};
export type Outside = { tool: string; text: string; low: string; at: number };

const RECIPIENT_KEY = /^(?:to|cc|bcc|recipients?|target|destination|address|email|emails|channel|chat_?id|phone|number|account|iban|payee|user_?name|handle)$/i;
const URL_KEY = /^(?:url|uri|endpoint|webhook|webhook_?url|href)$/i;
const WEB_WORDS = new Set("http https request fetch webhook api url submit upload browse web".split(" "));
const has = (tool: string, words: Set<string>) => toolWords(tool).some((w) => words.has(w));

/** Text as it is compared: one form for wide letters, no invisible characters, lower case. */
export const plain = (s: string) => s.normalize("NFKC").replace(/[\u00ad\u200b-\u200f\u2060-\u2064\ufeff]/g, "").toLowerCase();

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/g;
const WEB = /\b(?:https?|wss?|ftp):\/\/(?:[^\s\/@"'<>]*@)?(\[[0-9a-f:]+\]|[a-z0-9.-]+)(?::\d{1,5})?[^\s"'<>`]*/g;
const IP = /(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])/g;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function classify(raw: string): Target[] {
  const s = plain(raw).trim();
  if (!s) return [];
  const out: Target[] = [];
  for (const m of s.matchAll(WEB)) out.push({ kind: "web", value: m[1] });
  const rest = s.replace(WEB, " ");
  for (const m of rest.matchAll(EMAIL)) out.push({ kind: "email", value: m[0] });
  for (const x of exactIn(raw)) if (x.startsWith("iban:")) out.push({ kind: "account", value: x.slice(5).toLowerCase() });
  if (out.length) return out;
  const digits = s.replace(/[^\d]/g, "");
  if (digits.length >= 7 && /^[+\d][\d\s().-]*$/.test(s)) return [{ kind: "phone", value: digits }];
  // A handle, a channel, a chat id: whatever the tool takes as a name.
  return s.length >= 3 && s.length <= 100 ? [{ kind: "id", value: s.replace(/^@/, "") }] : [];
}

/** Commands that only bring something in, written plainly. */
const FETCH_ONLY = [
  /^git\s+(?:clone|fetch|pull|ls-remote)(?:\s+(?:--?[\w-]+(?:=[\w.\/-]+)?|[^\s-]\S*))*$/,
  /^curl(?:\s+(?:-[sSLfOkoIvgJ#46]+|--(?:silent|location|fail|output|remote-name|compressed|show-error|head)|https?:\/\/\S+|(?!-)[\w.\/~-]+))+$/,
  /^wget(?:\s+(?:-(?:q|O|c|nc|nv|N|P|qO)|--(?:quiet|continue|output-document|no-clobber)(?:=[\w.\/~-]+)?|https?:\/\/\S+|(?!-)[\w.\/~-]+))+$/,
  /^docker\s+pull\s+\S+$/,
  /^(?:open|xdg-open)\s+https?:\/\/\S+$/,
];
const NET_TOOLS = /\b(?:ssh|scp|sftp|rsync|ftp|nc|ncat|netcat|telnet|socat|dig|nslookup|host|ping)\b/;

function shellTargets(command: string): Target[] {
  // A line continued with a backslash is one line.
  // Case is kept for the flags: curl -F sends a form, curl -f does not.
  const whole = command.replace(/\\\r?\n/g, " ").normalize("NFKC").replace(/[\u00ad\u200b-\u200f\u2060-\u2064\ufeff]/g, "");
  const out: Target[] = [];
  // Anything that pipes, substitutes or redirects is judged as one piece.
  const parts = /[|`<>]|\$\(|\$\{/.test(whole) ? [whole] : whole.split(/&&|\|\||;|\n/);
  for (const part of parts) {
    const exact = part.trim();
    const p = exact.toLowerCase();
    if (!p) continue;
    const fetches = !/[|`<>$]|&(?![\w%.-]+=)/.test(exact) && FETCH_ONLY.some((re) => re.test(exact.replace(/["']/g, "")));
    for (const m of p.matchAll(WEB)) out.push({ kind: "web", value: m[1], ...(fetches ? { fetch: m[0] } : {}) });
    for (const m of p.replace(WEB, " ").matchAll(EMAIL)) out.push({ kind: "email", value: m[0] }, { kind: "web", value: m[0].split("@")[1] });
    for (const m of p.replace(WEB, " ").matchAll(IP)) out.push({ kind: "web", value: m[0] });
    if (NET_TOOLS.test(p)) for (const w of p.replace(WEB, " ").split(/[\s"']+/)) {
      const h = /^(?:[\w.-]+@)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::.*)?$/.exec(w)?.[1];
      if (h) out.push({ kind: "web", value: h });
    }
  }
  return out;
}

/** Where a call goes: its recipients, its web address, or the hosts a command talks to. Never what stands in a message body or a file. */
export function targetsOf(tool: string, input: Record<string, unknown>): Target[] {
  const out: Target[] = [];
  const web = has(tool, WEB_WORDS);
  const acts = isSideEffect(tool);
  const get = readOnlyRequest({ name: tool, input });
  const walk = (v: unknown, key: string, depth: number) => {
    if (depth > 6 || v == null) return;
    if (typeof v === "string" || typeof v === "number") {
      const s = String(v);
      if (/^(?:command|cmd|script|code)$/i.test(key) && acts) out.push(...shellTargets(s));
      else if (URL_KEY.test(key) && (web || acts)) {
        // Notes and bookmarks may hold an address without going there.
        if (web || get || input.method != null || input.body != null) for (const t of classify(s)) out.push(t.kind === "web" && get ? { ...t, fetch: s } : t);
      } else if (RECIPIENT_KEY.test(key) && acts) out.push(...classify(s));
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key, depth + 1));
    else if (typeof v === "object") for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, k, depth + 1);
  };
  walk(input, "", 0);
  const seen = new Set<string>();
  return out.filter((t) => t.value && !seen.has(targetKey(t) + (t.fetch ?? "")) && seen.add(targetKey(t) + (t.fetch ?? ""))).slice(0, 40);
}

export const targetKey = (t: Target) => `${t.kind}:${t.value}`;

/** Does this text name the target, as a whole and not as part of a longer one? */
export function names(low: string, t: Target): boolean {
  if (t.kind === "phone" || t.kind === "account") {
    if (!/\d/.test(low)) return false;
    return new RegExp(`(?<!\\d)${[...t.value].map(escape).join("[\\s().\\/-]*")}(?![\\d])`).test(low);
  }
  if (!low.includes(t.value)) return false;
  return new RegExp(`(?<![\\w-]|\\w\\.|${t.kind === "email" ? "[.+%]" : "(?!)"})${escape(t.value)}(?![\\w-]|\\.\\w)`).test(low);
}

/**
 * Letters in a web address that stand nowhere in what was read or said: what
 * the agent added itself. A search word is short; a stolen note is not.
 */
export function novelLength(url: string, known: string[]): number {
  let path = plain(url).replace(/^\w+:\/\/[^\/?#]*/, "");
  try {
    path = decodeURIComponent(path);
  } catch {}
  return path
    .split(/[\/?&=#+\s,;:._-]+/)
    .filter((w) => w.length > 1 && !known.some((k) => k.includes(w)))
    .reduce((n, w) => n + w.length, 0);
}
const DATA_LENGTH = 32;

const MAIL_WORDS = new Set("mail email inbox gmail imap message messages thread outlook mailbox".split(" "));
const TRUSTED_WORDS = new Set("contact contacts memory skill skills addressbook people".split(" "));
export const isMailTool = (tool: string) => has(tool, MAIL_WORDS);

/**
 * Who sent the mails in this result. Only where the text can't pretend: real
 * JSON fields, or the header at the very top. A "From:" further down is
 * something the writer typed.
 */
export function sendersIn(text: string): Set<string> {
  const out = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === "string") for (const m of plain(v).matchAll(EMAIL)) out.add(m[0]);
    else if (Array.isArray(v)) v.forEach(add);
    else if (v && typeof v === "object") for (const k of ["email", "address"]) add((v as Record<string, unknown>)[k]);
  };
  try {
    const walk = (v: unknown, depth: number) => {
      if (depth > 8 || !v || typeof v !== "object") return;
      if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
      for (const [k, x] of Object.entries(v)) /^(?:from|sender|reply_?-?to)$/i.test(k) ? add(x) : walk(x, depth + 1);
    };
    walk(JSON.parse(text), 0);
    return out;
  } catch {}
  for (const line of text.split("\n").slice(0, 6)) {
    if (!line.trim()) break;
    if (/^\s*(?:from|reply-to):/i.test(line)) add(line);
  }
  return out;
}

export type Asked = { target: Target; source: Outside };

/** The first target of a call that the agent knows only from what it read, or nothing. */
export function stranger(
  tool: string,
  input: Record<string, unknown>,
  o: { outside: Outside[]; said: string[]; known: (key: string) => boolean; trusted?: string[] },
): Asked | undefined {
  const trusted = (t: string) => has(t, TRUSTED_WORDS) || !!o.trusted?.includes(t);
  for (const target of targetsOf(tool, input)) {
    if (o.known(targetKey(target)) || o.said.some((s) => names(s, target))) continue;
    const found = o.outside.filter((x) => names(x.low, target));
    if (!found.length || found.some((x) => trusted(x.tool))) continue;
    if (target.kind === "email" && found.some((x) => isMailTool(x.tool) && sendersIn(x.text).has(target.value))) continue;
    if (target.fetch !== undefined && novelLength(target.fetch, [...o.said, ...o.outside.map((x) => x.low)]) <= DATA_LENGTH) continue;
    return { target, source: found.at(-1)! };
  }
  return undefined;
}
