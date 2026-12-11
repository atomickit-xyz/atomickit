import { readFile } from "node:fs/promises";
import { bytesToHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { decryptKeystore, isKeystore, pqKeygen, type KeystoreScheme, type PqScheme } from "@atomickit/newl1-sdk";
import { getPassword } from "./password.js";

export interface LoadedKey {
  scheme: KeystoreScheme;
  secret: Uint8Array;
  publicId: string;
}

/** Load a keystore (encrypted) or a legacy plaintext seed file. */
export async function loadKey(path: string): Promise<LoadedKey> {
  const json = JSON.parse(await readFile(path, "utf8")) as unknown;
  if (isKeystore(json)) {
    const secret = decryptKeystore(json, await getPassword(`Password for ${path}: `));
    return { scheme: json.scheme, secret, publicId: json.publicId };
  }
  const legacy = json as { scheme?: KeystoreScheme; seed?: string; publicKey?: string };
  if (legacy.seed && legacy.scheme) {
    process.stderr.write(`warning: ${path} is an UNENCRYPTED seed file\n`);
    return { scheme: legacy.scheme, secret: Uint8Array.from(Buffer.from(legacy.seed, "hex")), publicId: legacy.publicKey ?? "" };
  }
  throw new Error(`${path} is not an AtomicKit keystore`);
}

export function publicIdFor(scheme: KeystoreScheme, secret: Uint8Array): string {
  if (scheme === "secp256k1") return privateKeyToAccount(bytesToHex(secret) as Hex).address;
  return bytesToHex(pqKeygen(scheme as PqScheme, secret).publicKey);
}
