import { keccak256, type Hex } from "viem";
import { rpcCall, RpcError } from "./rpc.js";
import { batchHash, TX_TYPE_0X76 } from "./tx0x76.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface RetryOptions {
  retries?: number;
  baseDelayMs?: number;
}

/**
 * eth_sendRawTransaction with New L1's retry rules: -38004 is retryable (backoff),
 * -38001 must not be retried, anything else is thrown as-is.
 */
export async function sendRawWithRetry(rpcUrl: string, raw: Hex, o: RetryOptions = {}): Promise<Hex> {
  const retries = o.retries ?? 5;
  const base = o.baseDelayMs ?? 250;
  for (let attempt = 0; ; attempt++) {
    try {
      return await rpcCall<Hex>(rpcUrl, "eth_sendRawTransaction", [raw]);
    } catch (e) {
      if (e instanceof RpcError && e.retryable && attempt < retries) {
        await sleep(base * 2 ** attempt);
        continue;
      }
      throw e;
    }
  }
}

export interface Receipt {
  transactionHash: Hex;
  status: "0x1" | "0x0";
  blockNumber: Hex;
  transactionIndex: Hex;
  gasUsed: Hex;
  type?: Hex;
  [k: string]: unknown;
}

export async function waitForReceipt(rpcUrl: string, hash: Hex, o: { timeoutMs?: number; pollMs?: number } = {}): Promise<Receipt> {
  const deadline = Date.now() + (o.timeoutMs ?? 60_000);
  for (;;) {
    const r = await rpcCall<Receipt | null>(rpcUrl, "eth_getTransactionReceipt", [hash]);
    if (r) return r;
    if (Date.now() > deadline) throw new Error(`no receipt for ${hash} after ${o.timeoutMs ?? 60_000} ms`);
    await sleep(o.pollMs ?? 1_000);
  }
}

/**
 * Serializes sends per account. New L1's eth_getTransactionCount("latest") returns the
 * ordered-tip nonce and does not look into the unordered pool, so the next send waits
 * until the previous tx is ordered (its nonce is consumed).
 */
export class NonceManager {
  private chains = new Map<string, Promise<unknown>>();
  constructor(
    private readonly rpcUrl: string,
    private readonly o: { orderTimeoutMs?: number; pollMs?: number } = {},
  ) {}

  async nonceOf(account: Hex): Promise<bigint> {
    return BigInt(await rpcCall<string>(this.rpcUrl, "eth_getTransactionCount", [account, "latest"]));
  }

  /** Run `send(nonce)` after every earlier send for this account has been ordered. */
  run<T extends Hex>(account: Hex, send: (nonce: bigint) => Promise<T>): Promise<T> {
    const key = account.toLowerCase();
    const prev = this.chains.get(key) ?? Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        const nonce = await this.nonceOf(account);
        const hash = await send(nonce);
        await this.waitOrdered(account, nonce);
        return hash;
      });
    this.chains.set(key, next);
    return next;
  }

  private async waitOrdered(account: Hex, nonce: bigint): Promise<void> {
    const deadline = Date.now() + (this.o.orderTimeoutMs ?? 60_000);
    while ((await this.nonceOf(account)) <= nonce) {
      if (Date.now() > deadline) throw new Error(`nonce ${nonce} for ${account} not ordered in time`);
      await sleep(this.o.pollMs ?? 500);
    }
  }
}

export type TrackedStatus = "success" | "reverted" | "pending";

export interface BundleTracking {
  txs: { hash: Hex; status: TrackedStatus; blockNumber: number | null; index: number | null }[];
  /** All txs landed in one block at consecutive indexes. */
  contiguous: boolean | null;
  /** Some txs succeeded and some reverted: the documented non-atomic case. */
  mixedOutcome: boolean;
  expired: boolean;
}

/**
 * The hash the node reports for a signed raw tx. For 0x76 this is not keccak256(raw): the node
 * stores signatures with v = 27/28 (see canonicalBatchRaw). Other types, and input that doesn't decode
 * as 0x76, hash as sent.
 */
export function rawTxHash(raw: Hex): Hex {
  if (!raw.toLowerCase().startsWith(TX_TYPE_0X76)) return keccak256(raw);
  try {
    return batchHash(raw);
  } catch {
    return keccak256(raw); // doesn't decode as 0x76: hash as sent
  }
}

/**
 * Poll receipts for a submitted bundle and report per-tx outcomes. Bundles expire after
 * 60 s, so anything still pending then is reported as expired.
 */
export async function trackBundle(rpcUrl: string, signedTxs: Hex[], o: { timeoutMs?: number; pollMs?: number } = {}): Promise<BundleTracking> {
  const hashes = signedTxs.map(rawTxHash);
  const deadline = Date.now() + (o.timeoutMs ?? 65_000);
  let receipts: (Receipt | null)[] = [];
  for (;;) {
    receipts = await Promise.all(hashes.map((h) => rpcCall<Receipt | null>(rpcUrl, "eth_getTransactionReceipt", [h])));
    if (receipts.every(Boolean) || Date.now() > deadline) break;
    await sleep(o.pollMs ?? 1_000);
  }
  const txs = hashes.map((hash, i) => {
    const r = receipts[i];
    return {
      hash,
      status: (r ? (r.status === "0x1" ? "success" : "reverted") : "pending") as TrackedStatus,
      blockNumber: r ? Number(BigInt(r.blockNumber)) : null,
      index: r ? Number(BigInt(r.transactionIndex)) : null,
    };
  });
  const landed = txs.filter((t) => t.blockNumber !== null);
  const contiguous =
    landed.length !== txs.length
      ? null
      : new Set(landed.map((t) => t.blockNumber)).size === 1 && landed.every((t, i) => i === 0 || t.index === landed[i - 1]!.index! + 1);
  return {
    txs,
    contiguous,
    mixedOutcome: txs.some((t) => t.status === "success") && txs.some((t) => t.status === "reverted"),
    expired: txs.some((t) => t.status === "pending"),
  };
}

export interface AccessKeyInfo {
  registered: boolean;
  sigType: "secp256k1" | "p256" | "webauthn" | `unknown(${number})`;
  expiry: bigint;
  isRevoked: boolean;
  isAdmin: boolean;
  scoped: boolean;
  spendLimit: bigint;
  spendPeriod: bigint;
  spent: bigint;
}

/** newl1_getKey(account, keyId). An unregistered key comes back as all zeros. */
export async function getAccessKey(rpcUrl: string, account: Hex, keyId: Hex, block: string = "latest"): Promise<AccessKeyInfo> {
  const r = await rpcCall<Record<string, string | boolean>>(rpcUrl, "newl1_getKey", [account, keyId, block]);
  const n = (k: string) => BigInt((r[k] as string) ?? "0x0");
  const t = Number(n("sigType"));
  const info: AccessKeyInfo = {
    sigType: t === 0 ? "secp256k1" : t === 1 ? "p256" : t === 2 ? "webauthn" : `unknown(${t})`,
    expiry: n("expiry"),
    isRevoked: r.isRevoked === true,
    isAdmin: r.isAdmin === true,
    scoped: r.scoped === true,
    spendLimit: n("spendLimit"),
    spendPeriod: n("spendPeriod"),
    spent: n("spent"),
    registered: false,
  };
  info.registered = info.expiry !== 0n || info.isAdmin || info.scoped || info.isRevoked || info.spendLimit !== 0n || t !== 0;
  return info;
}
