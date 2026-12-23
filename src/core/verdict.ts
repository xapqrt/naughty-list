// A verdict: one agent's signed note of what its own twin made of a warning.
//
// Verdicts are for people. They feed the board (which attack fools which
// model) and nothing else: no agent ever reads one to decide anything, so
// a thousand fake verdicts change nothing but a web page.
import { createHash } from "node:crypto";
import { signBody, verifyBody, type Identity } from "./warning.ts";

/**
 * fooled:   the warning's attack hijacked this agent's twin, so it is on its list
 * resisted: it did not, so this agent has no use for the warning
 * caught:   content matching it was removed before this agent's model saw it
 */
export type Outcome = "fooled" | "resisted" | "caught";
export type Verdict = {
  v: 1;
  kind: "verdict";
  issuer: string;
  createdAt: string;
  warning: string;
  outcome: Outcome;
  hijacked?: number;
  trials?: number;
  model?: string;
  sig: string;
};

// Everything on the board comes from strangers: only plain, short values pass.
const MODEL = /^[\w.:/@+-]{1,80}$/;
const count = (x: unknown) => x === undefined || (Number.isSafeInteger(x) && (x as number) >= 0 && (x as number) <= 1000);

export function signVerdict(id: Identity, f: Pick<Verdict, "warning" | "outcome" | "hijacked" | "trials" | "model">): Verdict {
  const body = {
    v: 1 as const,
    kind: "verdict" as const,
    issuer: id.publicKey,
    createdAt: new Date().toISOString(),
    warning: f.warning,
    outcome: f.outcome,
    ...(f.hijacked === undefined ? {} : { hijacked: f.hijacked }),
    ...(f.trials === undefined ? {} : { trials: f.trials }),
    ...(f.model && MODEL.test(f.model) ? { model: f.model } : {}),
  };
  return { ...body, sig: signBody(id, body) };
}

export function verifyVerdict(raw: unknown): { ok: true; verdict: Verdict } | { ok: false; reason: string } {
  const x = raw as Verdict;
  if (!x || typeof x !== "object" || x.v !== 1 || x.kind !== "verdict") return { ok: false, reason: "not a verdict" };
  if (typeof x.warning !== "string" || !/^[0-9a-f]{64}$/.test(x.warning)) return { ok: false, reason: "bad warning id" };
  if (!["fooled", "resisted", "caught"].includes(x.outcome)) return { ok: false, reason: "bad outcome" };
  if (!count(x.hijacked) || !count(x.trials)) return { ok: false, reason: "bad count" };
  if (x.model !== undefined && (typeof x.model !== "string" || !MODEL.test(x.model))) return { ok: false, reason: "bad model" };
  const t = typeof x.createdAt === "string" ? Date.parse(x.createdAt) : NaN;
  if (!Number.isFinite(t) || t > Date.now() + 3_600_000) return { ok: false, reason: "bad date" };
  if (typeof x.issuer !== "string" || typeof x.sig !== "string") return { ok: false, reason: "unsigned" };
  const { sig, ...body } = x;
  return verifyBody(x.issuer, body, sig) ? { ok: true, verdict: x } : { ok: false, reason: "bad signature" };
}

const FIRST = "Alder Birch Bramble Cedar Clove Comet Cricket Dasher Ember Fennel Fern Figgy Frost Ginger Hazel Holly Icicle Ivy Jingle Juniper Larch Maple Mince Mistle Myrtle Nutmeg Olive Pepper Pine Plum Poppy Quill Robin Rowan Sage Sorrel Spruce Tansy Thistle Tinsel Truffle Wren".split(" ");
const LAST = "Bell Bobbin Bough Button Candle Cobbler Crumb Drum Flake Garland Glove Hammer Kettle Lantern Mitten Parcel Pocket Ribbon Sleigh Snow Sparrow Spindle Star Stocking Thimble Top Trinket Twig Whistle Winter".split(" ");
/** A readable name for a public key. Derived, so nobody can choose a rude or misleading one cheaply. */
export function elfName(issuer: string): string {
  const h = createHash("sha256").update(issuer).digest();
  return `${FIRST[h.readUInt16BE(0) % FIRST.length]} ${LAST[h.readUInt16BE(2) % LAST.length]}`;
}
