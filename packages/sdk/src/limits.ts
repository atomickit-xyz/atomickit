/**
 * Protocol limits from the design doc. Sources:
 * - 0x76 batch: docs.bnbchain.org/newl1/core-concepts/account-abstraction (confirmed)
 * - Gateway bundles: bnb-chain.github.io PR #983 (documented, unmerged)
 * - PQ sizes and gas: BEP-736 (draft)
 */

export const BATCH_0X76 = {
  txType: 0x76,
  minCalls: 1,
  maxCalls: 64,
  maxBytes: 128 * 1024,
  gasCap: 16_777_216,
  /** nonce_key must be 0 on New L1 today. */
  nonceKey: 0n,
  status: "confirmed",
} as const;

export const GATEWAY_BUNDLE = {
  maxTxs: 32,
  maxDeclaredGas: 5_000_000n,
  maxBytes: 254 * 1024,
  expirySeconds: 60,
  status: "documented-unmerged",
} as const;

export type LimitIssue = { code: string; message: string; severity: "error" | "warning" };

export interface BatchCallLike {
  to?: string | null;
  data?: string;
}

/** Validate a 0x76 batch before encoding. `encodedBytes` is optional until the codec exists. */
export function checkBatch(calls: readonly BatchCallLike[], opts: { gas?: bigint; encodedBytes?: number } = {}): LimitIssue[] {
  const issues: LimitIssue[] = [];
  if (calls.length < BATCH_0X76.minCalls) issues.push({ code: "BATCH_EMPTY", message: "A 0x76 batch needs at least 1 call.", severity: "error" });
  if (calls.length > BATCH_0X76.maxCalls)
    issues.push({ code: "BATCH_TOO_MANY_CALLS", message: `0x76 batch has ${calls.length} calls; max is ${BATCH_0X76.maxCalls}.`, severity: "error" });
  calls.forEach((c, i) => {
    if (i > 0 && (c.to === null || c.to === undefined))
      issues.push({ code: "BATCH_CREATE_NOT_FIRST", message: `Call ${i} creates a contract; contract creation is only allowed as the first call.`, severity: "error" });
  });
  if (opts.gas !== undefined && opts.gas > BigInt(BATCH_0X76.gasCap))
    issues.push({ code: "BATCH_GAS_CAP", message: `Gas ${opts.gas} exceeds the 0x76 cap of ${BATCH_0X76.gasCap}.`, severity: "error" });
  if (opts.encodedBytes !== undefined && opts.encodedBytes > BATCH_0X76.maxBytes)
    issues.push({ code: "BATCH_TOO_LARGE", message: `Encoded batch is ${opts.encodedBytes} B; max is ${BATCH_0X76.maxBytes} B.`, severity: "error" });
  return issues;
}

/** Validate a Gateway bundle of raw signed txs (0x-prefixed hex). */
export function checkBundle(signedTxs: readonly string[], opts: { declaredGas?: bigint[] } = {}): LimitIssue[] {
  const issues: LimitIssue[] = [];
  if (signedTxs.length === 0) issues.push({ code: "BUNDLE_EMPTY", message: "A bundle needs at least 1 transaction.", severity: "error" });
  if (signedTxs.length > GATEWAY_BUNDLE.maxTxs)
    issues.push({ code: "BUNDLE_TOO_MANY_TXS", message: `Bundle has ${signedTxs.length} txs; max is ${GATEWAY_BUNDLE.maxTxs}.`, severity: "error" });
  const bytes = signedTxs.reduce((n, tx) => n + hexByteLength(tx), 0);
  if (bytes > GATEWAY_BUNDLE.maxBytes)
    issues.push({ code: "BUNDLE_TOO_LARGE", message: `Bundle is ${bytes} B; max is ${GATEWAY_BUNDLE.maxBytes} B.`, severity: "error" });
  if (opts.declaredGas) {
    const total = opts.declaredGas.reduce((a, b) => a + b, 0n);
    if (total > GATEWAY_BUNDLE.maxDeclaredGas)
      issues.push({ code: "BUNDLE_GAS", message: `Declared gas ${total} exceeds ${GATEWAY_BUNDLE.maxDeclaredGas}.`, severity: "error" });
  }
  issues.push({
    code: "BUNDLE_SEMANTICS_UNVERIFIED",
    message: "Gateway bundles guarantee contiguous ordering; per-tx execution outcomes may differ. Not all-or-nothing.",
    severity: "warning",
  });
  return issues;
}

/**
 * New L1 charges the declared gas limit, not gas used. Warn when the declared
 * limit is far above the measured estimate.
 */
export function checkDeclaredGas(estimated: bigint, declared: bigint, maxMarginPct = 20): LimitIssue[] {
  if (declared < estimated) return [{ code: "GAS_BELOW_ESTIMATE", message: `Declared ${declared} < estimated ${estimated}; tx will likely fail.`, severity: "error" }];
  const limit = (estimated * BigInt(100 + maxMarginPct)) / 100n;
  if (declared > limit)
    return [{ code: "GAS_OVERPAY", message: `Declared ${declared} is more than ${maxMarginPct}% above estimate ${estimated}; New L1 charges the declared limit.`, severity: "warning" }];
  return [];
}

/** Suggested gas limit: estimate plus a bounded margin. */
export function gasWithMargin(estimated: bigint, marginPct = 10): bigint {
  return (estimated * BigInt(100 + marginPct) + 99n) / 100n;
}

export function hexByteLength(hex: string): number {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  return Math.ceil(h.length / 2);
}
