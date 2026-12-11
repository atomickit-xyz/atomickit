import { builtinProfiles, getProfile, loadRegistryFile, withOverrides, type NetworkProfile } from "@onchain-nomad/newl1-profiles";
import { applyRegistry } from "@onchain-nomad/newl1-sdk";
import type { Hex } from "viem";

export const VERSION = "0.0.1";
export const BANNER = "newl1 v" + VERSION + " (unofficial, devnet only, pre-1.0: do not use keys that hold real value)";

export function print(s: string) {
  process.stdout.write(s + "\n");
}

/**
 * Profiles = built-ins, overlaid with --registry <file> or NEWL1_REGISTRY.
 * If NEWL1_TRUSTED_SIGNERS (comma-separated addresses) is set, the registry must be signed by one of them.
 */
export async function loadProfiles(registryPath?: string): Promise<NetworkProfile[]> {
  const path = registryPath ?? process.env.NEWL1_REGISTRY;
  if (!path) return [...builtinProfiles];
  const reg = await loadRegistryFile(path);
  const trusted = process.env.NEWL1_TRUSTED_SIGNERS?.split(",").map((s) => s.trim()).filter(Boolean) as Hex[] | undefined;
  return applyRegistry(reg, trusted?.length ? { trustedSigners: trusted } : {});
}

export async function resolveProfile(o: { profile?: string; registry?: string; rpc?: string; gateway?: string }): Promise<NetworkProfile> {
  let p = getProfile(o.profile ?? "newl1-devnet-3", await loadProfiles(o.registry));
  if (o.rpc) p = withOverrides(p, { rpcUrls: [o.rpc] });
  if (o.gateway) p = withOverrides(p, { gatewayUrl: o.gateway });
  return p;
}
