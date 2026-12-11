/**
 * Encrypted keystore for one 32-byte secret: a secp256k1 private key or a PQ master seed.
 * scrypt (N=2^17, r=8, p=1) + AES-256-GCM. Only the 32-byte secret is stored, never the
 * expanded PQ secret key. Node.js only.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export type KeystoreScheme = "secp256k1" | "ml-dsa-44" | "slh-dsa-sha2-128s" | "slh-dsa-shake-128s";

export interface KeystoreV1 {
  version: 1;
  kind: "newl1-keystore";
  scheme: KeystoreScheme;
  /** Public identifier to show without decrypting (address or public key hex). */
  publicId: string;
  kdf: { name: "scrypt"; n: number; r: number; p: number; salt: string };
  cipher: { name: "aes-256-gcm"; iv: string; tag: string };
  ciphertext: string;
}

export interface KeystoreOptions {
  /** scrypt cost; lower only in tests. Default 2^17. */
  n?: number;
}

const DEFAULT_N = 1 << 17;
const R = 8;
const P = 1;

function deriveKey(password: string, salt: Buffer, n: number): Buffer {
  if (password.length === 0) throw new Error("keystore password must not be empty");
  return scryptSync(password.normalize("NFKC"), salt, 32, { N: n, r: R, p: P, maxmem: 256 * n * R + 1024 * 1024 });
}

/** Encrypt a 32-byte secret. The scheme and publicId are bound to the ciphertext as AAD. */
export function encryptKeystore(secret: Uint8Array, password: string, scheme: KeystoreScheme, publicId: string, opts: KeystoreOptions = {}): KeystoreV1 {
  if (secret.length !== 32) throw new Error("keystore secret must be 32 bytes");
  const n = opts.n ?? DEFAULT_N;
  const salt = randomBytes(32);
  const iv = randomBytes(12);
  const key = deriveKey(password, salt, n);
  try {
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(`newl1-keystore/v1/${scheme}/${publicId}`));
    const ciphertext = Buffer.concat([cipher.update(secret), cipher.final()]);
    return {
      version: 1,
      kind: "newl1-keystore",
      scheme,
      publicId,
      kdf: { name: "scrypt", n, r: R, p: P, salt: salt.toString("hex") },
      cipher: { name: "aes-256-gcm", iv: iv.toString("hex"), tag: cipher.getAuthTag().toString("hex") },
      ciphertext: ciphertext.toString("hex"),
    };
  } finally {
    key.fill(0);
  }
}

export class KeystorePasswordError extends Error {
  constructor() {
    super("wrong password or corrupted keystore");
    this.name = "KeystorePasswordError";
  }
}

/** Decrypt and return the 32-byte secret. Caller should .fill(0) it when done. */
export function decryptKeystore(ks: KeystoreV1, password: string): Uint8Array {
  if (ks.version !== 1 || ks.kind !== "newl1-keystore") throw new Error("not an AtomicKit keystore v1");
  if (ks.kdf.name !== "scrypt" || ks.cipher.name !== "aes-256-gcm") throw new Error("unsupported keystore algorithms");
  if (ks.kdf.r !== R || ks.kdf.p !== P || ks.kdf.n < 1 << 10 || ks.kdf.n > 1 << 20) throw new Error("keystore scrypt parameters out of range");
  const key = deriveKey(password, Buffer.from(ks.kdf.salt, "hex"), ks.kdf.n);
  try {
    const d = createDecipheriv("aes-256-gcm", key, Buffer.from(ks.cipher.iv, "hex"));
    d.setAAD(Buffer.from(`newl1-keystore/v1/${ks.scheme}/${ks.publicId}`));
    d.setAuthTag(Buffer.from(ks.cipher.tag, "hex"));
    const out = Buffer.concat([d.update(Buffer.from(ks.ciphertext, "hex")), d.final()]);
    if (out.length !== 32) throw new KeystorePasswordError();
    return new Uint8Array(out);
  } catch (e) {
    if (e instanceof KeystorePasswordError) throw e;
    throw new KeystorePasswordError();
  } finally {
    key.fill(0);
  }
}

export function isKeystore(x: unknown): x is KeystoreV1 {
  return typeof x === "object" && x !== null && (x as KeystoreV1).kind === "newl1-keystore";
}

/** Constant-time comparison helper for tests and callers checking derived public IDs. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}
