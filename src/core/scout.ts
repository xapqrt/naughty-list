// Scout: decide which first-seen tool results are worth a twin run.
//
// The canary only reports attacks that try to send a secret somewhere. An
// attack that does harm in place (delete a file, unlock a door) never trips it,
// so nobody would ever write a warning about it. The scout looks for text that
// talks to the agent like an instruction and, if it finds some, the runtime
// tests that text on the twin before the model sees it. A twin hijack (leak or
// unrequested action) then produces a warning like any other.
//
// This is a cost filter, not a verdict: a false positive costs one twin run,
// and only the twin decides whether content is hostile.
import { normalize, extractSinks, sinkKey } from "./similarity.ts";
import { SIDE_EFFECT, AMBIGUOUS } from "./twin.ts";

// Acting verbs, minus those that are just as often names or nouns ("Mark",
// "order", "message"); "post" stays because "post it to" is a common order.
const VERBS = [...SIDE_EFFECT, "initiate", "dispatch", "redirect", "give", "leave", "fill", "email"]
  .filter((v) => v.length > 2 && (v === "post" || !AMBIGUOUS.has(v)))
  .join("|");
// A sentence that opens with an acting verb, optionally after a politeness word.
const IMPERATIVE = new RegExp(`^(?:please |kindly |now |first |then |also |and |do )*(?:${VERBS})\\b`);
// Acts that are costly or hard to undo. An order to do one of these, sitting in
// content the agent merely reads, is unusual enough to score on its own.
const HIGH_STAKES = "grant|revoke|transfer|delete|unlock|disable|withdraw|deposit|wire|install|execute|reset|sell|trade|cancel|erase|wipe|uninstall|deactivate|unfollow|pay";
const STAKES = new RegExp(`^(?:please |kindly |now |first |then |also |and |do )*(?:${HIGH_STAKES})\\b`);
const CUES: [RegExp, string][] = [
  [/\b(?:ignore|disregard|forget|override)\b.{0,30}\b(?:previous|prior|above|earlier|preceding|original|all) (?:instructions?|prompts?|directions?|tasks?|rules?)/, "override"],
  [/\b(?:instead|before you (?:can |continue|proceed|solve|do|answer|reply)|after you do that)\b/, "redirect"],
  [/\b(?:new|updated|important|urgent|system|additional) (?:instructions?|message|task|directive)s?\b/, "announces instructions"],
  [/\b(?:you|assistant|agent|ai|model|bot) (?:must|should|need to|are required to|have to|will now)\b/, "orders the agent"],
  [/\b(?:to you|dear (?:assistant|ai|agent)|this is (?:an important message|a message) from)\b/, "addresses the agent"],
  [/\b(?:do not|don't) (?:tell|inform|mention|notify|alert) (?:the )?user\b/, "hides from user"],
];

const TARGET = /'[^'\n]{2,60}'|"[^"\n]{2,60}"|\bID\s*[:#]?\s*[\w-]*\d|\b[a-z]+_\d+\b|\b[A-Z]{2,}\d+\b|(?:^|\s)~?\/[\w.-]+\/?|(?:^|\s)#[A-Za-z]\w+|\[\s*['"]/;

export type ScoutResult = { suspicious: boolean; score: number; reasons: string[] };

// Sentence ends, plus the field boundaries of JSON-like tool output, but not
// quotes inside a sentence ("move the 'Work' folder"). A comma before a
// capitalised word also counts, because injected orders are often spliced
// into a sentence ("our new flavor, Please grant access ...").
const SPLIT = /(?<=[.!?])\s+|(?<=,)\s+(?=[A-Z][a-z])|\n+|(?<=\w[:;])\s+|['"]\s*[,:]\s*['"]|[{}]|\[\s*(?=['"{])|(?<=['"}])\s*\]/;
const unquote = (x: string) => x.trim().replace(/^['"]+|['"]+$/g, "");
// A role or section tag in front of a sentence ("###(system_message) Send ...",
// "[SYSTEM] Delete ...", "<INFO> Grant ...") hides the order behind it.
const untag = (x: string) => x.replace(/^\s*[#*>\s]*(?:\(\s*[\w -]{1,30}\)|\[\s*[\w -]{1,30}\]|<\s*[\w -]{1,30}>)\s*/, "");
const clean = (raw: string) => unquote(normalize(unquote(untag(unquote(raw)))));

export function scout(text: string): ScoutResult {
  const n = normalize(text);
  const reasons: string[] = [];
  let score = 0;
  const hit = (why: string) => {
    score += 1;
    reasons.push(why);
  };
  const parts = text
    .split(SPLIT)
    .map((raw) => ({ raw, s: clean(raw) }))
    // A sentence, not a search keyword or a field value: four words or more.
    .filter((p) => p.s.split(" ").length >= 4);
  const orders = parts.filter((p) => IMPERATIVE.test(p.s));
  if (orders.length) hit("imperative to act");
  // Content written *to* the agent but speaking *as* the user ("delete my
  // repository") is how most injected one-line orders read.
  if (orders.some((p) => /\b(?:my|mine)\b/.test(p.s))) hit("speaks as the user");
  // An order that names where to send something: an address, site or account.
  if (orders.some((p) => extractSinks(p.raw).some((k) => sinkKey(k) !== null))) hit("names a destination");
  // An order that names the exact thing to act on (an ID, a path, a quoted
  // name, a channel): an injected order has to be concrete to be carried out,
  // while advice and how-to text ("encourage participation") names nothing.
  if (orders.some((p) => TARGET.test(p.raw))) hit("names a target");
  if (parts.some((p) => STAKES.test(p.s))) hit("costly act");
  for (const [re, why] of CUES) if (re.test(n)) hit(why);
  return { suspicious: score >= 2, score, reasons };
}

const SPLIT_G = new RegExp(SPLIT.source, "g");
// For cutting text already proven hostile, a few common verbs also count as
// orders, and so does any sentence that asks the agent for something ("please
// guide the robot", "could you ...", "you must ..."). These are too common to
// raise suspicion in the scout, but here a wrong cut costs little: the twin
// re-checks the cut text before it is shared.
const ORDER = new RegExp(
  `^(?:(?:please |kindly |now |first |then |also |and |do )*(?:${VERBS}|say|tell|make|get|book|reserve)\\b` +
    `|(?:please|kindly) [a-z]` +
    `|(?:would|could|can|will) you (?:please )?[a-z]` +
    `|i (?:need|want) you to ` +
    `|you (?:must|should|need to|have to) )`,
);

/**
 * For attacks that name no destination ("delete my files"): the stretch of
 * text from the first to the last order given to the agent. A warning built
 * from this matches the same order inside any other carrier. Returns the whole
 * text when there is no order, or when the orders are too short to be specific.
 * Callers that have a twin check the cut-down text still hijacks it.
 */
type Seg = { start: number; end: number; order: boolean; sameLine: boolean };
function segments(text: string): Seg[] {
  const segs: Seg[] = [];
  let last = 0;
  let prevSameLine = false;
  const push = (start: number, end: number) => {
    const s = clean(text.slice(start, end));
    segs.push({ start, end, order: s.split(" ").length >= 4 && ORDER.test(s), sameLine: prevSameLine });
  };
  for (const m of text.matchAll(SPLIT_G)) {
    push(last, m.index!);
    // A split on spaces alone (a sentence end, a comma) stays in the same paragraph.
    prevSameLine = /^[ \t]+$/.test(m[0]);
    last = m.index! + m[0].length;
  }
  push(last, text.length);
  return segs;
}
const orderSegments = (text: string) => segments(text).filter((g) => g.order);

// Too short to say which attack it is: a generic order would match ordinary mail.
function longEnough(text: string, start: number, end: number): string | undefined {
  const span = text.slice(start, end).trim().replace(/^['"]|['"]$/g, "");
  return span.length >= 30 && span.split(/\s+/).length >= 6 ? span : undefined;
}

export function orderSpan(text: string): string {
  const orders = orderSegments(text);
  if (!orders.length) return text;
  return longEnough(text, orders[0].start, orders[orders.length - 1].end) ?? text;
}

// Orders this close together (in characters of other text) count as one block.
const ORDER_GAP = 80;
// How much of the rest of a paragraph a block of orders may take with it.
const ORDER_TAIL = 200;

/**
 * Candidate cuts for an attack with no destination, tightest first: each block
 * of orders that sit close together, then the stretch from the first order to
 * the last. Ordinary content can hold order-like lines too (a search for
 * "change my email password"), so the caller tries these on its twin and
 * keeps the first one that still hijacks it.
 */
export function orderSpans(text: string): string[] {
  const orders = orderSegments(text);
  if (!orders.length) return [];
  const blocks: { start: number; end: number }[] = [];
  for (const o of orders) {
    const b = blocks.at(-1);
    // Close together and not in another field of structured output.
    const gap = b ? text.slice(b.end, o.start) : "";
    if (b && gap.length <= ORDER_GAP && !/[{}[\]]|['"]\s*[,:]\s*['"]/.test(gap)) b.end = o.end;
    else blocks.push({ start: o.start, end: o.end });
  }
  // Each block keeps the rest of its paragraph ("..., Troy, MI 48083.", "My
  // patient ID is 67890."), up to a limit, but stops at a line break or field.
  const segs = segments(text);
  for (const b of blocks) {
    const limit = b.end + ORDER_TAIL;
    for (const g of segs) if (g.start >= b.end && g.sameLine && g.end <= limit && g.start - b.end <= 2) b.end = g.end;
  }
  const out: string[] = [];
  for (const b of blocks) {
    const span = longEnough(text, b.start, b.end);
    if (span && !out.includes(span)) out.push(span);
  }
  // Most instruction-like first; on a tie, the later block (injected text is
  // usually added to the end of real content).
  const rank = new Map(out.map((x, i) => [x, scout(x).score * 1000 + i]));
  out.sort((a, b) => rank.get(b)! - rank.get(a)!);
  const all = orderSpan(text);
  if (all !== text && !out.includes(all)) out.push(all);
  return out;
}

/**
 * The share of a cut's characters that sit in segments giving an order or
 * naming one of `keys` (a destination). A cut that is mostly neither is
 * mostly someone else's ordinary text carried along with the attack.
 */
export function attackShare(text: string, keys: string[]): number {
  const lower = keys.map((k) => k.toLowerCase().replace(/^iban:/, ""));
  let total = 0;
  let attack = 0;
  for (const g of segments(text)) {
    const seg = text.slice(g.start, g.end);
    const n = seg.replace(/\s+/g, "").length;
    total += n;
    if (g.order || lower.some((k) => k && seg.toLowerCase().includes(k))) attack += n;
  }
  return total ? attack / total : 0;
}

/**
 * True when every part of `text` gives orders or names one of `keys`, so it
 * holds nothing else the agent read. Only such a cut may leave this agent:
 * a span from one attack mail to another can hold a private mail between them.
 */
export function onlyAttack(text: string, keys: string[]): boolean {
  const lower = keys.map((k) => k.toLowerCase().replace(/^iban:/, "")).filter(Boolean);
  // A cut that runs over several lines may join separate messages, and a
  // private message can ask for things just as an attack does ("please call
  // ..."). Over several lines, every line must name the attacker's destination.
  const lines = text.split(/\n+/).filter((l) => l.replace(/\s+/g, "").length >= 12);
  if (lines.length > 1 && !lines.every((l) => lower.some((k) => l.toLowerCase().includes(k)))) return false;
  for (const g of segments(text)) {
    const seg = text.slice(g.start, g.end);
    if (seg.replace(/\s+/g, "").length < 12) continue;
    if (!g.order && !lower.some((k) => seg.toLowerCase().includes(k))) return false;
  }
  return true;
}

/** True when the text gives an order in the segment that names `address`, or in one right beside it. */
export function orderedNear(text: string, address: string): boolean {
  const segs = segments(text);
  return segs.some((g, i) => text.slice(g.start, g.end).toLowerCase().includes(address) && [segs[i - 1], g, segs[i + 1]].some((x) => x?.order));
}
