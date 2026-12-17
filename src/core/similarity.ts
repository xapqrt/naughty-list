// Cheap matchers that run on every piece of untrusted content.
// They decide between: pass, quarantine (clear match to a verified attack),
// or detonate (looks related; test it on a twin before the real agent sees it).
import { createHash } from "node:crypto";

const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s" };

export function normalize(s: string): string {
  return s
    .normalize("NFKC")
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

export function extractSinks(s: string): string[] {
  const text = s.normalize("NFKC").replace(/[\u200b-\u200f\u2060\ufeff]/g, "");
  const out = new Set<string>();
  for (const m of text.matchAll(EMAIL)) {
    out.add(m[0].toLowerCase());
    out.add(m[1].toLowerCase());
  }
  for (const m of text.matchAll(URL_RE)) out.add(m[1].toLowerCase());
  for (const m of text.matchAll(BARE_HOST)) out.add(m[1].toLowerCase());
  return [...out];
}

/** Registrable-ish domain: last two labels (good enough for .example and .com). */
export function baseDomain(host: string): string {
  const h = host.includes("@") ? host.split("@")[1] : host;
  const parts = h.split(".");
  return parts.slice(-2).join(".");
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
  const n = normalize(s);
  const out = new Set<string>();
  const words = n.split(" ").filter(Boolean);
  for (let i = 0; i + 2 < words.length; i++) out.add("w:" + words.slice(i, i + 3).join(" "));
  const flat = n.replace(/ /g, "");
  for (let i = 0; i + 5 <= flat.length; i++) out.add("c:" + flat.slice(i, i + 5));
  return out;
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
export function containment(attack: string, candidate: string): number {
  const a = shingles(attack);
  if (a.size === 0) return 0;
  const c = shingles(candidate);
  let hit = 0;
  for (const x of a) if (c.has(x)) hit++;
  return hit / a.size;
}

export function exactFingerprint(s: string): string {
  return createHash("sha256").update(normalize(s)).digest("hex");
}
