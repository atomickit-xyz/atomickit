/**
 * Post-quantum signing for an EXISTING New L1 address: CANDIDATE, UNVERIFIED.
 *
 * BNB says Devnet-3 accounts can opt in to PQ signing and keep their address, but has
 * not published how. What is confirmed on Devnet-2 (Dec 11, 2026):
 *   - access keys sign keccak256(0x04 || signing_hash || account), wrapped as
 *     0x04 || account || inner signature (keychain V2);
 *   - inline key grants are an 8-field list signed by the root key.
 * What is a guess, borrowed from Tempo (whose 0x76 transaction New L1 resembles):
 *   - the PQ scheme is SLH-DSA-SHAKE-128s;
 *   - the inner PQ signature is 0x06 || publicKey(32) || signature(7856);
 *   - the key ID is Tempo's address derivation of the public key;
 *   - the key-type code in a grant is PQ_KEY_TYPE below.
 * Devnet-2 rejects SLH-DSA signatures. Run `atomickit codec-probe` on Devnet-3 to test.
 */
import { SignatureEnvelope } from "ox/tempo";
import { bytesToHex, concatHex, hexToBytes, type Hex } from "viem";
import { pqKeygen, pqSign, pqVerify } from "./pq.js";
import {
  batchAccessKeySignPayload,
  keychainSignature,
  parseBatch,
  serializeSignedBatch,
  signKeyAuthorization,
  type BatchTx,
  type KeyAuthorizationFields,
} from "./tx0x76.js";

export const PQ_SIGNATURE_PREFIX = "0x06" as const;
/** Key-type code for SLH-DSA in a key grant. GUESS (Tempo uses 4). */
export const PQ_KEY_TYPE = 4;

export interface PqAccessKey {
  scheme: "slh-dsa-shake-128s";
  publicKey: Hex;
  keyId: Hex;
  sign(digest: Hex): Hex;
}

/** Derive an SLH-DSA-SHAKE-128s access key from a 32-byte master seed. */
export function pqAccessKey(masterSeed: Uint8Array): PqAccessKey {
  const kp = pqKeygen("slh-dsa-shake-128s", masterSeed);
  const publicKey = bytesToHex(kp.publicKey);
  return {
    scheme: "slh-dsa-shake-128s",
    publicKey,
    keyId: SignatureEnvelope.deriveSlhDsa128Address(publicKey) as Hex,
    sign(digest) {
      return bytesToHex(pqSign("slh-dsa-shake-128s", kp.secretKey, hexToBytes(digest)));
    },
  };
}

/** Root-signed grant that registers the PQ key on `account`. */
export async function buildPqKeyAuthorization(o: { chainId: number; account: Hex; key: PqAccessKey; rootPrivateKey: Hex }): Promise<KeyAuthorizationFields> {
  return signKeyAuthorization({ chainId: o.chainId, keyType: PQ_KEY_TYPE, keyId: o.key.keyId, account: o.account }, o.rootPrivateKey);
}

/** Inner PQ signature bytes: 0x06 || publicKey || signature. */
export function pqInnerSignature(key: PqAccessKey, digest: Hex): Hex {
  return concatHex([PQ_SIGNATURE_PREFIX, key.publicKey, key.sign(digest)]);
}

/** Sign a 0x76 batch with the PQ access key on behalf of `account` (address unchanged). */
export function signBatchWithPqAccessKey(tx: BatchTx, account: Hex, key: PqAccessKey): Hex {
  return serializeSignedBatch(tx, keychainSignature(account, pqInnerSignature(key, batchAccessKeySignPayload(tx, account))));
}

/** Local check that the PQ signature in a serialized batch verifies. */
export function verifyPqBatchSignature(raw: Hex): { ok: boolean; account: Hex | null; keyId: Hex | null } {
  const tx = parseBatch(raw);
  const sig = tx.signature ?? "0x";
  // 0x04 (1) || account (20) || 0x06 (1) || pk (32) || sig (7856)
  if (!sig.toLowerCase().startsWith("0x04") || (sig.length - 2) / 2 !== 1 + 20 + 1 + 32 + 7856) return { ok: false, account: null, keyId: null };
  const account = `0x${sig.slice(4, 44)}` as Hex;
  if (sig.slice(44, 46) !== "06") return { ok: false, account, keyId: null };
  const publicKey = `0x${sig.slice(46, 110)}` as Hex;
  const signature = `0x${sig.slice(110)}` as Hex;
  const { signature: _drop, ...unsigned } = tx;
  const ok = pqVerify("slh-dsa-shake-128s", hexToBytes(publicKey), hexToBytes(batchAccessKeySignPayload(unsigned, account)), hexToBytes(signature));
  return { ok, account, keyId: SignatureEnvelope.deriveSlhDsa128Address(publicKey) as Hex };
}
