/**
 * New L1 type 0x76 batch transaction codec.
 *
 * BNB has not published the wire format. This layout was found on Dec 11, 2026 by
 * sending encodings from an empty key to New L1 Devnet-2 and reading the node's
 * decode errors (packages/sdk/scripts/discover-0x76.mjs). See docs/reference/0x76-format.md for evidence.
 *
 *   0x76 || rlp([
 *     chain_id, nonce_key, nonce, max_priority_fee_per_gas, max_fee_per_gas, gas_limit,
 *     calls: [[to, value, input], ...],
 *     access_list,
 *     valid_after, valid_before,
 *     fee_payer_signature,          // bytes, empty = none
 *     key_authorization,            // list, or empty string = none (partly confirmed)
 *     token_fee,                    // empty string = none (structure unknown)
 *     signature                     // root: r||s||v (65 B); keychain: 0x04||account||inner
 *   ])
 *
 * Confirmed: layout decodes, 65-byte secp256k1 and keychain V2 signatures decode.
 * Signing hashes confirmed by the node's self-sponsorship check (two different hashes
 * recovered the same address): account = keccak256(0x76 || rlp(fields 0-12)) with
 * fee_payer_signature = 0x00 when sponsored ("" when not); sponsor = the same with
 * fee_payer_signature = sender address.
 */
import { concatHex, fromRlp, keccak256, numberToHex, toHex, toRlp, hexToBigInt, hexToNumber, type Hex } from "viem";
import { sign as signHash } from "viem/accounts";
import { BATCH_0X76, checkBatch, hexByteLength, type LimitIssue } from "./limits.js";

export const CODEC_STATUS = "confirmed-devnet-2" as const;
export const TX_TYPE_0X76 = "0x76" as const;
export const KEYCHAIN_V2_PREFIX = "0x04" as const;

export interface BatchCall {
  to?: Hex | null;
  value?: bigint;
  data?: Hex;
}

/** Inline key grant. Wire shape confirmed (8 fields); field meanings after key_id are inferred. */
export interface KeyAuthorizationFields {
  chainId: number;
  /** Signature kind: 0 = secp256k1, 1 = P256, 2 = WebAuthn. 3+ → "invalid NewL1 signature kind" on Devnet-2. */
  keyType: number;
  keyId: Hex;
  /** Account the grant is bound to (field 3 accepts a 20-byte address). */
  account?: Hex;
  /** Field 4: 64-bit integer (likely expiry, unix seconds; 0 = never). */
  f4?: bigint;
  /**
   * Fields 5 and 6: optional, empty byte string = none (an empty RLP list fails to decode).
   * Devnet-2 decoder errors suggest field 5 holds [token, [...]] entries and field 6 holds integers.
   */
  f5?: unknown[];
  f6?: unknown[];
  /** Field 7: small integer (likely the admin flag, 0 or 1). */
  f7?: bigint;
  /** 65-byte signature by the root key over keyAuthorizationHash(). */
  signature?: Hex;
}

export interface BatchTx {
  chainId: number;
  nonceKey: bigint;
  nonce: bigint;
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: bigint;
  gas: bigint;
  calls: BatchCall[];
  accessList: unknown[];
  validAfter?: number;
  validBefore?: number;
  feePayerSignature?: Hex;
  keyAuthorization?: KeyAuthorizationFields;
  /** True when a sponsor pays gas. The account signs before the sponsor. */
  sponsored?: boolean;
  /** Raw signature bytes once signed. */
  signature?: Hex;
}

export interface BatchTxFields {
  chainId: number;
  nonce: bigint;
  calls: BatchCall[];
  gas: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  validAfter?: number;
  validBefore?: number;
  keyAuthorization?: KeyAuthorizationFields;
  /** A sponsor will pay gas (see signFeePayer). */
  sponsored?: boolean;
}

export class BatchValidationError extends Error {
  constructor(readonly issues: LimitIssue[]) {
    super(issues.map((i) => i.message).join("; "));
    this.name = "BatchValidationError";
  }
}

const q = (n: bigint | number | undefined): Hex => (n === undefined || BigInt(n) === 0n ? "0x" : numberToHex(n));

/** Build an unsigned batch, enforcing New L1's documented rules. */
export function buildBatch(f: BatchTxFields): BatchTx {
  const errors = checkBatch(f.calls, { gas: f.gas }).filter((i) => i.severity === "error");
  if (f.keyAuthorization && f.calls[0] && (f.calls[0].to === null || f.calls[0].to === undefined))
    errors.push({ code: "BATCH_CREATE_WITH_KEYAUTH", message: "A CREATE call cannot be combined with an inline key_authorization.", severity: "error" });
  if (errors.length) throw new BatchValidationError(errors);
  return {
    chainId: f.chainId,
    nonceKey: BATCH_0X76.nonceKey,
    nonce: f.nonce,
    maxPriorityFeePerGas: f.maxPriorityFeePerGas,
    maxFeePerGas: f.maxFeePerGas,
    gas: f.gas,
    calls: f.calls,
    accessList: [],
    ...(f.validAfter !== undefined ? { validAfter: f.validAfter } : {}),
    ...(f.validBefore !== undefined ? { validBefore: f.validBefore } : {}),
    ...(f.keyAuthorization ? { keyAuthorization: f.keyAuthorization } : {}),
    ...(f.sponsored ? { sponsored: true } : {}),
  };
}

function keyAuthInner(k: KeyAuthorizationFields): unknown[] {
  return [q(k.chainId), q(k.keyType), k.keyId, k.account ?? "0x", q(k.f4), k.f5 ?? "0x", k.f6 ?? "0x", q(k.f7)];
}

/** Hash the root key signs for an inline key grant. ASSUMPTION: keccak256(rlp(inner)); not yet confirmed. */
export function keyAuthorizationHash(k: KeyAuthorizationFields): Hex {
  return keccak256(toRlp(keyAuthInner(k) as never));
}

type FeePayerSlot = { kind: "wire" } | { kind: "account" } | { kind: "sponsor"; sender: Hex };

function feePayerField(tx: BatchTx, slot: FeePayerSlot): Hex {
  if (slot.kind === "sponsor") return slot.sender;
  if (slot.kind === "account") return tx.sponsored || tx.feePayerSignature ? "0x00" : "0x";
  return tx.feePayerSignature ?? (tx.sponsored ? "0x00" : "0x");
}

function bodyFields(tx: BatchTx, slot: FeePayerSlot = { kind: "wire" }): unknown[] {
  return [
    q(tx.chainId),
    q(tx.nonceKey),
    q(tx.nonce),
    q(tx.maxPriorityFeePerGas),
    q(tx.maxFeePerGas),
    q(tx.gas),
    tx.calls.map((c) => [c.to ?? "0x", q(c.value), c.data ?? "0x"]),
    tx.accessList,
    q(tx.validAfter),
    q(tx.validBefore),
    feePayerField(tx, slot),
    tx.keyAuthorization ? [keyAuthInner(tx.keyAuthorization), tx.keyAuthorization.signature ?? "0x"] : "0x",
    "0x", // token_fee
  ];
}

/** Hash the root account signs: keccak256(0x76 || rlp(body)). Decodes on Devnet-2; sender recovery unconfirmed. */
export function batchSignPayload(tx: BatchTx): Hex {
  return keccak256(concatHex([TX_TYPE_0X76, toRlp(bodyFields(tx, { kind: "account" }) as never)]));
}

/** Hash the sponsor signs: binds the body to this sender, so it cannot be moved to another sender. */
export function feePayerSignPayload(tx: BatchTx, sender: Hex): Hex {
  return keccak256(concatHex([TX_TYPE_0X76, toRlp(bodyFields(tx, { kind: "sponsor", sender }) as never)]));
}

/** Add the sponsor's signature. The sponsor must not be the sender (self-sponsorship is rejected). */
export async function signFeePayer(tx: BatchTx, sender: Hex, sponsorPrivateKey: Hex): Promise<BatchTx> {
  if (!tx.sponsored) throw new Error("build the batch with sponsored: true before the sponsor signs");
  return { ...tx, feePayerSignature: await secp256k1Sign65(feePayerSignPayload(tx, sender), sponsorPrivateKey) };
}

/** Hash an access key signs for `account` (New L1 docs): keccak256(0x04 || signing_hash || account). */
export function batchAccessKeySignPayload(tx: BatchTx, account: Hex): Hex {
  return keccak256(concatHex([KEYCHAIN_V2_PREFIX, batchSignPayload(tx), account]));
}

/** Serialize with raw signature bytes and check the 128 KiB limit on the real encoding. */
export function serializeSignedBatch(tx: BatchTx, signature: Hex): Hex {
  const raw = concatHex([TX_TYPE_0X76, toRlp([...bodyFields(tx), signature] as never)]);
  const size = hexByteLength(raw);
  if (size > BATCH_0X76.maxBytes)
    throw new BatchValidationError([{ code: "BATCH_TOO_LARGE", message: `Encoded batch is ${size} B; max is ${BATCH_0X76.maxBytes} B.`, severity: "error" }]);
  return raw;
}

/** 65-byte r || s || yParity signature of a hash. */
export async function secp256k1Sign65(hash: Hex, privateKey: Hex): Promise<Hex> {
  const o = await signHash({ hash, privateKey, to: "object" });
  return concatHex([o.r, o.s, toHex(o.yParity ?? 0, { size: 1 })]);
}

/** Sign with the account's root secp256k1 key. */
export async function signBatchSecp256k1(tx: BatchTx, privateKey: Hex): Promise<Hex> {
  return serializeSignedBatch(tx, await secp256k1Sign65(batchSignPayload(tx), privateKey));
}

/** Keychain V2 signature: 0x04 || account || inner. Confirmed on Devnet-2 for a secp256k1 inner signature. */
export function keychainSignature(account: Hex, inner: Hex): Hex {
  return concatHex([KEYCHAIN_V2_PREFIX, account, inner]);
}

/** Sign with a secp256k1 access key on behalf of `account`. */
export async function signBatchWithAccessKey(tx: BatchTx, account: Hex, accessKey: Hex): Promise<Hex> {
  return serializeSignedBatch(tx, keychainSignature(account, await secp256k1Sign65(batchAccessKeySignPayload(tx, account), accessKey)));
}

/** Sign an inline key grant with the root key. */
export async function signKeyAuthorization(k: KeyAuthorizationFields, rootPrivateKey: Hex): Promise<KeyAuthorizationFields> {
  return { ...k, signature: await secp256k1Sign65(keyAuthorizationHash(k), rootPrivateKey) };
}

const num = (h: unknown): bigint => (h === "0x" || h === undefined ? 0n : hexToBigInt(h as Hex));

/** Decode a raw 0x76 transaction. */
export function parseBatch(raw: Hex): BatchTx {
  if (!raw.toLowerCase().startsWith(TX_TYPE_0X76)) throw new Error("not a 0x76 transaction");
  const f = fromRlp(`0x${raw.slice(4)}`) as unknown[];
  if (f.length !== 14) throw new Error(`expected 14 fields, got ${f.length}`);
  const calls = (f[6] as Hex[][]).map(([to, value, data]) => ({ to: to === "0x" ? null : (to as Hex), value: num(value), data: data as Hex }));
  const ka = f[11];
  let keyAuthorization: KeyAuthorizationFields | undefined;
  if (Array.isArray(ka)) {
    const [inner, sig] = ka as [Hex[], Hex];
    keyAuthorization = {
      chainId: Number(num(inner[0])),
      keyType: Number(num(inner[1])),
      keyId: inner[2] as Hex,
      ...(inner[3] !== "0x" ? { account: inner[3] as Hex } : {}),
      f4: num(inner[4]),
      f7: num(inner[7]),
      ...(sig !== "0x" ? { signature: sig } : {}),
    };
  }
  const va = f[8] as Hex;
  const vb = f[9] as Hex;
  return {
    chainId: Number(num(f[0])),
    nonceKey: num(f[1]),
    nonce: num(f[2]),
    maxPriorityFeePerGas: num(f[3]),
    maxFeePerGas: num(f[4]),
    gas: num(f[5]),
    calls,
    accessList: f[7] as unknown[],
    ...(va !== "0x" ? { validAfter: hexToNumber(va) } : {}),
    ...(vb !== "0x" ? { validBefore: hexToNumber(vb) } : {}),
    ...(f[10] !== "0x" ? { sponsored: true, ...(f[10] !== "0x00" ? { feePayerSignature: f[10] as Hex } : {}) } : {}),
    ...(keyAuthorization ? { keyAuthorization } : {}),
    signature: f[13] as Hex,
  };
}

/** A plain 65-byte r || s || v signature with v = 0/1, rewritten with v = 27/28. Anything else is returned unchanged. */
function canonicalSig65(sig: unknown): unknown {
  if (typeof sig !== "string" || sig.length !== 132) return sig;
  const v = parseInt(sig.slice(130), 16);
  return v === 0 || v === 1 ? `${sig.slice(0, 130)}${(v + 27).toString(16)}` : sig;
}

/**
 * The encoding the node keeps and hashes. Observed on Devnet-3 (Dec 15, 2026): the node accepts the
 * sender and fee-payer signatures with v = 0/1 but stores them with v = 27/28, so the tx hash it
 * returns is keccak256 of that form, not of the bytes we sent. Keychain-wrapped and key-grant
 * signatures are left as they are: how the node stores those is not confirmed.
 */
export function canonicalBatchRaw(raw: Hex): Hex {
  if (!raw.toLowerCase().startsWith(TX_TYPE_0X76)) throw new Error("not a 0x76 transaction");
  const f = fromRlp(`0x${raw.slice(4)}`) as unknown[];
  if (f.length !== 14) throw new Error(`expected 14 fields, got ${f.length}`);
  f[10] = canonicalSig65(f[10]);
  f[13] = canonicalSig65(f[13]);
  return concatHex([TX_TYPE_0X76, toRlp(f as never)]);
}

/** The tx hash the node reports for a raw 0x76 transaction: keccak256 of its canonical encoding. */
export function batchHash(raw: Hex): Hex {
  return keccak256(canonicalBatchRaw(raw));
}
