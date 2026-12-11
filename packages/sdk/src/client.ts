import type { NetworkProfile } from "@onchain-nomad/newl1-profiles";
import { sendBundle, type BundleResult } from "./bundle.js";
import { assertSafeToSign, probeNetwork, type Capabilities, type DoctorReport } from "./probe.js";
import type { DigestSigner } from "./signer.js";
import { checkBatch, type BatchCallLike } from "./limits.js";
import { rpcCall } from "./rpc.js";

export interface NewL1ClientOptions {
  profile: NetworkProfile;
  signer?: DigestSigner;
  /** Override the profile's first RPC URL (e.g. Devnet-3 day one). */
  rpcUrl?: string;
}

export class NotYetSupportedError extends Error {
  constructor(feature: string, reason: string) {
    super(`${feature} is not supported yet: ${reason}`);
    this.name = "NotYetSupportedError";
  }
}

export interface NewL1Client {
  profile: NetworkProfile;
  rpcUrl: string | null;
  doctor(): Promise<DoctorReport>;
  capabilities(): Promise<Capabilities>;
  sendRawTransaction(signedTx: string): Promise<string>;
  sendBundle(signedTxs: string[], opts?: { declaredGas?: bigint[] }): Promise<BundleResult>;
  sendBatch(calls: BatchCallLike[], opts?: { gas?: bigint; validAfter?: number; validBefore?: number }): Promise<never>;
}

/**
 * Create a client bound to one profile. Signing paths call doctor() first and
 * refuse on chain ID mismatch.
 */
export async function createNewL1Client(opts: NewL1ClientOptions): Promise<NewL1Client> {
  const { profile } = opts;
  const rpcUrl = opts.rpcUrl ?? profile.rpcUrls[0] ?? null;
  let last: DoctorReport | null = null;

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
    async sendBatch(calls, o = {}) {
      const errors = checkBatch(calls, o.gas !== undefined ? { gas: o.gas } : {}).filter((i) => i.severity === "error");
      if (errors.length) throw new Error(errors.map((e) => e.message).join("; "));
      throw new NotYetSupportedError(
        "0x76 batch encoding",
        "the New L1 client codec and test vectors are not public yet. Encode with the official client and use sendRawTransaction.",
      );
    },
  };
}
