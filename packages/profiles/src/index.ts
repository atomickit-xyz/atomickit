/**
 * Network profiles for BNB Chain New L1 devnets and BSC testnet.
 *
 * Every value that BNB Chain has not published is `null` and marked `unknown`
 * in `status`. Never hardcode chain IDs in app code: resolve a profile, then
 * probe it (see `probeNetwork` in @atomickit/newl1-sdk) before signing.
 */

export type FieldStatus = "confirmed" | "documented" | "draft" | "conflict" | "unknown";

export interface PqPrecompiles {
  /** Candidate addresses. BEP-736 text says 0x101/0x102; bsc PR #3917 and the BNB demo use 0x71/0x72. */
  mldsa44: string[];
  slhdsaSha2_128s: string[];
  status: FieldStatus;
  /** Activation timestamp (PQ_TIMESTAMP) if published. */
  activationTimestamp: number | null;
}

export interface NetworkProfile {
  id: string;
  name: string;
  kind: "newl1" | "bsc";
  /** Deprecated profiles stay listed so tools can explain why they fail. */
  deprecated: boolean;
  chainId: number | null;
  rpcUrls: string[];
  wsUrls: string[];
  explorerUrl: string | null;
  /** New L1 Gateway public adapter for newl1_sendBundle, if any. */
  gatewayUrl: string | null;
  /** Genesis block hash, used to detect devnet resets. */
  genesisHash: string | null;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  pqPrecompiles: PqPrecompiles | null;
  /** Per-field provenance so tools can show what is confirmed vs assumed. */
  status: Partial<Record<"chainId" | "rpcUrls" | "explorerUrl" | "gatewayUrl" | "genesisHash", FieldStatus>>;
  notes: string[];
  sources: string[];
}

const TBNB = { name: "BNB", symbol: "tBNB", decimals: 18 } as const;

export const newl1Devnet2: NetworkProfile = {
  id: "newl1-devnet-2",
  name: "New L1 Devnet-2",
  kind: "newl1",
  deprecated: true,
  chainId: 1105,
  rpcUrls: ["https://newl1-devnet-rpc.bnbchain.org/"],
  wsUrls: ["wss://newl1-devnet-rpc.bnbchain.org/ws"],
  explorerUrl: null,
  gatewayUrl: null,
  genesisHash: "0x0f4f5040d324d3e37425180a52bf717e299861b25a55a3e13138ff3850c68a13",
  nativeCurrency: TBNB,
  pqPrecompiles: null,
  status: { chainId: "confirmed", rpcUrls: "confirmed", explorerUrl: "unknown", gatewayUrl: "unknown", genesisHash: "confirmed" },
  notes: [
    "Deprecated when Devnet-3 starts (Dec 14, 2026 02:00 UTC). Contracts and balances do not carry over.",
    "Bridge tBNB back to BSC Testnet before the cutover.",
  ],
  sources: ["https://docs.bnbchain.org/newl1/get-started/network-info/"],
};

export const newl1Devnet3: NetworkProfile = {
  id: "newl1-devnet-3",
  name: "New L1 Devnet-3",
  kind: "newl1",
  deprecated: false,
  // Filled by `pnpm day-one` on 2026-12-14 from the live network; see docs/compat/day-one-newl1-devnet-3-2026-12-14/REPORT.md.
  chainId: 1105,
  rpcUrls: ["https://newl1-devnet-rpc.bnbchain.org/"],
  wsUrls: ["wss://newl1-devnet-rpc.bnbchain.org/ws"],
  explorerUrl: null,
  gatewayUrl: "https://newl1-devnet-rpc.bnbchain.org/",
  genesisHash: "0xe7bcb9be1cd9d7a99c2d8fda6b3a090219101a88572fad1d6c605b4170d6f5b5",
  nativeCurrency: TBNB,
  pqPrecompiles: null,
  status: { chainId: "confirmed", rpcUrls: "confirmed", explorerUrl: "unknown", gatewayUrl: "confirmed", genesisHash: "confirmed" },
  notes: [
    "Starts Dec 14, 2026 02:00 UTC (Dec 13, 6:00 PM PT).",
    "No faucet: bridge tBNB from BSC Testnet.",
    "PQ signing for existing addresses is announced; scheme and encoding are unpublished.",
  ],
  sources: ["https://docs.bnbchain.org/newl1/get-started/network-info/", "https://www.bnbchain.org/en/blog/new-l1-devnet-3-is-coming-whats-new-and-migration-guidance"],
};

export const bscTestnet: NetworkProfile = {
  id: "bsc-testnet",
  name: "BSC Testnet",
  kind: "bsc",
  deprecated: false,
  chainId: 97,
  rpcUrls: ["https://data-seed-prebsc-1-s1.bnbchain.org:8545"],
  wsUrls: [],
  explorerUrl: "https://testnet.bscscan.com",
  gatewayUrl: null,
  genesisHash: "0x6d3c66c5357ec91d5c43af47e234a939b22557cbb552dc45bebbceeed90fbe34",
  nativeCurrency: TBNB,
  pqPrecompiles: {
    mldsa44: ["0x0000000000000000000000000000000000000071", "0x0000000000000000000000000000000000000101"],
    slhdsaSha2_128s: ["0x0000000000000000000000000000000000000072", "0x0000000000000000000000000000000000000102"],
    status: "conflict",
    activationTimestamp: null,
  },
  status: { chainId: "confirmed", rpcUrls: "confirmed", explorerUrl: "confirmed", gatewayUrl: "unknown", genesisHash: "confirmed" },
  notes: [
    "BEP-736 PQ verify precompiles are draft. Address candidates conflict; probe before use.",
  ],
  sources: [
    "https://github.com/bnb-chain/BEPs/blob/master/BEPs/BEP-736.md",
    "https://github.com/bnb-chain/bsc/pull/3917",
  ],
};

/** Built-in fallback registry. A signed remote registry can override it (see loadRegistry). */
export const builtinProfiles: readonly NetworkProfile[] = [newl1Devnet3, newl1Devnet2, bscTestnet];

export const networks = { newl1Devnet3, newl1Devnet2, bscTestnet } as const;

export function getProfile(id: string, registry: readonly NetworkProfile[] = builtinProfiles): NetworkProfile {
  const p = registry.find((x) => x.id === id);
  if (!p) {
    throw new Error(`Unknown network profile "${id}". Known: ${registry.map((x) => x.id).join(", ")}`);
  }
  return p;
}

/** Override fields of a profile, e.g. the Devnet-3 RPC on day one, without editing the registry. */
export function withOverrides(
  profile: NetworkProfile,
  overrides: Partial<Pick<NetworkProfile, "chainId" | "rpcUrls" | "wsUrls" | "explorerUrl" | "gatewayUrl" | "genesisHash">>,
): NetworkProfile {
  return { ...profile, ...overrides };
}

/** True if the profile has what is needed to connect and sign. */
export function isUsable(p: NetworkProfile): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  if (p.chainId === null) missing.push("chainId");
  if (p.rpcUrls.length === 0) missing.push("rpcUrls");
  return { ok: missing.length === 0 && !p.deprecated, missing: p.deprecated ? [...missing, "(deprecated)"] : missing };
}

/**
 * Merge registry profiles over the built-ins. This does not check a signature: verify the registry first
 * with verifyRegistry from the SDK (or `atomickit registry verify`).
 */
export function mergeRegistry(remote: readonly NetworkProfile[], base: readonly NetworkProfile[] = builtinProfiles): NetworkProfile[] {
  const byId = new Map(base.map((p) => [p.id, p] as const));
  for (const p of remote) byId.set(p.id, { ...byId.get(p.id), ...p });
  return [...byId.values()];
}

/** Registry file format: profiles plus an optional detached signature (see verifyRegistry in the SDK). */
export interface RegistryFile {
  version: 1;
  /** ISO timestamp of when the values were collected. */
  updatedAt: string;
  profiles: NetworkProfile[];
  signature?: { signer: string; sig: string };
}

/** Deterministic JSON (sorted keys) used for hashing and signing registries. */
export function canonicalJson(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canonicalJson).join(",")}]`;
  if (x && typeof x === "object")
    return `{${Object.keys(x as object)
      .filter((k) => (x as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((x as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(x);
}

/** The bytes a registry signature covers: everything except the signature itself. */
export function registrySigningPayload(r: RegistryFile): string {
  return canonicalJson({ version: r.version, updatedAt: r.updatedAt, profiles: r.profiles });
}

export function parseRegistry(json: unknown): RegistryFile {
  const r = json as RegistryFile;
  if (!r || r.version !== 1 || !Array.isArray(r.profiles)) throw new Error("not an AtomicKit registry v1");
  for (const p of r.profiles) {
    if (typeof p.id !== "string" || !p.id) throw new Error("registry profile without id");
    if (p.chainId !== null && (!Number.isInteger(p.chainId) || p.chainId <= 0)) throw new Error(`bad chainId in ${p.id}`);
    for (const u of [...(p.rpcUrls ?? []), ...(p.wsUrls ?? [])])
      if (!/^(https?|wss?):\/\//.test(u)) throw new Error(`bad URL in ${p.id}: ${u}`);
  }
  return r;
}

/** Read a registry JSON file (Node.js). Does not check the signature: use verifyRegistry from the SDK. */
export async function loadRegistryFile(path: string): Promise<RegistryFile> {
  const { readFile } = await import("node:fs/promises");
  return parseRegistry(JSON.parse(await readFile(path, "utf8")));
}

export function makeRegistry(profiles: NetworkProfile[], updatedAt = new Date().toISOString()): RegistryFile {
  return { version: 1, updatedAt, profiles };
}
