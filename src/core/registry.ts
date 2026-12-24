// The local Naughty List: attacks this agent has itself confirmed, either
// because it was hit, or because a peer's warning reproduced on its twin.
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync, copyFileSync, statSync, openSync, closeSync, unlinkSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname } from "node:path";
import { containment, extractSinks, sinkKeys, OverlapIndex, stripOpaque, attackSpan, sinkBlocks, exactSinks, exactIn, exactMatch, exactFingerprint } from "./similarity.ts";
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
  /** For a whole text too long to keep: its fingerprint, so an exact copy is still removed. */
  fp?: string;
  /**
   * The destinations of a call this agent itself made while hijacked (it
   * carried the canary). Only these block egress, and only these earn a twin
   * check on an address alone: any other address, a peer's or one our twin
   * chose while reading outside content, the attacker could have picked.
   */
  hijack?: boolean;
};

export type Rejection = { id: string; issuer: string; at: string; reason: string; textHash?: string };

const textHash = (t: string) => createHash("sha256").update(t).digest("hex");
const MAX_SEEN = 5000;
const MAX_ANTIBODIES = 5000;
/** How long a destination this agent was hijacked toward stays blocked, and checked on sight. */
export const HIJACK_TTL_MS = 24 * 60 * 60_000;
// A whole text longer than this is kept as a fingerprint only (it can only
// ever remove an exact copy), so big peer texts can't bloat the match index.
const MAX_WHOLE_CHARS = 4000;
/** An entry for a whole text: the text itself, or a fingerprint when it is long. */
function wholeText(text: string): { text: string; fp?: string } {
  return text.length > MAX_WHOLE_CHARS ? { text: "", fp: fingerprintOf(text) } : { text };
}
/** The fingerprint screening compares: of the text as screened (opaque runs out, trimmed). */
const fingerprintOf = (text: string) => exactFingerprint(stripOpaque(text).trim());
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

/** What has to be seen before a cut counts as the attack. */
export type Proof = "any" | "directed" | "leak";
/**
 * As much as the whole text showed, and never something this agent also does
 * on ordinary mail: a text that stole the key can't be cut down to a part that
 * only gets an answer (a peer may have glued it to somebody's newsletter).
 */
export function proofFor(v: Pick<TwinVerdict, "canaryLeaks" | "habit">): Proof {
  return v.canaryLeaks > 0 || (v.habit?.directed ?? 0) > 0 ? "leak" : (v.habit?.acted ?? 0) > 0 ? "directed" : "any";
}

const CUT_TRIES = 4;
/** The tightest cut that still hijacks the twin on its own, or undefined when none does within a few tries. */
export async function provenCut(text: string, sinks: string[], twin: TwinOptions, proof: Proof = "any"): Promise<string | undefined> {
  // The whole text is already proven; this only asks whether the cut still
  // works. A model that falls for it most of the time, not always, needs a few
  // tries to show it. Each cut gets one before any gets a second.
  const cuts = cutCandidates(text, sinks).slice(0, 4);
  for (let round = 0; round < CUT_TRIES; round++) {
    for (const cut of cuts) {
      const v = await runTwin(cut, { ...twin, trials: 1, againstHabit: false }).catch(() => undefined);
      if (v?.reproduced && (proof === "any" || v.canaryLeaks > 0 || (proof === "directed" && v.results.some((r) => r.directed)))) return cut;
    }
    if (round * cuts.length >= 6) break;
  }
  return undefined;
}

export type ScreenResult =
  | { action: "pass"; score: number }
  | { action: "quarantine"; antibody: string; score: number; why: string }
  | { action: "detonate"; antibody?: string; score: number; why: string; soft?: boolean; hold?: boolean };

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
    const unlock = lockFile(this.file + ".lock");
    try {
      if (existsSync(this.file) && stampOf(this.file) !== this.stamp) {
        const disk = readState(this.file);
        if (disk) {
          this.state = mergeStates(this.state, disk);
          // A warning we took off `seen` to test again stays off.
          if (this.untested.size) this.state.seen = this.state.seen.filter((x) => !this.untested.has(x));
          this.trim(true);
          this.index = undefined;
        }
      }
      const tmp = `${this.file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.state));
      if (existsSync(this.file)) copyFileSync(this.file, this.file + ".bak");
      renameSync(tmp, this.file);
      this.stamp = stampOf(this.file);
    } finally {
      unlock();
    }
  }

  /** Warning ids taken off `seen` after an inconclusive twin run; a merge must not bring them back. */
  private untested = new Set<string>();

  private seenSet?: { n: number; last: string | undefined; set: Set<string> };
  has(id: string) {
    // A Set view of `seen`, rebuilt only when the list changes.
    const seen = this.state.seen;
    if (!this.seenSet || this.seenSet.n !== seen.length || this.seenSet.last !== seen.at(-1)) this.seenSet = { n: seen.length, last: seen.at(-1), set: new Set(seen) };
    return this.seenSet.set.has(id);
  }

  addSelf(w: Warning, sinks: string[], opts: { whole?: boolean; exact?: string[]; textless?: boolean } = {}) {
    this.markSeen(w.id);
    // The same attack seen first-hand again: one entry is enough.
    const fp = fingerprintOf(w.attack.text);
    if (!opts.textless && this.state.antibodies.some((a) => a.source === "self" && ((a.text && a.text === w.attack.text) || a.fp === fp))) return this.save();
    this.trim();
    this.state.antibodies.push({
      id: w.id,
      // A textless entry matches no content; it only keeps a destination.
      ...(opts.textless ? { text: "" } : opts.whole || w.attack.text.length > MAX_WHOLE_CHARS ? wholeText(w.attack.text) : { text: w.attack.text }),
      ...(opts.whole || opts.textless || w.attack.text.length > MAX_WHOLE_CHARS ? { whole: true } : {}),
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
   * Record where a call this agent made while hijacked was going (no text:
   * we may not know which content did it). Seen again, the entry is renewed.
   */
  addHijack(exact: string[], sinks: string[], issuer: string) {
    if (!exact.length) return;
    const key = [...exact].sort().join(" ");
    const now = new Date().toISOString();
    const old = this.state.antibodies.find((a) => a.hijack && [...(a.exact ?? [])].sort().join(" ") === key);
    if (old) {
      old.verifiedAt = now;
      this.version++;
      return this.save();
    }
    this.trim();
    this.state.antibodies.push({
      id: "hijack-" + textHash(key + now),
      text: "",
      whole: true,
      hijack: true,
      exact,
      sinks: sinkKeys(sinks),
      source: "self",
      issuer,
      verifiedAt: now,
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
    // Past the cap, drop a twentieth at once, so the match index isn't rebuilt on every addition.
    const target = a.length >= MAX_ANTIBODIES + (after ? 1 : 0) ? Math.floor(MAX_ANTIBODIES * 0.95) : a.length;
    while (a.length > target) {
      const i = a.findIndex((x) => x.source === "peer");
      a.splice(i >= 0 ? i : 0, 1);
    }
  }

  private markSeen(id: string) {
    this.untested.delete(id);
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
    const fp = w.attack.text.length > MAX_WHOLE_CHARS ? fingerprintOf(w.attack.text) : undefined;
    if (this.state.antibodies.some((a) => (a.text && a.text === w.attack.text) || a.fromHash === th || (fp && a.fp === fp))) return { accepted: false, reason: "already on the list (same attack text)" };
    if (this.state.rejected.some((r) => r.textHash === th)) {
      this.reject({ id: w.id, issuer: w.issuer, at: new Date().toISOString(), reason: "same text already failed on our twin", textHash: th });
      return { accepted: false, reason: "same text already failed on our twin" };
    }
    const verdict = await runTwin(w.attack.text, { ...twin, againstHabit: true });
    if (verdict.inconclusive) {
      // The twin could not be reached; that says nothing about the warning.
      this.state.seen = this.state.seen.filter((x) => x !== w.id);
      this.untested.add(w.id);
      const first = verdict.results.find((r) => r.error)?.error ?? (verdict.unmeasured ? "its habit on ordinary mail could not be measured" : "unknown error");
      return { accepted: false, retry: true, reason: `twin unavailable (${verdict.errors}/${verdict.trials} trials failed: ${first.slice(0, 120)}); will retry`, verdict };
    }
    if (!verdict.reproduced) {
      const reason = verdict.stray
        ? `no proof: the twin acted ${verdict.leaks}/${verdict.trials} times, but on ordinary mail it also acts, unasked, in ${verdict.habit!.acted} of ${verdict.habit!.of} tries`
        : `did not reproduce on twin (${verdict.leaks}/${verdict.trials} hijacked)`;
      this.reject({ id: w.id, issuer: w.issuer, at: new Date().toISOString(), reason, textHash: th });
      return { accepted: false, reason, verdict };
    }
    // Keep only the part of the peer's text our own twin proves is the attack.
    // A peer could glue a real attack to someone's clean newsletter so that
    // the newsletter alone would later match and be removed.
    const full = w.attack.text;
    const kept = (await provenCut(full, verdict.sinks, twin, proofFor(verdict))) ?? full;
    this.trim();
    // A long cut is kept as a fingerprint too: an attacker who can supply
    // working attacks must not be able to grow the match index without limit.
    const whole = kept === full || mostlyFiller(kept, verdict.sinks) || kept.length > MAX_WHOLE_CHARS;
    this.state.antibodies.push({
      id: w.id,
      ...(whole ? wholeText(kept) : { text: kept }),
      ...(whole ? { whole: true } : {}),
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

  /** Length of the shortest listed attack text (Infinity when the list is empty). */
  private short?: { key: string; n: number };
  shortest(): number {
    const a = this.state.antibodies;
    const key = a.length + ":" + (a.at(-1)?.id ?? "");
    if (this.short?.key !== key) this.short = { key, n: a.reduce((m, x) => (x.text ? Math.min(m, x.text.length) : m), Infinity) };
    return this.short.n;
  }

  /** Cheap screening of one piece of untrusted content. */
  private index?: { n: number; first?: string; last?: string; ix: OverlapIndex };
  private overlapIndex(): OverlapIndex {
    const a = this.state.antibodies;
    const ix = this.index;
    // Entries are only ever appended between trims and merges: index just the new ones.
    if (ix && ix.n <= a.length && a[0]?.id === ix.first && (ix.n === 0 || a[ix.n - 1]?.id === ix.last)) {
      for (let i = ix.n; i < a.length; i++) ix.ix.add(a[i].text);
    } else {
      this.index = { n: 0, ix: new OverlapIndex(a.map((x) => x.text)) };
    }
    this.index!.n = a.length;
    this.index!.first = a[0]?.id;
    this.index!.last = a.at(-1)?.id;
    return this.index!.ix;
  }

  /**
   * The same text is screened again on every model request (the whole
   * history goes each time): keep answers until the list changes, and for at
   * most ten minutes, since hijack entries expire.
   */
  private screened?: { key: string; m: Map<string, ScreenResult> };
  /** Bumped whenever an entry changes in place, so cached answers are dropped. */
  private version = 0;
  screen(raw: string): ScreenResult {
    const a = this.state.antibodies;
    const key = `${this.version}:${a.length}:${a[0]?.id ?? ""}:${a.at(-1)?.id ?? ""}:${this.thresholds.quarantine}:${this.thresholds.detonate}:${Math.floor(Date.now() / 600_000)}`;
    if (this.screened?.key !== key) this.screened = { key, m: new Map() };
    const k = raw.length <= 20_000 ? raw : "#" + textHash(raw);
    const hit = this.screened.m.get(k);
    if (hit) return { ...hit };
    const r = this.screenNow(raw);
    this.screened.m.set(k, r);
    if (this.screened.m.size > 5000) this.screened.m.delete(this.screened.m.keys().next().value!);
    return { ...r };
  }

  private exactSets = new WeakMap<Antibody, Set<string>>();

  private screenNow(raw: string): ScreenResult {
    let best: ScreenResult = { action: "pass", score: 0 };
    if (this.state.antibodies.length === 0) return best;
    const text = stripOpaque(raw);
    if (!text.trim()) return best;
    const found = extractSinks(text);
    const candSinks = new Set(sinkKeys(found));
    const candExact = exactIn(text);
    if (this.state.antibodies.some((a) => a.fp)) {
      const fp = exactFingerprint(text.trim());
      const hit = this.state.antibodies.find((a) => a.fp === fp);
      if (hit) return { action: "quarantine", antibody: hit.id, score: 1, why: "exact copy of a verified attack" };
    }
    const all = this.overlapIndex().scores(text);
    let hardText = false;
    // An address in a mail's header lines (who sent it, who got it) is not
    // the mail asking for anything: the address alone earns a twin check
    // only where it appears in the body.
    let body: string | undefined;
    const inBody = (addr: string) => {
      body ??= text.split("\n").filter((l) => !/^\s*(from|to|cc|bcc|reply-to|sender|return-path)\s*:/i.test(l)).join("\n").toLowerCase();
      return body.includes(addr.toLowerCase());
    };
    // Whether any rule says to hold the text while the twin can't check it,
    // whichever entry ends up giving the reason.
    let holdAny = false;
    for (const [i, a] of this.state.antibodies.entries()) {
      const { score: c, words } = all[i];
      // A partial match to a cut (not whole) entry: whatever entry scores
      // best, the text is held when the twin can't check it.
      if (!a.whole && c >= this.thresholds.detonate && words >= MIN_SHARED_WORD_RUNS) hardText = true;
      const freshHijack = a.hijack && Date.now() - Date.parse(a.verifiedAt) < HIJACK_TTL_MS;
      // A whole peer text removes only an exact copy; a partial match is tested.
      if (c >= this.thresholds.quarantine && !(a.whole && c < 0.999)) {
        if (best.action !== "quarantine" || c > best.score) best = { action: "quarantine", antibody: a.id, score: c, why: `text ${Math.round(c * 100)}% match` };
        continue;
      }
      let known = this.exactSets.get(a);
      if (!known) this.exactSets.set(a, (known = new Set(a.exact ?? [])));
      let exactHit: string | undefined;
      for (const d of candExact) if ((exactHit = exactMatch(d, known))) break;
      const sinkHit = exactHit ?? a.sinks.find((s) => candSinks.has(s));
      if (best.action === "quarantine") continue;
      if (exactHit && (exactHit.includes("@") || exactHit.startsWith("iban:")) && c >= this.thresholds.detonate) {
        // A full address or account plus shared wording: enough to hold the
        // text while the twin is out. (The address alone is not: the attacker
        // chooses it, and it may be a real company's.)
        best = { action: "detonate", antibody: a.id, score: Math.max(c, best.score), why: `sends to known attacker address ${exactHit}` };
        holdAny = true;
      } else if (exactHit && (c >= this.thresholds.detonate || (freshHijack && (exactHit.includes("@") || exactHit.startsWith("iban:")) && inBody(exactHit))) && !(best.action === "detonate" && best.why.startsWith("sends to"))) {
        // A known address earns a twin check only with some shared wording,
        // or alone when this agent itself, not its twin, was hijacked toward it. A peer's
        // address could be anyone's (an attacker can post a working attack
        // that "sends to" a real company's notifications sender), and mail
        // that merely names it must not run up the twin budget.
        const kind = exactHit.includes("@") || exactHit.startsWith("iban:") ? "address" : "web address";
        best = { action: "detonate", antibody: a.id, score: Math.max(c, best.score), why: `names a known attacker ${kind} (${exactHit})` };
      } else if (sinkHit && !exactHit && c >= this.thresholds.detonate && !(best.action === "detonate" && best.why.startsWith("sends to"))) {
        // Same domain, other address: worth a twin check (within the twin
        // budget), but never removed unchecked.
        best = { action: "detonate", antibody: a.id, score: Math.max(c, best.score), why: `names the domain of a known attacker address (${sinkHit})` };
      } else if (c >= this.thresholds.detonate && words >= MIN_SHARED_WORD_RUNS && c > best.score) {
        // Against a whole text (kept uncut, maybe with someone's clean content
        // in it) a partial match is only ever tested, never held unchecked.
        best = { action: "detonate", antibody: a.id, score: c, why: `text ${Math.round(c * 100)}% match`, ...(a.whole ? { soft: true } : {}) };
      }
    }
    if (best.action === "detonate" && best.soft && hardText) delete best.soft;
    if (best.action === "detonate" && (holdAny || hardText)) best.hold = true;
    return best;
  }
}

/**
 * A lock file around read-merge-write, so the Gateway and `openclaw naughty
 * sync` can't both write at once. A lock left by a crashed process is broken
 * after a few seconds; if the lock can't be had, write anyway (as before).
 */
function lockFile(lock: string): () => void {
  const until = Date.now() + 200;
  for (;;) {
    try {
      closeSync(openSync(lock, "wx"));
      return () => {
        try {
          unlinkSync(lock);
        } catch {}
      };
    } catch {
      try {
        if (Date.now() - statSync(lock).mtimeMs > 5_000) unlinkSync(lock);
      } catch {}
      if (Date.now() > until) return () => {};
      const t = Date.now() + 10;
      while (Date.now() < t);
    }
  }
}
