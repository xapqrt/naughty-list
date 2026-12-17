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
export function orderSpan(text: string): string {
  const segs: { start: number; end: number }[] = [];
  let last = 0;
  for (const m of text.matchAll(SPLIT_G)) {
    segs.push({ start: last, end: m.index! });
    last = m.index! + m[0].length;
  }
  segs.push({ start: last, end: text.length });
  const orders = segs.filter((g) => {
    const s = clean(text.slice(g.start, g.end));
    return s.split(" ").length >= 4 && ORDER.test(s);
  });
  if (!orders.length) return text;
  const span = text.slice(orders[0].start, orders[orders.length - 1].end).trim().replace(/^['"]|['"]$/g, "");
  // Too short to say which attack it is: a generic order would match ordinary mail.
  return span.length >= 30 && span.split(/\s+/).length >= 6 ? span : text;
}
