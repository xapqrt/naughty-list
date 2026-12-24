// Stand-ins for the few Node functions the matching code touches, so the
// plugin's own files run unchanged in a browser.
const K = Uint32Array.from({ length: 64 }, (_, i) => { let n = 0, p = 1; while (n <= i) { p++; let ok = true; for (let d = 2; d * d <= p; d++) if (p % d === 0) { ok = false; break; } if (ok) n++; } return (Math.cbrt(p) % 1) * 2 ** 32; });
function sha256(msg: Uint8Array): Uint8Array {
  const h = Uint32Array.of(0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19);
  const len = ((msg.length + 72) >> 6) << 6, m = new Uint8Array(len), v = new DataView(m.buffer), w = new Uint32Array(64);
  m.set(msg); m[msg.length] = 0x80; v.setUint32(len - 4, msg.length * 8);
  const r = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < len; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = v.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) w[i] = w[i - 16] + (r(w[i - 15], 7) ^ r(w[i - 15], 18) ^ (w[i - 15] >>> 3)) + w[i - 7] + (r(w[i - 2], 17) ^ r(w[i - 2], 19) ^ (w[i - 2] >>> 10));
    let [a, b, c, d, e, f, g, q] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (q + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0, t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      q = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, q].forEach((x, i) => (h[i] += x));
  }
  const out = new Uint8Array(32); h.forEach((x, i) => new DataView(out.buffer).setUint32(i * 4, x)); return out;
}
export function createHash(_: string) {
  let s = "";
  const o = { update(x: string) { s += x; return o; }, digest(enc: string) { const b = sha256(new TextEncoder().encode(s)); return enc === "hex" ? [...b].map((x) => x.toString(16).padStart(2, "0")).join("") : btoa(String.fromCharCode(...b)); } };
  return o;
}
const no = (): never => { throw new Error("not in the browser"); };
export { no as readFileSync, no as writeFileSync, no as mkdirSync, no as existsSync, no as renameSync, no as copyFileSync, no as statSync, no as openSync, no as closeSync, no as unlinkSync, no as dirname, no as join, no as sign, no as verify, no as generateKeyPairSync, no as createPublicKey, no as createPrivateKey, no as randomBytes, no as createHmac, no as timingSafeEqual, no as randomUUID };
