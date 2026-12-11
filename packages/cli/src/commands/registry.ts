import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { bytesToHex, type Hex } from "viem";
import { parseRegistry } from "@onchain-nomad/newl1-profiles";
import { signRegistry, verifyRegistry } from "@onchain-nomad/newl1-sdk";
import { loadKey } from "../keys.js";
import { print } from "../context.js";

export async function cmdRegistry(args: string[]): Promise<number> {
  const [sub, ...rest] = args;
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { key: { type: "string" }, signer: { type: "string", multiple: true }, out: { type: "string" } } });
  const file = positionals[0];
  if (!file) throw new Error("usage: newl1 registry sign|verify <file>");
  const reg = parseRegistry(JSON.parse(await readFile(file, "utf8")));
  if (sub === "sign") {
    if (!values.key) throw new Error("registry sign needs --key <secp256k1 keystore>");
    const k = await loadKey(values.key);
    if (k.scheme !== "secp256k1") throw new Error("registry signing key must be secp256k1");
    const signed = await signRegistry(reg, bytesToHex(k.secret) as Hex);
    k.secret.fill(0);
    await writeFile(values.out ?? file, JSON.stringify(signed, null, 2) + "\n");
    print(`signed by ${signed.signature!.signer} -> ${values.out ?? file}`);
    return 0;
  }
  if (sub === "verify") {
    if (!values.signer?.length) throw new Error("registry verify needs --signer 0x.. (one or more)");
    const t = await verifyRegistry(reg, values.signer as Hex[]);
    print(t.ok ? `ok: signed by trusted ${t.signer}` : `REJECTED: ${t.reason}`);
    return t.ok ? 0 : 1;
  }
  throw new Error("usage: newl1 registry sign|verify <file>");
}
