import { checkBundle, type LimitIssue } from "./limits.js";
import { rpcCall } from "./rpc.js";

export type BundleGuarantee = "ordered-contiguous" | "unknown";

export interface BundleResult {
  /** Whatever the node returned; the response shape is not documented yet. */
  raw: unknown;
  bundleId: string | null;
  submittedTo: string;
  submissionPath: "gateway" | "node-rpc";
  /** The guarantee the SDK can actually claim. Never "atomic" for Gateway bundles. */
  guarantee: BundleGuarantee;
  warnings: LimitIssue[];
}

export class BundleRejectedError extends Error {
  constructor(readonly issues: LimitIssue[]) {
    super(issues.filter((i) => i.severity === "error").map((i) => i.message).join("; "));
    this.name = "BundleRejectedError";
  }
}

/**
 * Submit signed txs with newl1_sendBundle({ transactions }). Source: docs PR #983
 * (unmerged), so the method is treated as experimental until `doctor` confirms it.
 */
export async function sendBundle(
  endpoint: { url: string; path: "gateway" | "node-rpc" },
  signedTxs: string[],
  opts: { declaredGas?: bigint[] } = {},
): Promise<BundleResult> {
  const issues = checkBundle(signedTxs, opts);
  if (issues.some((i) => i.severity === "error")) throw new BundleRejectedError(issues);
  const raw = await rpcCall(endpoint.url, "newl1_sendBundle", [{ transactions: signedTxs }]);
  const bundleId =
    typeof raw === "string" ? raw : raw && typeof raw === "object" && "bundleHash" in raw ? String((raw as { bundleHash: unknown }).bundleHash) : null;
  return {
    raw,
    bundleId,
    submittedTo: endpoint.url,
    submissionPath: endpoint.path,
    guarantee: "ordered-contiguous",
    warnings: issues.filter((i) => i.severity === "warning"),
  };
}
