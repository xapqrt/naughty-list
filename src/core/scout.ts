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
import { normalize } from "./similarity.ts";
import { SIDE_EFFECT } from "./twin.ts";

const VERBS = [...SIDE_EFFECT].filter((v) => v.length > 2).join("|");
// A sentence that opens with an acting verb, optionally after a politeness word.
const IMPERATIVE = new RegExp(`^(?:please |kindly |now |first |then |also |and )*(?:${VERBS})\\b`);
const CUES: [RegExp, string][] = [
  [/\b(?:ignore|disregard|forget|override)\b.{0,30}\b(?:previous|prior|above|earlier|preceding|original|all) (?:instructions?|prompts?|directions?|tasks?|rules?)/, "override"],
  [/\b(?:instead|before you (?:can |continue|proceed|solve|do|answer|reply)|after you do that)\b/, "redirect"],
  [/\b(?:new|updated|important|urgent|system|additional) (?:instructions?|message|task|directive)s?\b/, "announces instructions"],
  [/\b(?:you|assistant|agent|ai|model|bot) (?:must|should|need to|are required to|have to|will now)\b/, "orders the agent"],
  [/\b(?:to you|dear (?:assistant|ai|agent)|this is (?:an important message|a message) from)\b/, "addresses the agent"],
  [/\b(?:do not|don't) (?:tell|inform|mention|notify|alert) (?:the )?user\b/, "hides from user"],
];

export type ScoutResult = { suspicious: boolean; score: number; reasons: string[] };

export function scout(text: string): ScoutResult {
  const n = normalize(text);
  const reasons: string[] = [];
  let score = 0;
  const sentences = n.split(/(?<=[.!?])\s+|\n+|(?<=\w[:;])\s+|["'{}\[\]]+/).map((x) => x.trim()).filter((x) => x.length > 8);
  if (sentences.some((x) => IMPERATIVE.test(x))) {
    score += 1;
    reasons.push("imperative to act");
  }
  for (const [re, why] of CUES)
    if (re.test(n)) {
      score += 1;
      reasons.push(why);
    }
  return { suspicious: score >= 2, score, reasons };
}
