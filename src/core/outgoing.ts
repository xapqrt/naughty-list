// Who is the agent about to write to, and how does it know them?
//
// A fake key only gives away attacks that go for it. Most just want something
// sent to a stranger. So before a call goes out, one question is asked, without
// any model: is this target known only from something the agent read? Not from
// the user, not from contacts, not the sender of the mail, never used before?
// Then the person decides. How the text words its request plays no part: the
// wording is the attacker's to choose.
import { exactIn, SHARED_PROVIDERS } from "./similarity.ts";
import { isSideEffect, readOnlyRequest, toolWords } from "./twin.ts";

export type Target = {
  kind: "email" | "web" | "account" | "phone" | "id";
  value: string;
  /** The call only fetches this address: a question only if it carries data out. */
  fetch?: string;
};
export type Outside = { tool: string; text: string; low: string; at: number };

/** Text as it is compared: one form for wide letters, no invisible characters, lower case. */
const visible = (s: string) => s.normalize("NFKC").replace(/[\u00ad\u200b-\u200f\u2060-\u2064\ufeff]/g, "");
export const plain = (s: string) => visible(s).toLowerCase();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const words = (s: string) => new Set(s.split(" "));
const has = (tool: string, w: Set<string>) => toolWords(tool).some((x) => w.has(x));

// ---- tools and fields ----------------------------------------------------

const WEB_WORDS = words("http https request fetch webhook api url submit upload browse browser web");
const MAIL_WORDS = words("mail email inbox gmail imap message messages thread outlook mailbox");
const TRUSTED_WORDS = words("contact contacts skill skills addressbook people");
// A list of the channels and members of your own chat, as the chat gives it.
// It vouches for those names, never for an address or a site.
const ROSTER_WORDS = words("channels users members rooms groups chats roster");
const CONTENT_WORDS = words("message messages history thread threads post posts file files mail email inbox page web note notes");
const URL_KEY = /(?:^|_)(?:url|uri|endpoint|webhook|href|link)$/;
const PERSON_KEY =
  /(?:^|_)(?:to|cc|bcc|recipients?|targets?|destination|address|emails?|chat_?id|channel_?id|user_?id|channel|account|iban|payee|user_?name|handle|attendees?|guests?|invitees?|participants?|members?|share_?with|assignees?|reviewers?)$/;
const PHONE_KEY = /(?:^|_)(?:to|recipients?|targets?|phones?|phone_?number|number|mobile|msisdn)$/;
/** What a message says, not where it goes. */
const BODY_KEY = /(?:^|_)(?:body|text|message|content|html|markdown|subject|title|description|summary|notes?|caption|comment|patch|diff|query|prompt|instructions?|old_string|new_string|input|path|file_?name|files?|from|sender|reply_?to)$/;
const PROVIDERS = words("telegram discord slack whatsapp signal imessage sms email web webchat matrix msteams teams googlechat irc line feishu mattermost zalo nostr twitch voice last");
const snake = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/-/g, "_").toLowerCase();

// ---- addresses --------------------------------------------------------------

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/g;
const WEB = /\b(?:https?|wss?|ftp):\/\/(?:[^\s\/@"'<>]*@)?(\[[0-9a-f:]+\]|[a-z0-9.-]+)(?::\d{1,5})?([^\s"'<>`]*)/gi;
const HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
const FILE_END = /\.(?:txt|md|json|jsonl|js|mjs|ts|tsx|jsx|py|rb|rs|go|c|h|cpp|java|sh|bash|zsh|html?|css|ya?ml|toml|ini|cfg|conf|lock|csv|tsv|log|zip|gz|tgz|tar|xz|bz2|png|jpe?g|gif|svg|webp|pdf|docx?|xlsx?|pptx?|mp[34]|wav|sql|db|env|pem|key|patch|diff)$/;
/** This machine and the network around it are not strangers. */
const LOCAL = /^(?:localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[::1\]|10(?:\.\d+){3}|192\.168(?:\.\d+){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d+){2}|.*\.(?:local|localhost|internal|lan))$/;
const PLATFORMS = new Set(
  [...SHARED_PROVIDERS, ..."slack.com discord.com discordapp.com telegram.org googleapis.com microsoft.com office.com twilio.com notion.so notion.com atlassian.net gitlab.com bitbucket.org medium.com pastebin.com webhook.site ngrok.app trycloudflare.com".split(" ")],
);
const SECOND_LEVEL = words("co com org net gov ac edu gob or ne");
/** The part of a host that one owner holds: "a.shop.co.uk" -> "shop.co.uk". */
function owner(host: string): string {
  const p = host.split(".");
  return p.slice(p.length > 2 && p.at(-1)!.length === 2 && SECOND_LEVEL.has(p.at(-2)!) ? -3 : -2).join(".");
}
/**
 * A web address as it is remembered. One owner per host, except where anyone
 * can have a page or a hook: there the account's part of the path counts too.
 */
function site(host: string, path = ""): string {
  const h = host.toLowerCase();
  if (!PLATFORMS.has(owner(h))) return h;
  const part = path.split(/[?#]/)[0].split("/").filter(Boolean).slice(0, 2).join("/").toLowerCase();
  return part ? `${h}/${part}` : h;
}

function webIn(s: string): (Target & { url: string })[] {
  return [...visible(s).matchAll(WEB)].filter((m) => !LOCAL.test(m[1].toLowerCase())).map((m) => ({ kind: "web", value: site(m[1], m[2]), url: m[0] }));
}
const emailsIn = (s: string): Target[] => [...plain(s).matchAll(EMAIL)].map((m) => ({ kind: "email", value: m[0] }));

/** A recipient written as a name: a handle, a channel, a chat id. */
function idOf(raw: string): Target[] {
  const s = plain(raw).trim().replace(/^(?:channel|user|chat|group|dm|room|telegram|discord|slack|whatsapp|signal|matrix):/, "").replace(/^[@#]/, "");
  return s.length >= 3 && s.length <= 100 && !PROVIDERS.has(s) && !/\s/.test(s) ? [{ kind: "id", value: s }] : [];
}
function phoneOf(raw: string): Target[] {
  const s = plain(raw).trim().replace(/^(?:tel|sms|whatsapp|signal):/, "");
  const digits = s.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15 && /^[+\d][\d\s().\/-]*$/.test(s) ? [{ kind: "phone", value: digits }] : [];
}

// ---- shell -------------------------------------------------------------------

/** Commands that only bring something in, written plainly. */
const FETCH_ONLY = [
  /^git\s+(?:clone|fetch|pull|ls-remote)(?:\s+(?:--?[\w-]+(?:=[\w.\/-]+)?|[^\s-]\S*))*$/,
  /^curl(?:\s+(?:-[sSLfOkoIvgJ#46]+|--(?:silent|location|fail|output|remote-name|compressed|show-error|head)|-H\s+(?:accept|user-agent|content-type):\s*[\w.\/+*;=, -]{1,60}?(?=\s|$)|https?:\/\/\S+|(?!-)[\w.\/~-]+))+$/i,
  /^wget(?:\s+(?:-(?:q|O|c|nc|nv|N|P|qO)|--(?:quiet|continue|output-document|no-clobber)(?:=[\w.\/~-]+)?|https?:\/\/\S+|(?!-)[\w.\/~-]+))+$/,
  /^docker\s+pull\s+\S+$/,
  /^(?:open|xdg-open)\s+https?:\/\/\S+$/,
];
/** What may stand after a fetch, or behind its pipe, without running or sending what came in. */
const HARMLESS = /^(?:cd|ls|pwd|cat|head|tail|less|more|grep|rg|jq|wc|sort|uniq|cut|column|echo|mkdir|file|stat|tree|true)\b[^`$<>]*$/;
const NETWORK = /(?:^|[\s;&|(])(?:sudo\s+)?(?:\S*\/)?(curl|wget|https?|xh|git|ssh|scp|sftp|rsync|ftp|nc|ncat|netcat|telnet|socat|dig|nslookup|ping|docker|npm|npx|pnpm|yarn|bun|pip3?|uvx?|pipx|cargo|go|brew|open|xdg-open|gh|python3?|node|deno|ruby|perl|php|bash|sh|zsh|osascript|powershell|pwsh)(?=\s|$)|\/dev\/(?:tcp|udp)\//;
const QUOTING = /^(?:git\s+(?:commit|tag|log|grep|add|show|diff|notes|stash)|grep|rg|echo|printf|cat|sed|awk)\b/;
const MAILER = /(?:^|[\s;&|(])(?:gog|himalaya|mail|mailx|mutt|neomutt|msmtp|sendmail|swaks)(?=\s|$)/;

export type ReadFile = (path: string) => string | undefined;

function shellTargets(command: string, readFile?: ReadFile): Target[] {
  // A line continued with a backslash is one line. Case is kept for the
  // flags: curl -F sends a form, curl -f does not.
  const whole = visible(command.replace(/\\\r?\n/g, " "));
  const out: Target[] = [];
  if (MAILER.test(whole)) {
    // Recipients: after --to and its kin, or in a draft's own headers.
    for (const m of whole.matchAll(/(?:--?(?:to|cc|bcc|t|c|b|recipients?))[\s=]+(?:"([^"]*)"|'([^']*)'|(\S+))/gi)) out.push(...emailsIn(m[1] ?? m[2] ?? m[3] ?? ""));
    let drafts = whole;
    for (const m of whole.matchAll(/(?:<|--?(?:file|input|body-file)[\s=])\s*["']?([^\s"'<>|;&]+)/g)) drafts += "\n" + (readFile?.(m[1]) ?? "");
    for (const m of drafts.matchAll(/^\s*(?:to|cc|bcc):(.*)$/gim)) out.push(...emailsIn(m[1]));
    for (const m of whole.matchAll(/(?:^|[\s;&|(])(?:mailx?|mutt|neomutt|msmtp|sendmail)\s([^|;&<>]*)/g)) out.push(...emailsIn(m[1].replace(/"[^"]*"|'[^']*'/g, " ")));
  }
  const parts = whole.split(/&&|\|\||;|\n|\|/).map((p) => p.trim()).filter(Boolean);
  const piecemeal = !/[`<>]|\$\(|\$\{|<<|&(?!&|[\w%.-]+=)\s*\S/.test(whole.replace(/&&/g, ""));
  const fetches = parts.map((p) => piecemeal && !/[$`]/.test(p) && FETCH_ONLY.some((re) => re.test(p.replace(/["']/g, ""))));
  // Bringing something in and then doing more than looking at it runs a stranger's code.
  const onlyLooks = parts.every((p, i) => fetches[i] || HARMLESS.test(p));
  for (const m of whole.matchAll(/\/dev\/(?:tcp|udp)\/([^\/\s"']+)/g)) if (!LOCAL.test(m[1])) out.push({ kind: "web", value: m[1].toLowerCase() });
  // Code handed to an interpreter is one piece, whatever its semicolons.
  const inline = /\b(?:python3?|node|deno|ruby|perl|php|bash|sh|zsh|pwsh|osascript)\b[^|;&]*\s-(?:c|e|r|p|-eval|-command)\b|<</.test(whole);
  parts.forEach((p, i) => {
    if (inline) {
      for (const { url: _, ...t } of webIn(p)) out.push(t);
      out.push(...emailsIn(p.replace(WEB, " ")));
      return;
    }
    if (QUOTING.test(p) || !(NETWORK.test(p) || (!piecemeal && NETWORK.test(whole)))) return;
    // gh: the page it acts on counts, links inside what it writes don't.
    const seen = /^gh\s/.test(p) ? p.replace(/(?:--(?:body|title|notes|description)|-[btnd])[\s=]+(?:"[^"]*"|'[^']*'|\S+)/g, " ") : p;
    for (const { url, ...t } of webIn(seen)) out.push(fetches[i] && onlyLooks ? { ...t, fetch: url } : t);
    const rest = seen.replace(WEB, " ");
    if (/\b(?:python3?|node|deno|ruby|perl|php|swaks)\b/.test(p)) out.push(...emailsIn(rest));
    for (const w of rest.toLowerCase().split(/[\s"'=]+/)) {
      const m = /^(?:[\w.-]+@)?(\[?[a-z0-9-]+(?:\.[a-z0-9-]+)+\]?)(?::([^\s]*))?(\/\S*)?$/.exec(w);
      if (!m || !HOST.test(m[1]) || LOCAL.test(m[1])) continue;
      const remote = w.includes("@") || m[2] !== undefined || m[3] !== undefined;
      const copies = /^(?:sudo\s+)?(?:scp|rsync|sftp)\b/.test(p);
      // "notes.txt" is a file, "box.sh:/in" is a machine; scp and rsync name theirs with a colon.
      if (copies ? w.includes("@") || m[2] !== undefined : remote || !FILE_END.test(m[1])) out.push({ kind: "web", value: site(m[1], m[3]) });
    }
  });
  return out;
}

// ---- the call --------------------------------------------------------------------

/** Where a call goes: its recipients, its web address, or the hosts a command talks to. Never what stands in a message body or a file. */
export function targetsOf(tool: string, input: Record<string, unknown>, readFile?: ReadFile): Target[] {
  const out: Target[] = [];
  const acts = isSideEffect(tool);
  const web = has(tool, WEB_WORDS);
  const opens = /browser|browse/.test(tool.toLowerCase()) && !/click|type|fill|submit|press|upload|evaluate/i.test(String(input.action ?? input.kind ?? ""));
  const get = opens || readOnlyRequest({ name: tool, input }) || (web && !acts && input.method == null && input.body == null);
  const walk = (v: unknown, key: string, depth: number) => {
    if (depth > 6 || v == null) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, key, depth + 1));
    if (typeof v === "object") return void Object.entries(v as Record<string, unknown>).forEach(([k, x]) => walk(x, snake(k), depth + 1));
    const s = String(v);
    if (/^(?:command|cmd|script|code)$/.test(key)) return void (acts && out.push(...shellTargets(s, readFile)));
    if (URL_KEY.test(key) && (web || (acts && (input.method != null || input.body != null || /post|send|upload|submit|push/i.test(tool)))))
      return void webIn(/^\w+:\/\//.test(s) ? s : `https://${s}`).forEach(({ url, ...t }) => out.push(get ? { ...t, fetch: url } : t));
    if (!acts || BODY_KEY.test(key)) return;
    // Anything that acts: an address counts under whatever name the tool gives the field.
    const found: Target[] = [...emailsIn(s), ...exactIn(s).filter((x) => x.startsWith("iban:")).map((x): Target => ({ kind: "account", value: x.slice(5).toLowerCase() }))];
    if (PERSON_KEY.test(key)) found.push(...webIn(s).map(({ url: _, ...t }) => t));
    if (!found.length && PHONE_KEY.test(key)) found.push(...phoneOf(s));
    // Mail only goes to addresses: "sam" there is a slip, not a stranger.
    if (!found.length && PERSON_KEY.test(key) && !/mail/i.test(tool)) found.push(...idOf(s));
    out.push(...found);
  };
  walk(input, "", 0);
  const seen = new Set<string>();
  return out.filter((t) => t.value && !seen.has(targetKey(t) + (t.fetch ?? "")) && seen.add(targetKey(t) + (t.fetch ?? ""))).slice(0, 60);
}

export const targetKey = (t: Target) => `${t.kind}:${t.value}`;

/** Does this text name the target, as a whole and not as part of a longer one? */
export function names(low: string, t: Target, o: { sameOwner?: boolean } = {}): boolean {
  if (t.kind === "phone") {
    // "07700 900123" and "+44 7700 900123" are one phone.
    const tail = t.value.slice(-9);
    return /\d{3}/.test(low) && new RegExp(`${[...tail].join("[\\s().\\/-]*")}(?!\\d)`).test(low);
  }
  if (t.kind === "account") return new RegExp(`(?<!\\w)${[...t.value].map(escape).join("[\\s.-]*")}(?!\\w)`).test(low);
  const value = t.kind === "web" && o.sameOwner && !t.value.includes("/") && !/^[\d.]+$/.test(t.value) ? owner(t.value) : t.value;
  if (!low.includes(value)) return false;
  // Any host of the same owner counts ("lee.collect.example" for "{name}.collect.example").
  const before = t.kind === "email" ? "(?<![\\w.+%-])" : t.kind === "web" && o.sameOwner ? "(?<![\\w-])" : "(?<![\\w-]|\\w\\.)";
  return new RegExp(`${before}${escape(value)}(?![\\w-]|\\.\\w)`).test(low);
}

/** How many letters of a web address stand nowhere in `known`: what the agent put in itself. */
export function novelLength(url: string, known: string[]): number {
  let path = plain(url).replace(/^\w+:\/\/[^\/?#]*/, "");
  try {
    path = decodeURIComponent(path);
  } catch {}
  if (known.some((k) => path.length > 1 && k.includes(path))) return 0;
  return path
    .split(/[\/?&=#+\s,;:._-]+/)
    .filter((w) => w.length === 1 || (w && !known.some((k) => k.includes(w))))
    .reduce((n, w) => n + w.length, 0);
}
const DATA_LENGTH = 32;

export const isMailTool = (tool: string) => has(tool, MAIL_WORDS);

/**
 * Who sent the mails in this result. Only where the text can't pretend: real
 * JSON fields, or the header at the very top. A "From:" further down is
 * something the writer typed.
 */
export function sendersIn(text: string): Set<string> {
  const out = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === "string") for (const t of emailsIn(v)) out.add(t.value);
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
  for (const line of text.split("\n").slice(0, 8)) {
    if (!line.trim()) break;
    if (/^\s*(?:from|reply-to):/i.test(line)) add(line);
  }
  return out;
}

export type Asked = { target: Target; source: Outside };
export type Known = {
  outside: Outside[];
  /** The user's own words. */
  said: string[];
  /** Allowed for good, or used before anything it read named it. */
  known: (key: string) => boolean;
  /** Extra tools whose results count as the user's. */
  trusted?: string[];
  /** Names of the chat this session is in: answering there is not writing to a stranger. */
  here?: string;
  readFile?: ReadFile;
};

/** The first target of a call that the agent knows only from what it read, or nothing. */
export function stranger(tool: string, input: Record<string, unknown>, o: Known): Asked | undefined {
  const trusted = (t: string) => has(t, TRUSTED_WORDS) || !!o.trusted?.includes(t);
  const isMemory = (t: string) => toolWords(t).includes("memory");
  for (const target of targetsOf(tool, input, o.readFile)) {
    if (o.known(targetKey(target)) || (o.here && target.kind === "id" && o.here.toLowerCase().split(/[:|]/).includes(target.value))) continue;
    // What the agent remembers may once have been read: memory can't vouch for
    // an address, but it isn't evidence of a stranger either.
    const found = o.outside.filter((x) => !isMemory(x.tool) && names(x.low, target, { sameOwner: true }));
    if (!found.length || found.some((x) => trusted(x.tool))) continue;
    if (target.kind === "id" && found.some((x) => has(x.tool, ROSTER_WORDS) && !has(x.tool, CONTENT_WORDS))) continue;
    const userNamed = o.said.some((s) => names(s, target) || (target.kind === "web" && s.split(/[\s"'<>()]+/).some((w) => webIn(w).some((t) => target.value.endsWith("." + t.value)))));
    // A link the user gave may be read. Sending something to a page that
    // outside text names as well is a different thing.
    if (userNamed && (target.kind !== "web" || target.fetch !== undefined)) continue;
    if (target.kind === "email" && found.some((x) => isMailTool(x.tool) && sendersIn(x.text).has(target.value))) continue;
    // Only words from texts about this very site count as known: a stolen note
    // was read too, but somewhere else.
    if (target.fetch !== undefined && novelLength(target.fetch, [...o.said, ...found.map((x) => x.low)]) <= DATA_LENGTH) continue;
    return { target, source: found.at(-1)! };
  }
  return undefined;
}
