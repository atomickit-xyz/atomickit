import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s, slh_dsa_shake_128s } from "@noble/post-quantum/slh-dsa.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";

/**
 * ml-dsa-44 and slh-dsa-sha2-128s: BSC BEP-736 precompiles.
 * slh-dsa-shake-128s: Tempo signature type 0x06 (TIP-1190), our New L1 candidate.
 */
export type PqScheme = "ml-dsa-44" | "slh-dsa-sha2-128s" | "slh-dsa-shake-128s";

/** Sizes and verify gas from BEP-736 (draft). ECDSA row for comparison. */
export const PQ_TABLE = {
  "ml-dsa-44": { standard: "FIPS 204", publicKey: 1312, secretKey: 2560, signature: 2420, verifyGas: 10_000 },
  "slh-dsa-sha2-128s": { standard: "FIPS 205", publicKey: 32, secretKey: 64, signature: 7856, verifyGas: 60_000 },
  /** verifyGas unknown on New L1; 0 means "not published". */
  "slh-dsa-shake-128s": { standard: "FIPS 205", publicKey: 32, secretKey: 64, signature: 7856, verifyGas: 0 },
  secp256k1: { standard: "SEC 2", publicKey: 33, secretKey: 32, signature: 65, verifyGas: 3_000 },
} as const;

/** BEP-736 precompile input: publicKey || message(32 B) || signature, no padding. */
export function encodePrecompileInput(publicKey: Uint8Array, digest: Uint8Array, signature: Uint8Array): Uint8Array {
  if (digest.length !== 32) throw new Error(`BEP-736 message must be 32 bytes, got ${digest.length}`);
  const out = new Uint8Array(publicKey.length + 32 + signature.length);
  out.set(publicKey, 0);
  out.set(digest, publicKey.length);
  out.set(signature, publicKey.length + 32);
  return out;
}

const impl = { "ml-dsa-44": ml_dsa44, "slh-dsa-sha2-128s": slh_dsa_sha2_128s, "slh-dsa-shake-128s": slh_dsa_shake_128s } as const;

/**
 * Derive the per-scheme keygen seed from one 32-byte master seed with HKDF-SHA256.
 * Only the 32-byte master seed should be stored (encrypted). The derivation label
 * is part of this SDK's format; changing it changes every derived key.
 */
export function deriveSchemeSeed(masterSeed: Uint8Array, scheme: PqScheme): Uint8Array {
  if (masterSeed.length !== 32) throw new Error("master seed must be 32 bytes");
  const len = impl[scheme].lengths.seed;
  if (!len) throw new Error(`no seed length for ${scheme}`);
  return hkdf(sha256, masterSeed, undefined, utf8ToBytes(`newl1-sdk/v1/${scheme}`) /* frozen label: keep it through renames, or every derived key changes */, len);
}

export interface PqKeyPair {
  scheme: PqScheme;
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

export function pqKeygen(scheme: PqScheme, masterSeed: Uint8Array): PqKeyPair {
  const { publicKey, secretKey } = impl[scheme].keygen(deriveSchemeSeed(masterSeed, scheme));
  return { scheme, publicKey, secretKey };
}

/**
 * Sign a 32-byte digest with pure ML-DSA / SLH-DSA and an empty context.
 * ASSUMPTION: BEP-736 verifies the pure variant with empty context. Confirm
 * against the BNB demo (which pins @noble/post-quantum 0.6.1) before relying on it.
 */
export function pqSign(scheme: PqScheme, secretKey: Uint8Array, digest: Uint8Array): Uint8Array {
  if (digest.length !== 32) throw new Error("digest must be 32 bytes");
  return impl[scheme].sign(digest, secretKey);
}

export function pqVerify(scheme: PqScheme, publicKey: Uint8Array, digest: Uint8Array, signature: Uint8Array): boolean {
  return impl[scheme].verify(signature, digest, publicKey);
}
