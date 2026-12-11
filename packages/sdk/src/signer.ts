import { privateKeyToAccount } from "viem/accounts";
import { bytesToHex, type Hex } from "viem";
import { pqKeygen, pqSign, pqVerify, type PqScheme } from "./pq.js";

export type SignatureScheme = "secp256k1" | "p256" | "webauthn" | PqScheme | "newl1-pq";

/**
 * One interface for every backend: in-memory keys, keystores, remote and HSM signers.
 * The tx builder hands over a 32-byte digest; the signer never sees the tx.
 */
export interface DigestSigner {
  readonly scheme: SignatureScheme;
  readonly publicKey: Uint8Array;
  /** EVM address, when the scheme maps to one today. */
  readonly address?: Hex;
  signDigest(digest: Uint8Array): Promise<Uint8Array>;
}

export class UnsupportedSchemeError extends Error {
  constructor(scheme: string, reason: string) {
    super(`${scheme}: ${reason}`);
    this.name = "UnsupportedSchemeError";
  }
}

export function secp256k1Signer(privateKey: Hex): DigestSigner {
  const account = privateKeyToAccount(privateKey);
  const publicKey = hexToBytes(account.publicKey);
  return {
    scheme: "secp256k1",
    publicKey,
    address: account.address,
    async signDigest(digest) {
      if (digest.length !== 32) throw new Error("digest must be 32 bytes");
      const sig = await account.sign({ hash: bytesToHex(digest) });
      return hexToBytes(sig);
    },
  };
}

function pqSigner(scheme: PqScheme, masterSeed: Uint8Array): DigestSigner & { verify(d: Uint8Array, s: Uint8Array): boolean } {
  const kp = pqKeygen(scheme, masterSeed);
  return {
    scheme,
    publicKey: kp.publicKey,
    async signDigest(digest) {
      return pqSign(scheme, kp.secretKey, digest);
    },
    verify(digest, sig) {
      return pqVerify(scheme, kp.publicKey, digest, sig);
    },
  };
}

/** ML-DSA-44 (FIPS 204) signer from a 32-byte master seed. Default PQ backend. */
export const mldsa44Signer = (masterSeed: Uint8Array) => pqSigner("ml-dsa-44", masterSeed);

/** SLH-DSA-SHA2-128s (FIPS 205) signer. 7,856-byte signatures: opt-in only. */
export const slhdsaSigner = (masterSeed: Uint8Array) => pqSigner("slh-dsa-sha2-128s", masterSeed);

/**
 * New L1 native PQ signing (Devnet-3 "opt in, keep your address").
 * Stub until BNB publishes the scheme, key registration and tx encoding (assumption A1).
 */
export function newl1PqSigner(_masterSeed: Uint8Array): DigestSigner {
  throw new UnsupportedSchemeError("newl1-pq", "New L1 PQ format is unpublished as of Dec 11, 2026. Use mldsa44Signer for BSC BEP-736 flows.");
}

export function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (h.length % 2 !== 0 || /[^0-9a-fA-F]/.test(h)) throw new Error("invalid hex");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}
