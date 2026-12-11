import { describe, expect, it } from "vitest";
import { encryptKeystore, decryptKeystore, KeystorePasswordError, isKeystore } from "../src/index.js";

const secret = new Uint8Array(32).map((_, i) => i);
const N = 1 << 10; // fast for tests

describe("keystore", () => {
  it("round-trips the secret", () => {
    const ks = encryptKeystore(secret, "correct horse", "ml-dsa-44", "0xabc", { n: N });
    expect(isKeystore(ks)).toBe(true);
    expect(JSON.stringify(ks)).not.toContain(Buffer.from(secret).toString("hex"));
    expect(decryptKeystore(ks, "correct horse")).toEqual(secret);
  });
  it("rejects a wrong password", () => {
    const ks = encryptKeystore(secret, "a", "secp256k1", "0x1", { n: N });
    expect(() => decryptKeystore(ks, "b")).toThrow(KeystorePasswordError);
  });
  it("rejects tampering with scheme or publicId (bound as AAD)", () => {
    const ks = encryptKeystore(secret, "pw", "secp256k1", "0x1", { n: N });
    expect(() => decryptKeystore({ ...ks, scheme: "ml-dsa-44" }, "pw")).toThrow(KeystorePasswordError);
    expect(() => decryptKeystore({ ...ks, publicId: "0x2" }, "pw")).toThrow(KeystorePasswordError);
  });
  it("rejects bad inputs", () => {
    expect(() => encryptKeystore(new Uint8Array(31), "pw", "secp256k1", "x", { n: N })).toThrow(/32 bytes/);
    expect(() => encryptKeystore(secret, "", "secp256k1", "x", { n: N })).toThrow(/empty/);
    const ks = encryptKeystore(secret, "pw", "secp256k1", "x", { n: N });
    expect(() => decryptKeystore({ ...ks, kdf: { ...ks.kdf, n: 1 << 24 } }, "pw")).toThrow(/out of range/);
  });
});
