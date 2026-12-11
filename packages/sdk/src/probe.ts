import type { NetworkProfile } from "@onchain-nomad/newl1-profiles";
import { rpcCall, RpcError } from "./rpc.js";
import { encodePrecompileInput, pqKeygen, pqSign, type PqScheme } from "./pq.js";

const katCache = new Map<PqScheme, string>();
/** BEP-736 input for a fixed test key and digest (public test data, not a secret). */
export function knownAnswerInput(scheme: PqScheme): string {
  let hex = katCache.get(scheme);
  if (!hex) {
    const seed = new Uint8Array(32).fill(7);
    const digest = new Uint8Array(32).fill(0xab);
    const kp = pqKeygen(scheme, seed);
    const input = encodePrecompileInput(kp.publicKey, digest, pqSign(scheme, kp.secretKey, digest));
    hex = "0x" + Buffer.from(input).toString("hex");
    katCache.set(scheme, hex);
  }
  return hex;
}

export type CheckStatus = "pass" | "warn" | "fail" | "skip";
export interface Check {
  name: string;
  status: CheckStatus;
  detail: string;
}

export interface Capabilities {
  chainId: number | null;
  clientVersion: string | null;
  genesisHash: string | null;
  newl1Methods: Record<string, boolean>;
  gatewayReachable: boolean | null;
  pqSigning: "unsupported" | "unknown" | "supported";
  pqPrecompiles: Record<string, string | null>;
}

export interface DoctorReport {
  profile: string;
  rpcUrl: string | null;
  checks: Check[];
  capabilities: Capabilities;
  /** False if any check failed. Signing must be refused when false. */
  ok: boolean;
}

/** newl1_* methods probed by calling with bad params: "method not found" (-32601) means absent. */
const NEWL1_METHODS = ["newl1_sendBundle", "newl1_getKey", "newl1_subscribe"] as const;

async function methodExists(url: string, method: string): Promise<boolean> {
  try {
    await rpcCall(url, method, [], 5_000);
    return true;
  } catch (e) {
    if (e instanceof RpcError) return e.code !== -32601 && !/not found|does not exist|not available/i.test(e.message);
    return false;
  }
}

/**
 * Probe a network profile: chain ID match, client version, genesis (reset detection),
 * New L1 methods, Gateway reachability and BSC PQ precompiles.
 */
export async function probeNetwork(profile: NetworkProfile, opts: { rpcUrl?: string } = {}): Promise<DoctorReport> {
  const checks: Check[] = [];
  const caps: Capabilities = {
    chainId: null,
    clientVersion: null,
    genesisHash: null,
    newl1Methods: {},
    gatewayReachable: null,
    pqSigning: "unknown",
    pqPrecompiles: {},
  };
  const url = opts.rpcUrl ?? profile.rpcUrls[0] ?? null;
  const done = (): DoctorReport => ({ profile: profile.id, rpcUrl: url, checks, capabilities: caps, ok: !checks.some((c) => c.status === "fail") });

  if (profile.deprecated) checks.push({ name: "profile", status: "warn", detail: `${profile.name} is deprecated. ${profile.notes[0] ?? ""}` });
  if (!url) {
    checks.push({ name: "rpc", status: "fail", detail: `No RPC URL for ${profile.id} (not published yet). Pass --rpc <url>.` });
    return done();
  }

  try {
    const hex = await rpcCall<string>(url, "eth_chainId");
    caps.chainId = Number.parseInt(hex, 16);
    if (profile.chainId === null) checks.push({ name: "chainId", status: "warn", detail: `Node reports ${caps.chainId}; profile has no pinned chain ID. Pin it before signing.` });
    else if (profile.chainId !== caps.chainId) checks.push({ name: "chainId", status: "fail", detail: `Mismatch: profile ${profile.chainId}, node ${caps.chainId}. Refusing to sign.` });
    else checks.push({ name: "chainId", status: "pass", detail: String(caps.chainId) });
  } catch (e) {
    checks.push({ name: "rpc", status: "fail", detail: `eth_chainId failed: ${(e as Error).message}` });
    return done();
  }

  try {
    caps.clientVersion = await rpcCall<string>(url, "web3_clientVersion");
    checks.push({ name: "clientVersion", status: "pass", detail: caps.clientVersion });
  } catch {
    checks.push({ name: "clientVersion", status: "warn", detail: "web3_clientVersion not available" });
  }

  try {
    const block = await rpcCall<{ hash: string } | null>(url, "eth_getBlockByNumber", ["0x0", false]);
    caps.genesisHash = block?.hash ?? null;
    if (profile.genesisHash && caps.genesisHash && profile.genesisHash.toLowerCase() !== caps.genesisHash.toLowerCase())
      checks.push({ name: "genesis", status: "fail", detail: `Genesis changed (${caps.genesisHash}); the devnet was reset. Update the profile.` });
    else checks.push({ name: "genesis", status: profile.genesisHash ? "pass" : "warn", detail: caps.genesisHash ?? "unknown" });
  } catch {
    checks.push({ name: "genesis", status: "warn", detail: "could not read block 0" });
  }

  if (profile.kind === "newl1") {
    for (const m of NEWL1_METHODS) caps.newl1Methods[m] = await methodExists(url, m);
    const present = Object.entries(caps.newl1Methods).filter(([, v]) => v).map(([k]) => k);
    checks.push({ name: "newl1 methods", status: present.length ? "pass" : "warn", detail: present.length ? present.join(", ") : "none detected" });

    if (profile.gatewayUrl) {
      caps.gatewayReachable = await methodExists(profile.gatewayUrl, "newl1_sendBundle");
      checks.push({ name: "gateway", status: caps.gatewayReachable ? "pass" : "warn", detail: profile.gatewayUrl });
    } else checks.push({ name: "gateway", status: "skip", detail: "no Gateway URL in profile" });

    caps.pqSigning = "unknown";
    checks.push({ name: "pq signing", status: "warn", detail: "New L1 PQ format unpublished; native PQ signing disabled." });
  }

  if (profile.pqPrecompiles) {
    // Known-answer probe: sign a digest locally and ask each candidate address to verify it.
    // Only an address that returns 32-byte 1 counts. Addresses with no code return "0x".
    const probeOne = async (scheme: PqScheme, candidates: string[]) => {
      const kat = knownAnswerInput(scheme);
      for (const addr of candidates) {
        try {
          const out = await rpcCall<string>(url, "eth_call", [{ to: addr, data: kat }, "latest"]);
          if (/^0x0*1$/.test(out)) {
            caps.pqPrecompiles[scheme] = addr;
            checks.push({ name: `precompile ${scheme}`, status: "pass", detail: `${addr} verified a known-answer signature` });
            return;
          }
        } catch {
          /* try next candidate */
        }
      }
      caps.pqPrecompiles[scheme] = null;
      checks.push({ name: `precompile ${scheme}`, status: "warn", detail: `not active at ${candidates.join(" or ")}` });
    };
    await probeOne("ml-dsa-44", profile.pqPrecompiles.mldsa44);
    await probeOne("slh-dsa-sha2-128s", profile.pqPrecompiles.slhdsaSha2_128s);
  }

  return done();
}

/** Throws unless the node's chain ID equals the profile's pinned chain ID. Call before every signing session. */
export function assertSafeToSign(report: DoctorReport, profile: NetworkProfile): void {
  if (profile.chainId === null) throw new Error(`${profile.id} has no pinned chain ID; refusing to sign.`);
  if (!report.ok || report.capabilities.chainId !== profile.chainId) throw new Error(`Network check failed for ${profile.id}; refusing to sign.`);
}
