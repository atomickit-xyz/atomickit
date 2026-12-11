// Deterministic PQ vectors from this SDK (JSON on stdout) for cross-library known-answer checks.
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { deriveSchemeSeed, pqKeygen, pqSign } from "../dist/index.js";
const hex = (b) => Buffer.from(b).toString("hex");
const out = { "ml-dsa-44": [], "slh-dsa-sha2-128s": [], "slh-dsa-shake-128s": [] };
for (let i = 0; i < 4; i++) {
  const master = new Uint8Array(32).map((_, j) => (i * 31 + j * 7) & 0xff);
  const digest = new Uint8Array(32).map((_, j) => (i * 13 + j * 3 + 1) & 0xff);
  for (const s of Object.keys(out)) {
    const kp = pqKeygen(s, master);
    const v = { derivedSeed: hex(deriveSchemeSeed(master, s)), publicKey: hex(kp.publicKey), secretKey: hex(kp.secretKey), digest: hex(digest), signature: hex(pqSign(s, kp.secretKey, digest)) };
    if (s === "ml-dsa-44") v.deterministicSignature = hex(ml_dsa44.sign(digest, kp.secretKey, { extraEntropy: false }));
    out[s].push(v);
  }
}
console.log(JSON.stringify(out));
