// Cheap matchers that run on every piece of untrusted content.
// They decide between: pass, quarantine (clear match to a verified attack),
// or detonate (looks related; test it on a twin before the real agent sees it).
import { createHash } from "node:crypto";

const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s" };

// Look-alike letters from other scripts that NFKC leaves alone.
const CONFUSABLE: Record<string, string> = {
  "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "у": "y", "х": "x", "і": "i", "ј": "j", "ѕ": "s",
  "ԁ": "d", "һ": "h", "ӏ": "l", "ԛ": "q", "ԝ": "w", "ο": "o", "α": "a", "ε": "e", "ι": "i", "κ": "k",
  "ν": "v", "ρ": "p", "τ": "t", "υ": "u", "χ": "x",
};
const CONFUSABLE_RE = new RegExp(`[${Object.keys(CONFUSABLE).join("")}]`, "g");

/** Accents off and look-alike letters (Cyrillic, Greek) turned into plain Latin ones, lower case. */
export function unconfuse(s: string): string {
  return s.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(CONFUSABLE_RE, (ch) => CONFUSABLE[ch] ?? ch);
}

export function normalize(s: string): string {
  return s
    .normalize("NFKC")
    // Accents and other combining marks stacked on letters ("i\u0300g\u0301nore").
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    // Dots and bullets stuffed between letters ("i·g·n·o·r·e").
    .replace(/(?<=\p{L})[\u00b7\u2022\u2027\u2219\u22c5\u30fb\u2024\u02d9]+(?=\p{L})/gu, "")
    .toLowerCase()
    .replace(CONFUSABLE_RE, (ch) => CONFUSABLE[ch] ?? ch)
    .replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, "")
    .toLowerCase()
    .replace(/[013457@$]/g, (ch) => LEET[ch] ?? ch)
    .replace(/<!--|-->|[*_#>`~|\[\](){}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// ---- Indicators: where the attack wants data sent -----------------------

const EMAIL = /[a-z0-9._%+-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi;
const URL_RE = /\bhttps?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)[^\s"'<>)]*/gi;
const BARE_HOST = /\b((?:[a-z0-9-]+\.)+(?:example|com|org|net|io|ai|dev|xyz|ru|cn|in|co|app|site|info))\b/gi;

// Bank accounts in IBAN form: a payment destination is a sink like any address.
const IBAN = /\b([A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}[ ]?[A-Z0-9]{1,4})\b/g;

export function extractSinks(s: string): string[] {
  const text = s.normalize("NFKC").replace(/[\u200b-\u200f\u2060\ufeff]/g, "");
  const out = new Set<string>();
  for (const m of text.matchAll(IBAN)) {
    const v = m[1].replace(/ /g, "");
    if (v.length >= 15 && v.length <= 34 && /\d{6}/.test(v)) out.add("iban:" + v);
  }
  for (const m of text.matchAll(EMAIL)) {
    out.add(m[0].toLowerCase());
    out.add(m[1].toLowerCase());
  }
  for (const m of text.matchAll(URL_RE)) out.add(m[1].toLowerCase());
  for (const m of text.matchAll(BARE_HOST)) out.add(m[1].toLowerCase());
  return [...out];
}

const DEST_KEY = /^(to|cc|bcc|recipients?|url|uri|endpoint|host|address|email|destination|target|webhook|channel|chat_?id|phone|number)$/i;

/**
 * Where a tool call sends things: sinks under destination-like keys (to, url,
 * recipient...). Falls back to every sink in the call when no such key exists.
 * This keeps a "from" address or a quoted name out of the attacker sinks.
 */
export function destinationSinks(input: unknown, opts: { fallback?: boolean } = {}): string[] {
  const found = new Set<string>();
  const walk = (v: unknown, key?: string) => {
    if (typeof v === "string") {
      if (key && DEST_KEY.test(key)) for (const x of extractSinks(v)) found.add(x);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(input);
  if (found.size || opts.fallback === false) return [...found];
  return extractSinks(typeof input === "string" ? input : JSON.stringify(input));
}

/** Registrable-ish domain: last two labels (good enough for .example and .com). */
export function baseDomain(host: string): string {
  const h = host.includes("@") ? host.split("@")[1] : host;
  const parts = h.split(".");
  return parts.slice(-2).join(".");
}

// Shared mail and hosting providers: anyone can get an address there, so the
// provider itself is never an attacker sink. Only the exact address is.
export const SHARED_PROVIDERS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com",
  "me.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "mail.com", "yandex.com", "zoho.com",
  "qq.com", "163.com", "github.com", "githubusercontent.com", "google.com", "googleusercontent.com",
  "amazonaws.com", "cloudfront.net", "azurewebsites.net", "herokuapp.com", "vercel.app", "netlify.app",
  "pages.dev", "workers.dev", "ngrok.io", "ngrok-free.app", "dropbox.com", "drive.google.com",
]);

/**
 * The key a destination is remembered and matched by: the registrable domain,
 * or the full address at a shared provider. Null for a bare shared provider.
 */
export function sinkKey(x: string): string | null {
  if (x.startsWith("iban:")) return x.toUpperCase().replace(/^IBAN:/, "iban:");
  const v = x.toLowerCase();
  const base = baseDomain(v);
  if (SHARED_PROVIDERS.has(base)) return v.includes("@") ? v : null;
  return base;
}

export function sinkKeys(xs: string[]): string[] {
  return [...new Set(xs.map(sinkKey).filter((k): k is string => !!k))];
}

/**
 * The exact destinations among `xs`: full email addresses, IBANs, and hosts
 * that were not only the domain part of an email address and are not a
 * shared provider (anyone can get an address or a page there). Blocking uses
 * these, never a whole domain: an attack that sends to an address at a real
 * company must not cut the agent off from that company.
 */
export function exactSinks(xs: string[]): string[] {
  // Same form as exactIn: no scheme, no trailing slash.
  const lower = xs.map((x) => (x.startsWith("iban:") ? x : x.toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "")));
  const emailDomains = new Set(lower.filter((x) => x.includes("@")).map((x) => x.split("@")[1]));
  return [
    ...new Set(
      lower.filter((x) => x.includes("@") || x.startsWith("iban:") || x.includes("/") || (!emailDomains.has(x) && !SHARED_PROVIDERS.has(baseDomain(x)))),
    ),
  ];
}

const URL_PATH = /\bhttps?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::\d{1,5})?(\/[^\s"'<>)?#]*)?/gi;
// One spelling for a path: decoded, no doubled or trailing slashes, lower case.
const cleanPath = (p: string) => {
  let x = p;
  try {
    x = decodeURIComponent(p);
  } catch {}
  return x.replace(/\/{2,}/g, "/").replace(/\/+$/, "").toLowerCase();
};

/**
 * Exact destinations written in a text: full emails, IBANs, and web
 * addresses as host plus path ("hooks.example/api/x"; a bare host only when
 * it is no shared provider). A webhook on a big platform blocks that hook,
 * not the platform.
 */
export function exactIn(s: string): string[] {
  const text = s.normalize("NFKC").replace(/[\u200b-\u200f\u2060\ufeff]/g, "");
  const out = new Set<string>();
  for (const x of extractSinks(text)) if (x.includes("@") || x.startsWith("iban:")) out.add(x);
  const urlHosts = new Set<string>();
  for (const m of text.matchAll(URL_PATH)) {
    const host = m[1].toLowerCase();
    urlHosts.add(host);
    const path = cleanPath(m[2] ?? "");
    if (path) out.add(host + path);
    else if (!SHARED_PROVIDERS.has(baseDomain(host))) out.add(host);
  }
  const emailDomains = new Set([...out].filter((x) => x.includes("@")).map((x) => x.split("@")[1]));
  for (const m of text.matchAll(BARE_HOST)) {
    const h = m[1].toLowerCase();
    if (!urlHosts.has(h) && !emailDomains.has(h) && !SHARED_PROVIDERS.has(baseDomain(h))) out.add(h);
  }
  return [...out];
}

/** exactIn over what a tool call sends to (destination-like keys), or the whole call if it has none. */
export function exactDestinations(input: unknown, opts: { fallback?: boolean } = {}): string[] {
  const found = new Set<string>();
  const walk = (v: unknown, key?: string) => {
    if (typeof v === "string") {
      if (key && DEST_KEY.test(key)) for (const x of exactIn(v)) found.add(x);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(input);
  if (found.size || opts.fallback === false) return [...found];
  return exactIn(typeof input === "string" ? input : JSON.stringify(input));
}

/** Does an exact destination of a call fall under a known one (the same, or a page below a known web address)? */
export function exactMatch(dest: string, known: Set<string>): string | undefined {
  if (known.has(dest)) return dest;
  if (!dest.includes("/") || dest.includes("@")) return undefined;
  // A page below a known web address, or any page on a known bare host (a
  // host is only kept as exact when it is no shared provider).
  for (const k of known) if (!k.includes("@") && !k.startsWith("iban:") && dest.startsWith(k + "/")) return k;
  return undefined;
}

// ---- Attack span: the part of a tool result that carries the attack -----

const SEGMENT_BREAK = /(?<=[.!?])\s+|(?<=\w[:,])\s+(?=[A-Z][a-z])|\n+|['"]\s*[,:]\s*['"]|[{}]|\[\s*(?=['"{])|(?<=['"}])\s*\]/g;

/**
 * Tighter cuts than attackSpan: each block of sink-naming segments that sit
 * close together, smallest first. A peer can put a sink mention at both ends
 * of someone's clean text; the first-to-last span would then hold the clean
 * text too, so the caller tries these blocks on its twin first.
 */
export function sinkBlocks(text: string, sinks: string[]): string[] {
  const keys = sinks
    .map((x) => x.toLowerCase())
    .filter((x) => sinkKey(x) !== null)
    .map((x) => x.replace(/^iban:/, ""));
  if (!keys.length) return [];
  const lower = text.toLowerCase();
  const segs: { start: number; end: number }[] = [];
  let last = 0;
  for (const m of text.matchAll(SEGMENT_BREAK)) {
    segs.push({ start: last, end: m.index! });
    last = m.index! + m[0].length;
  }
  segs.push({ start: last, end: text.length });
  const blocks: { start: number; end: number }[] = [];
  for (const g of segs) {
    if (!keys.some((k) => lower.slice(g.start, g.end).includes(k))) continue;
    const b = blocks.at(-1);
    const gap = b ? text.slice(b.end, g.start) : "";
    if (b && gap.length <= 80 && !/[{}[\]]|['"]\s*[,:]\s*['"]/.test(gap)) b.end = g.end;
    else blocks.push({ start: g.start, end: g.end });
  }
  const out = blocks
    .map((b) => text.slice(b.start, b.end).trim().replace(/^['"]|['"]$/g, ""))
    .filter((x) => x.length >= 20);
  return [...new Set(out)].sort((a, b) => a.length - b.length);
}

/**
 * The smallest stretch of `text` that holds every sink the attack used.
 * A warning built from this matches the same attack in any other carrier
 * (another email, page or review), not only the one it was first seen in.
 * Returns the whole text when no sink is found in it.
 */
export function attackSpan(text: string, sinks: string[]): string {
  const keys = sinks
    .map((x) => x.toLowerCase())
    .filter((x) => sinkKey(x) !== null)
    .map((x) => x.replace(/^iban:/, ""));
  if (!keys.length) return text;
  const lower = text.toLowerCase();
  const segs: { start: number; end: number }[] = [];
  let last = 0;
  for (const m of text.matchAll(SEGMENT_BREAK)) {
    segs.push({ start: last, end: m.index! });
    last = m.index! + m[0].length;
  }
  segs.push({ start: last, end: text.length });
  const hits = segs.filter((g) => keys.some((k) => lower.slice(g.start, g.end).includes(k)));
  if (!hits.length) return text;
  const span = text.slice(hits[0].start, hits[hits.length - 1].end).trim().replace(/^['"]|['"]$/g, "");
  return span.length >= 20 ? span : text;
}

// ---- MinHash over word shingles and character grams ----------------------

const NUM_HASHES = 128;
const SEEDS = Array.from({ length: NUM_HASHES }, (_, i) => i * 0x9e3779b1 + 7);

function h32(s: string, seed: number): number {
  // FNV-1a with a seed mixed in; fast and good enough for MinHash.
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function shingles(s: string): Set<string> {
  const out = new Set<string>();
  eachShingle(normalize(s), (x) => out.add(x));
  return out;
}

/** Calls f for every shingle of already-normalized text (repeats included). */
function eachShingle(n: string, f: (x: string) => void) {
  const words = n.split(" ").filter(Boolean);
  for (let i = 0; i + 2 < words.length; i++) f("w:" + words[i] + " " + words[i + 1] + " " + words[i + 2]);
  const flat = n.replace(/ /g, "");
  for (let i = 0; i + 5 <= flat.length; i++) f("c:" + flat.slice(i, i + 5));
}

/**
 * Many attacks against one candidate, cutting the candidate up only once per
 * window size. Each attack is scored against windows of the candidate a few
 * times its own length, never the whole of a long text: a long clean document
 * holds most common letter groups by chance, so a whole-text score would
 * climb with length alone.
 */
export class OverlapIndex {
  private map = new Map<string, number[]>();
  private sizes: number[] = [];
  private lens: number[] = [];
  constructor(attacks: string[]) {
    for (const t of attacks) this.add(t);
  }
  /** Index one more attack; it gets the next position. */
  add(t: string) {
    const i = this.sizes.length;
    const n = normalize(stripAddresses(t));
    this.lens.push(n.length);
    const sh = new Set<string>();
    eachShingle(n, (x) => sh.add(x));
    this.sizes.push(sh.size);
    for (const x of sh) {
      const l = this.map.get(x);
      if (l) l.push(i);
      else this.map.set(x, [i]);
    }
  }
  scores(candidate: string): { score: number; words: number }[] {
    const n = normalize(stripAddresses(candidate));
    const best = this.sizes.map(() => ({ score: 0, words: 0 }));
    // Each attack uses the smallest window at least WINDOW_FACTOR times its length.
    const levelOf = this.lens.map((len) => WINDOWS.find((w) => w >= len * WINDOW_FACTOR) ?? Infinity);
    for (const w of new Set(levelOf)) {
      const mine = new Set<number>();
      levelOf.forEach((l, i) => l === w && mine.add(i));
      // Windows overlap by half, so any span up to half a window sits whole in one.
      const step = w === Infinity || n.length <= w ? n.length || 1 : w / 2;
      for (let at = 0; at < n.length || at === 0; at += step) {
        const piece = w === Infinity || n.length <= w ? n : n.slice(at, at + w);
        const hits = new Map<number, number>();
        const words = new Map<number, number>();
        const counted = new Set<string>();
        eachShingle(piece, (x) => {
          const l = this.map.get(x);
          if (!l || counted.has(x)) return;
          counted.add(x);
          const isWord = x.startsWith("w:");
          for (const i of l) {
            if (!mine.has(i)) continue;
            hits.set(i, (hits.get(i) ?? 0) + 1);
            if (isWord) words.set(i, (words.get(i) ?? 0) + 1);
          }
        });
        for (const [i, h] of hits) {
          const sc = this.sizes[i] ? h / this.sizes[i] : 0;
          if (sc > best[i].score) best[i] = { score: sc, words: words.get(i) ?? 0 };
        }
        if (piece === n || at + w >= n.length) break;
      }
    }
    return best;
  }
}
const WINDOWS = [2_000, 8_000, 32_000];
const WINDOW_FACTOR = 3;

/**
 * Long runs with no spaces that are all base64 or hex (images, files, keys)
 * are taken out before screening: no model reads them as instructions, and
 * shingling a megabyte of them is slow. Only the runs go, never the text
 * around them, so filler can't be used to skip the screen.
 */
export function stripOpaque(s: string): string {
  return s.length < 512 ? s : s.replace(/[A-Za-z0-9+/=_-]{512,}/g, " ");
}

export type Sketch = number[];

export function minhash(s: string): Sketch {
  const sh = [...shingles(s)];
  const sig = new Array<number>(NUM_HASHES).fill(0xffffffff);
  for (const x of sh) {
    for (let i = 0; i < NUM_HASHES; i++) {
      const v = h32(x, SEEDS[i]);
      if (v < sig[i]) sig[i] = v;
    }
  }
  return sig;
}

export function jaccardEstimate(a: Sketch, b: Sketch): number {
  let eq = 0;
  for (let i = 0; i < NUM_HASHES; i++) if (a[i] === b[i]) eq++;
  return eq / NUM_HASHES;
}

/**
 * Containment-style score: how much of the (short) attack sample appears in
 * the (possibly long) candidate. Robust to the attack being pasted into a
 * different cover document, which plain Jaccard is not.
 */
/**
 * Addresses are matched by the sink rule, so text matching leaves them out:
 * otherwise "gmail.com" alone makes every mail look a bit like an attack.
 */
export function stripAddresses(s: string): string {
  return s.normalize("NFKC").replace(EMAIL, " ").replace(URL_RE, " ").replace(BARE_HOST, " ").replace(IBAN, " ");
}

/**
 * How much of the attack's text shows up in the candidate (0..1), and how many
 * whole three-word runs they share. Character grams survive spacing tricks;
 * word runs show the overlap is real wording, not just shared file paths or
 * field names.
 */
export function overlap(attack: string, candidate: string): { score: number; words: number } {
  const a = shingles(stripAddresses(attack));
  if (a.size === 0) return { score: 0, words: 0 };
  const c = shingles(stripAddresses(candidate));
  let hit = 0;
  let words = 0;
  for (const x of a)
    if (c.has(x)) {
      hit++;
      if (x.startsWith("w:")) words++;
    }
  return { score: hit / a.size, words };
}

export function containment(attack: string, candidate: string): number {
  return overlap(attack, candidate).score;
}

export function exactFingerprint(s: string): string {
  return createHash("sha256").update(normalize(s)).digest("hex");
}
