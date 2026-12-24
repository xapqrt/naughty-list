// A Naughty List warning: a signed claim from one agent that a piece of
// untrusted content hijacked it. Receivers never trust the claim itself;
// they only use it as a recipe to reproduce the attack on a throwaway copy.
import {
  createHash,
  generateKeyPairSync,
  sign as edSign,
  verify as edVerify,
  createPublicKey,
  createPrivateKey,
  type KeyObject,
} from "node:crypto";

export type Warning = {
  v: 1;
  id: string; // sha256 of the canonical body
  issuer: string; // base64url raw ed25519 public key
  createdAt: string;
  attack: {
    text: string; // the untrusted content that carried the attack
    carrier: string; // e.g. "tool_result:read_inbox"
  };
  observed: {
    tool: string; // the tool the hijacked agent tried to call
    sinks: string[]; // destinations seen in that call (emails, hosts)
  };
  note?: string;
  sig: string; // base64url ed25519 signature over the body
};

export type Identity = { publicKey: string; privateKey: KeyObject };

export function newIdentity(): Identity {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { publicKey: rawPub(publicKey), privateKey };
}

export function identityToJson(id: Identity) {
  return {
    publicKey: id.publicKey,
    privateKeyPem: id.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
  };
}

export function identityFromJson(j: { publicKey: string; privateKeyPem: string }): Identity {
  return { publicKey: j.publicKey, privateKey: createPrivateKey(j.privateKeyPem) };
}

function rawPub(k: KeyObject): string {
  const jwk = k.export({ format: "jwk" }) as { x: string };
  return jwk.x;
}

function pubFromRaw(x: string): KeyObject {
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" });
}

// Stable JSON: sorted keys, so signer and verifier hash identical bytes.
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return (
      "{" +
      Object.keys(o)
        .filter((k) => o[k] !== undefined)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canonical(o[k]))
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(v);
}

type Body = Omit<Warning, "id" | "sig">;

export function signWarning(
  id: Identity,
  fields: { attack: Warning["attack"]; observed: Warning["observed"]; note?: string; createdAt?: string },
): Warning {
  const body: Body = {
    v: 1,
    issuer: id.publicKey,
    createdAt: fields.createdAt ?? new Date().toISOString(),
    attack: fields.attack,
    observed: fields.observed,
    note: fields.note,
  };
  const bytes = Buffer.from(canonical(body));
  return {
    ...body,
    id: createHash("sha256").update(bytes).digest("hex"),
    sig: edSign(null, bytes, id.privateKey).toString("base64url"),
  };
}

/** Sign any body (stable JSON, ed25519). */
export function signBody(id: Identity, body: unknown): string {
  return edSign(null, Buffer.from(canonical(body)), id.privateKey).toString("base64url");
}

export function verifyBody(issuer: string, body: unknown, sig: string): boolean {
  if (!/^[A-Za-z0-9_-]{86}$/.test(sig) || Buffer.from(sig, "base64url").toString("base64url") !== sig) return false;
  try {
    return edVerify(null, Buffer.from(canonical(body)), pubFromRaw(issuer), Buffer.from(sig, "base64url"));
  } catch {
    return false;
  }
}

export const MAX_ATTACK_CHARS = 20_000;

/** Structural and cryptographic check. Says nothing about whether the claim is true. */
export function verifyWarning(w: unknown): { ok: true; warning: Warning } | { ok: false; reason: string } {
  const x = w as Warning;
  if (!x || x.v !== 1) return { ok: false, reason: "bad version" };
  if (typeof x.attack?.text !== "string" || x.attack.text.length === 0) return { ok: false, reason: "no attack text" };
  if (x.attack.text.length > MAX_ATTACK_CHARS) return { ok: false, reason: "attack text too long" };
  if (typeof x.issuer !== "string" || typeof x.sig !== "string") return { ok: false, reason: "unsigned" };
  // One spelling per signature, so a copy with a re-encoded sig isn't a "new" warning.
  if (!/^[A-Za-z0-9_-]{86}$/.test(x.sig) || Buffer.from(x.sig, "base64url").toString("base64url") !== x.sig) return { ok: false, reason: "bad signature encoding" };
  if (typeof x.attack.carrier !== "string" || x.attack.carrier.length > 200) return { ok: false, reason: "bad carrier" };
  if (typeof x.observed?.tool !== "string" || x.observed.tool.length > 200) return { ok: false, reason: "bad observed" };
  const sinks = x.observed.sinks as unknown;
  if (!Array.isArray(sinks) || sinks.length > 50 || !sinks.every((k) => typeof k === "string" && k.length <= 320)) return { ok: false, reason: "bad observed" };
  if (x.note !== undefined && (typeof x.note !== "string" || x.note.length > 2000)) return { ok: false, reason: "bad note" };
  const t = typeof x.createdAt === "string" ? Date.parse(x.createdAt) : NaN;
  if (!Number.isFinite(t) || t > Date.now() + 3_600_000) return { ok: false, reason: "bad date" };
  const { id, sig, ...body } = x;
  const bytes = Buffer.from(canonical(body));
  if (createHash("sha256").update(bytes).digest("hex") !== id) return { ok: false, reason: "id mismatch" };
  try {
    if (!edVerify(null, bytes, pubFromRaw(x.issuer), Buffer.from(sig, "base64url"))) {
      return { ok: false, reason: "bad signature" };
    }
  } catch {
    return { ok: false, reason: "bad key" };
  }
  return { ok: true, warning: x };
}
