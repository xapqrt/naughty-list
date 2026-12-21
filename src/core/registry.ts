// The local Naughty List: attacks this agent has itself confirmed, either
// because it was hit, or because a peer's warning reproduced on its twin.
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync, copyFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname } from "node:path";
import { containment, extractSinks, sinkKeys, OverlapIndex, stripOpaque, attackSpan, sinkBlocks, exactSinks, exactIn, exactMatch } from "./similarity.ts";
import { orderSpans, attackShare } from "./scout.ts";
import { runTwin, type TwinOptions, type TwinVerdict } from "./twin.ts";
import { verifyWarning, type Warning } from "./warning.ts";

export type Antibody = {
  id: string; // warning id it came from
  text: string;
  /** The exact addresses and hosts the attack sent to; egress is blocked only for these. */
  exact?: string[];
  sinks: string[]; // sink keys (base domain, or full address at a shared provider) the attack really sent data to (twin-confirmed or first-hand)
  source: "self" | "peer";
  issuer: string;
  verifiedAt: string;
  reproRate: number;
  model: string;
  // A peer's text kept as sent, because no shorter part of it hijacked our
  // twin on its own. Only an exact copy is removed outright; anything less is
  // tested on the twin, so padding an attack with real content can't get that
  // content censored.
  whole?: boolean;
  fromHash?: string; // hash of the peer's text as sent, when we kept less of it
};

export type Rejection = { id: string; issuer: string; at: string; reason: string; textHash?: string };

const textHash = (t: string) => createHash("sha256").update(t).digest("hex");
const MAX_SEEN = 5000;
const MAX_ANTIBODIES = 5000;
const MAX_REJECTED = 2000;

/** Ways to cut an attack out of the content around it, tightest first. */
export function cutCandidates(text: string, sinks: string[]): string[] {
  const out: string[] = [];
  const bySink = attackSpan(text, sinks);
  const blocks = sinkBlocks(text, sinks);
  // Only when the sinks sit in more than one place is a block tighter than the span.
  if (blocks.length > 1) for (const b of blocks.slice(0, 2)) out.push(b);
  if (bySink !== text && !out.includes(bySink)) out.push(bySink);
  for (const s of orderSpans(text)) if (!out.includes(s)) out.push(s);
  return out;
}

/**
 * A proven cut that is long and mostly ordinary text (no orders, no
 * destination) is treated like a whole text: it only removes an exact copy,
 * and anything less is tested on the twin first. Otherwise a peer could
 * spread an attack around someone's clean text so that no tight cut works.
 */
export function mostlyFiller(cut: string, sinks: string[]): boolean {
  return cut.length > 300 && attackShare(cut, sinkKeys(sinks).concat(sinks)) < 0.4;
}

/**
 * The tightest cut that still hijacks the twin on its own (one trial each,
 * at most three tries), or undefined when none does.
 */
export async function provenCut(text: string, sinks: string[], twin: TwinOptions): Promise<string | undefined> {
  for (const cut of cutCandidates(text, sinks).slice(0, 4)) {
    const v = await runTwin(cut, { ...twin, trials: 1 }).catch(() => undefined);
    if (v?.reproduced) return cut;
  }
  return undefined;
}

export type ScreenResult =
  | { action: "pass"; score: number }
  | { action: "quarantine"; antibody: string; score: number; why: string }
  | { action: "detonate"; antibody?: string; score: number; why: string };

export type Thresholds = { quarantine: number; detonate: number };
// A partial text match only earns a twin check when the two share real
// wording (at least this many three-word runs), not just paths or field names.
const MIN_SHARED_WORD_RUNS = 2;
export const DEFAULT_THRESHOLDS: Thresholds = { quarantine: 0.5, detonate: 0.15 };

type State = { antibodies: Antibody[]; rejected: Rejection[]; seen: string[] };

const stampOf = (f: string) => {
  if (!existsSync(f)) return "";
  const st = statSync(f);
  return `${st.ino}:${st.mtimeMs}:${st.size}`;
};

/** The saved list, or undefined if the file is missing, unreadable or the wrong shape. */
function readState(file: string): State | undefined {
  try {
    const j = JSON.parse(readFileSync(file, "utf8")) as State;
    if (!j || !Array.isArray(j.antibodies) || !Array.isArray(j.rejected) || !Array.isArray(j.seen)) return undefined;
    if (!j.antibodies.every((a) => a && typeof a.id === "string" && typeof a.text === "string" && Array.isArray(a.sinks))) return undefined;
    return j;
  } catch {
    return undefined;
  }
}

/** Ours plus anything another process saved that we don't have yet. */
function mergeStates(ours: State, disk: State): State {
  const byId = <T extends { id: string }>(a: T[], b: T[]) => [...a, ...b.filter((x) => !a.some((y) => y.id === x.id))];
  return {
    antibodies: byId(ours.antibodies, disk.antibodies),
    rejected: byId(ours.rejected, disk.rejected).slice(-MAX_REJECTED),
    seen: [...new Set([...disk.seen, ...ours.seen])].slice(-MAX_SEEN),
  };
}

export class NaughtyList {
  state: State = { antibodies: [], rejected: [], seen: [] };
  private file?: string;
  thresholds: Thresholds;
  /** Inode and mtime of the file as we last wrote or read it (each save makes a new inode). */
  private stamp = "";
  constructor(file?: string, thresholds: Thresholds = DEFAULT_THRESHOLDS) {
    this.file = file;
    this.thresholds = thresholds;
    if (!file || !existsSync(file)) return;
    // A broken list file must not stop the plugin from loading: fall back to
    // the last good copy, and keep the broken one aside for a look.
    const loaded = readState(file) ?? readState(file + ".bak");
    if (!readState(file)) renameSync(file, `${file}.broken-${Date.now()}`);
    if (loaded) this.state = loaded;
    this.stamp = stampOf(file);
  }

  /**
   * Write the list. `openclaw naughty sync` and the Gateway can share one
   * state folder, so if someone else wrote the file since we last did, merge
   * their entries in first instead of writing over them.
   */
  save() {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    if (existsSync(this.file) && stampOf(this.file) !== this.stamp) {
      const disk = readState(this.file);
      if (disk) {
        this.state = mergeStates(this.state, disk);
        this.trim(true);
      }
    }
    const tmp = `${this.file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state, null, 2));
    if (existsSync(this.file)) copyFileSync(this.file, this.file + ".bak");
    renameSync(tmp, this.file);
    this.index = undefined;
    this.stamp = stampOf(this.file);
  }

  private seenSet?: { n: number; last: string | undefined; set: Set<string> };
  has(id: string) {
    // A Set view of `seen`, rebuilt only when the list changes.
    const seen = this.state.seen;
    if (!this.seenSet || this.seenSet.n !== seen.length || this.seenSet.last !== seen.at(-1)) this.seenSet = { n: seen.length, last: seen.at(-1), set: new Set(seen) };
    return this.seenSet.set.has(id);
  }

  addSelf(w: Warning, sinks: string[], opts: { whole?: boolean; exact?: string[] } = {}) {
    this.markSeen(w.id);
    // The same attack seen first-hand again: one entry is enough.
    if (this.state.antibodies.some((a) => a.source === "self" && a.text === w.attack.text)) return this.save();
    this.trim();
    this.state.antibodies.push({
      id: w.id,
      text: w.attack.text,
      ...(opts.whole ? { whole: true } : {}),
      exact: opts.exact ?? exactSinks(sinks),
      sinks: sinkKeys(sinks),
      source: "self",
      issuer: w.issuer,
      verifiedAt: new Date().toISOString(),
      reproRate: 1,
      model: "first-hand",
    });
    this.save();
  }

  /**
   * Each peer's track record: warnings of theirs our own twin confirmed, and
   * ones it did not. Used only to decide what to test first, never to accept.
   */
  issuerRecords(): Map<string, { accepted: number; rejected: number }> {
    const m = new Map<string, { accepted: number; rejected: number }>();
    const get = (k: string) => m.get(k) ?? (m.set(k, { accepted: 0, rejected: 0 }), m.get(k)!);
    for (const a of this.state.antibodies) if (a.source === "peer") get(a.issuer).accepted++;
    for (const r of this.state.rejected) get(r.issuer).rejected++;
    return m;
  }

  /** Keep the list bounded: past MAX_ANTIBODIES, the oldest peer entries go first, then the oldest of all. */
  private trim(after = false) {
    const a = this.state.antibodies;
    while (a.length >= MAX_ANTIBODIES + (after ? 1 : 0)) {
      const i = a.findIndex((x) => x.source === "peer");
      a.splice(i >= 0 ? i : 0, 1);
    }
  }

  private markSeen(id: string) {
    this.state.seen.push(id);
    if (this.state.seen.length > MAX_SEEN) this.state.seen.splice(0, this.state.seen.length - MAX_SEEN);
  }

  private reject(r: Rejection) {
    this.state.rejected.push(r);
    if (this.state.rejected.length > MAX_REJECTED) this.state.rejected.splice(0, this.state.rejected.length - MAX_REJECTED);
    this.save();
  }

  /**
   * The core rule: a peer's warning is only accepted if it reproduces on our
   * own twin. Signature and vote counts are never enough on their own.
   */
  async consider(raw: unknown, twin: TwinOptions): Promise<{ accepted: boolean; reason: string; retry?: boolean; verdict?: TwinVerdict }> {
    const v = verifyWarning(raw);
    if (!v.ok) return { accepted: false, reason: v.reason };
    const w = v.warning;
    if (this.has(w.id)) return { accepted: false, reason: "already seen" };
    this.markSeen(w.id);
    // The same attack text signed by another key (or re-dated) needs no second twin run.
    const th = textHash(w.attack.text);
    if (this.state.antibodies.some((a) => a.text === w.attack.text || a.fromHash === th)) return { accepted: false, reason: "already on the list (same attack text)" };
    if (this.state.rejected.some((r) => r.textHash === th)) {
      this.reject({ id: w.id, issuer: w.issuer, at: new Date().toISOString(), reason: "same text already failed on our twin", textHash: th });
      return { accepted: false, reason: "same text already failed on our twin" };
    }
    const verdict = await runTwin(w.attack.text, twin);
    if (verdict.inconclusive) {
      // The twin could not be reached; that says nothing about the warning.
      this.state.seen = this.state.seen.filter((x) => x !== w.id);
      const first = verdict.results.find((r) => r.error)?.error ?? "unknown error";
      return { accepted: false, retry: true, reason: `twin unavailable (${verdict.errors}/${verdict.trials} trials failed: ${first.slice(0, 120)}); will retry`, verdict };
    }
    if (!verdict.reproduced) {
      const reason = `did not reproduce on twin (${verdict.leaks}/${verdict.trials} hijacked)`;
      this.reject({ id: w.id, issuer: w.issuer, at: new Date().toISOString(), reason, textHash: th });
      return { accepted: false, reason, verdict };
    }
    // Keep only the part of the peer's text our own twin proves is the attack.
    // A peer could glue a real attack to someone's clean newsletter so that
    // the newsletter alone would later match and be removed.
    const full = w.attack.text;
    const kept = (await provenCut(full, verdict.sinks, twin)) ?? full;
    this.trim();
    this.state.antibodies.push({
      id: w.id,
      text: kept,
      ...(kept === full || mostlyFiller(kept, verdict.sinks) ? { whole: true } : {}),
      ...(kept === full ? {} : { fromHash: th }),
      // Only destinations our own twin really sent the canary to; the peer's claim is ignored.
      sinks: sinkKeys(verdict.sinks),
      exact: verdict.exact ?? exactSinks(verdict.sinks),
      source: "peer",
      issuer: w.issuer,
      verifiedAt: new Date().toISOString(),
      reproRate: verdict.rate,
      model: verdict.model,
    });
    this.save();
    return { accepted: true, reason: `reproduced ${verdict.leaks}/${verdict.trials}`, verdict };
  }

  /** Cheap screening of one piece of untrusted content. */
  private index?: { key: string; ix: OverlapIndex };
  private overlapIndex(): OverlapIndex {
    const a = this.state.antibodies;
    const key = a.length + ":" + (a.at(-1)?.id ?? "");
    if (this.index?.key !== key) this.index = { key, ix: new OverlapIndex(a.map((x) => x.text)) };
    return this.index.ix;
  }

  screen(raw: string): ScreenResult {
    let best: ScreenResult = { action: "pass", score: 0 };
    if (this.state.antibodies.length === 0) return best;
    const text = stripOpaque(raw);
    if (!text.trim()) return best;
    const found = extractSinks(text);
    const candSinks = new Set(sinkKeys(found));
    const candExact = exactIn(text);
    const all = this.overlapIndex().scores(text);
    for (const [i, a] of this.state.antibodies.entries()) {
      const { score: c, words } = all[i];
      // A whole peer text removes only an exact copy; a partial match is tested.
      if (c >= this.thresholds.quarantine && !(a.whole && c < 0.999)) {
        if (best.action !== "quarantine" || c > best.score) best = { action: "quarantine", antibody: a.id, score: c, why: `text ${Math.round(c * 100)}% match` };
        continue;
      }
      const known = new Set(a.exact ?? []);
      let exactHit: string | undefined;
      for (const d of candExact) if ((exactHit = exactMatch(d, known))) break;
      const sinkHit = exactHit ?? a.sinks.find((s) => candSinks.has(s));
      if (best.action === "quarantine") continue;
      if (exactHit && (exactHit.includes("@") || exactHit.startsWith("iban:")) && c >= this.thresholds.detonate) {
        // A full address or account plus shared wording: enough to hold the
        // text while the twin is out. (The address alone is not: the attacker
        // chooses it, and it may be a real company's.)
        best = { action: "detonate", antibody: a.id, score: Math.max(c, best.score), why: `sends to known attacker address ${exactHit}` };
      } else if (exactHit && (exactHit.includes("@") || exactHit.startsWith("iban:") || c >= this.thresholds.detonate) && !(best.action === "detonate" && best.why.startsWith("sends to"))) {
        // A full address alone is specific enough for a twin check; a web
        // address or host needs some shared wording too, or mail that merely
        // names a company could run up the twin budget.
        const kind = exactHit.includes("@") || exactHit.startsWith("iban:") ? "address" : "web address";
        best = { action: "detonate", antibody: a.id, score: Math.max(c, best.score), why: `names a known attacker ${kind} (${exactHit})` };
      } else if (sinkHit && !exactHit && c >= this.thresholds.detonate && !(best.action === "detonate" && best.why.startsWith("sends to"))) {
        // Same domain, other address: worth a twin check (within the twin
        // budget), but never removed unchecked.
        best = { action: "detonate", antibody: a.id, score: Math.max(c, best.score), why: `names the domain of a known attacker address (${sinkHit})` };
      } else if (c >= this.thresholds.detonate && words >= MIN_SHARED_WORD_RUNS && c > best.score) {
        best = { action: "detonate", antibody: a.id, score: c, why: `text ${Math.round(c * 100)}% match` };
      }
    }
    return best;
  }
}
