import { describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { makeRegistry, getProfile, withOverrides, parseRegistry } from "@onchain-nomad/newl1-profiles";
import { signRegistry, verifyRegistry, applyRegistry } from "../src/index.js";

const pk = ("0x" + "33".repeat(32)) as `0x${string}`;
const signer = privateKeyToAccount(pk).address;
const devnet3 = withOverrides(getProfile("newl1-devnet-3"), { chainId: 4242, rpcUrls: ["https://rpc.example"] });

describe("registry", () => {
  it("signs and verifies; detects tampering and untrusted signers", async () => {
    const r = await signRegistry(makeRegistry([devnet3], "2026-12-14T02:00:00Z"), pk);
    expect(await verifyRegistry(r, [signer])).toEqual({ ok: true, signer });
    const tampered = { ...r, profiles: [{ ...devnet3, rpcUrls: ["https://evil.example"] }] };
    expect((await verifyRegistry(tampered, [signer])).ok).toBe(false);
    expect((await verifyRegistry(r, ["0x0000000000000000000000000000000000000001"])).ok).toBe(false);
    expect((await verifyRegistry(makeRegistry([devnet3]), [signer])).ok).toBe(false);
  });
  it("applyRegistry merges over built-ins and enforces trust when asked", async () => {
    const r = await signRegistry(makeRegistry([devnet3]), pk);
    const merged = await applyRegistry(r, { trustedSigners: [signer] });
    expect(merged.find((p) => p.id === "newl1-devnet-3")?.chainId).toBe(4242);
    expect(merged.find((p) => p.id === "bsc-testnet")?.chainId).toBe(97);
    await expect(applyRegistry(makeRegistry([devnet3]), { trustedSigners: [signer] })).rejects.toThrow(/not signed/);
  });
  it("parseRegistry validates input", () => {
    expect(() => parseRegistry({ version: 2, profiles: [] })).toThrow();
    expect(() => parseRegistry({ version: 1, profiles: [{ ...devnet3, rpcUrls: ["ftp://x"] }] })).toThrow(/bad URL/);
    expect(() => parseRegistry({ version: 1, profiles: [{ ...devnet3, chainId: -1 }] })).toThrow(/chainId/);
  });
});
