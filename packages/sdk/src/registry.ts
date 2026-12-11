import { hashMessage, recoverMessageAddress, isAddressEqual, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mergeRegistry, registrySigningPayload, builtinProfiles, type NetworkProfile, type RegistryFile } from "@onchain-nomad/newl1-profiles";

/** Sign a registry with an EIP-191 personal signature over its canonical JSON. */
export async function signRegistry(r: RegistryFile, privateKey: Hex): Promise<RegistryFile> {
  const account = privateKeyToAccount(privateKey);
  const sig = await account.signMessage({ message: registrySigningPayload(r) });
  return { ...r, signature: { signer: account.address, sig } };
}

export type RegistryTrust = { ok: true; signer: Hex } | { ok: false; reason: string };

/** Verify the registry signature against a list of trusted signer addresses. */
export async function verifyRegistry(r: RegistryFile, trustedSigners: readonly Hex[]): Promise<RegistryTrust> {
  if (!r.signature) return { ok: false, reason: "registry is not signed" };
  let signer: Hex;
  try {
    signer = await recoverMessageAddress({ message: registrySigningPayload(r), signature: r.signature.sig as Hex });
  } catch {
    return { ok: false, reason: "malformed signature" };
  }
  if (!isAddressEqual(signer, r.signature.signer as Hex)) return { ok: false, reason: "signature does not match the declared signer" };
  if (!trustedSigners.some((t) => isAddressEqual(t, signer))) return { ok: false, reason: `signer ${signer} is not trusted` };
  return { ok: true, signer };
}

/**
 * Merge a remote/file registry over the built-ins. With `trustedSigners`, an unsigned
 * or untrusted registry is rejected; without, the caller accepts it as-is (local files).
 */
export async function applyRegistry(r: RegistryFile, opts: { trustedSigners?: readonly Hex[] } = {}): Promise<NetworkProfile[]> {
  if (opts.trustedSigners) {
    const t = await verifyRegistry(r, opts.trustedSigners);
    if (!t.ok) throw new Error(`registry rejected: ${t.reason}`);
  }
  return mergeRegistry(r.profiles, builtinProfiles);
}

export const registryHash = (r: RegistryFile): Hex => hashMessage(registrySigningPayload(r));
