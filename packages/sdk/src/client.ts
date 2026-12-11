import type { NetworkProfile } from "@onchain-nomad/newl1-profiles";
import { sendBundle, type BundleResult } from "./bundle.js";
import { assertSafeToSign, probeNetwork, type Capabilities, type DoctorReport } from "./probe.js";
import type { DigestSigner } from "./signer.js";
import { rpcCall } from "./rpc.js";
import { NonceManager, sendRawWithRetry } from "./txflow.js";
import { buildBatch, type BatchCall, type BatchTx } from "./tx0x76.js";
import type { Hex } from "viem";

export interface NewL1ClientOptions {
  profile: NetworkProfile;
  signer?: DigestSigner;
  /** Override the profile's first RPC URL (e.g. Devnet-3 day one). */
  rpcUrl?: string;
}

/** Kept for API stability; thrown by features still waiting on unpublished specs. */
export class NotYetSupportedError extends Error {
  constructor(feature: string, reason: string) {
    super(`${feature} is not supported yet: ${reason}`);
    this.name = "NotYetSupportedError";
  }
}

export interface SendBatchOptions {
  from: Hex;
  sign: (tx: BatchTx) => Hex | Promise<Hex>;
  /** Required: New L1 charges the declared limit, so set it from a measured estimate (see gasWithMargin). */
  gas: bigint;
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  validAfter?: number;
  validBefore?: number;
  keyAuthorization?: Parameters<typeof buildBatch>[0]["keyAuthorization"];
}

export interface NewL1Client {
  profile: NetworkProfile;
  rpcUrl: string | null;
  doctor(): Promise<DoctorReport>;
  capabilities(): Promise<Capabilities>;
  sendRawTransaction(signedTx: string): Promise<string>;
  sendBundle(signedTxs: string[], opts?: { declaredGas?: bigint[] }): Promise<BundleResult>;
  /**
   * Build, sign and send a 0x76 batch (candidate codec). `sign` turns the unsigned
   * envelope into raw bytes, e.g. (tx) => signBatchSecp256k1(tx, key), signBatchWithAccessKey(tx, account, key) or
   * (tx) => signBatchWithPqAccessKey(tx, account, pqKey).
   */
  sendBatch(calls: BatchCall[], opts: SendBatchOptions): Promise<Hex>;
}

/**
 * Create a client bound to one profile. Signing paths call doctor() first and
 * refuse on chain ID mismatch.
 */
export async function createNewL1Client(opts: NewL1ClientOptions): Promise<NewL1Client> {
  const { profile } = opts;
  const rpcUrl = opts.rpcUrl ?? profile.rpcUrls[0] ?? null;
  let last: DoctorReport | null = null;
  const nonces = rpcUrl ? new NonceManager(rpcUrl) : null;

  const doctor = async () => (last = await probeNetwork(profile, rpcUrl ? { rpcUrl } : {}));
  const ensureSafe = async () => assertSafeToSign(last ?? (await doctor()), profile);
  const requireUrl = () => {
    if (!rpcUrl) throw new Error(`No RPC URL for ${profile.id}`);
    return rpcUrl;
  };

  return {
    profile,
    rpcUrl,
    doctor,
    async capabilities() {
      return (last ?? (await doctor())).capabilities;
    },
    async sendRawTransaction(signedTx) {
      await ensureSafe();
      return rpcCall<string>(requireUrl(), "eth_sendRawTransaction", [signedTx]);
    },
    async sendBundle(signedTxs, o = {}) {
      await ensureSafe();
      const endpoint = profile.gatewayUrl ? { url: profile.gatewayUrl, path: "gateway" as const } : { url: requireUrl(), path: "node-rpc" as const };
      return sendBundle(endpoint, signedTxs, o);
    },
    async sendBatch(calls, o) {
      await ensureSafe();
      const url = requireUrl();
      const gasPrice = BigInt(await rpcCall<string>(url, "eth_gasPrice"));
      return nonces!.run(o.from, async (nonce) => {
        const tx = buildBatch({
          chainId: profile.chainId!,
          nonce,
          calls,
          gas: o.gas,
          maxPriorityFeePerGas: o.maxPriorityFeePerGas ?? gasPrice,
          maxFeePerGas: o.maxFeePerGas ?? gasPrice * 2n,
          ...(o.validAfter !== undefined ? { validAfter: o.validAfter } : {}),
          ...(o.validBefore !== undefined ? { validBefore: o.validBefore } : {}),
          ...(o.keyAuthorization ? { keyAuthorization: o.keyAuthorization } : {}),
        });
        return sendRawWithRetry(url, await o.sign(tx));
      });
    },
  };
}
