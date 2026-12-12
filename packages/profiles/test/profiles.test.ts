import { describe, expect, it } from "vitest";
import { builtinProfiles, getProfile, isUsable, mergeRegistry, withOverrides } from "../src/index.js";

// Devnet-3 as it was before its values were published; the built-in gets filled on day one.
const unfilled = { ...getProfile("newl1-devnet-3"), chainId: null, rpcUrls: [] };

describe("profiles", () => {
  it("a profile without chain ID and RPC is not usable", () => {
    expect(isUsable(unfilled)).toEqual({ ok: false, missing: ["chainId", "rpcUrls"] });
  });
  it("overrides fill in day-one values", () => {
    const p = withOverrides(unfilled, { chainId: 1, rpcUrls: ["https://x"] });
    expect(isUsable(p).ok).toBe(true);
  });
  it("Devnet-2 is deprecated", () => {
    expect(isUsable(getProfile("newl1-devnet-2")).ok).toBe(false);
  });
  it("throws on unknown ids and merges remote registries", () => {
    expect(() => getProfile("nope")).toThrow(/Known:/);
    const merged = mergeRegistry([{ ...getProfile("newl1-devnet-3"), chainId: 42 }]);
    expect(merged.find((p) => p.id === "newl1-devnet-3")?.chainId).toBe(42);
    expect(merged.length).toBe(builtinProfiles.length);
  });
});
