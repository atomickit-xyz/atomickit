// The SDK verifies signatures that dilithium-py produced (written by ml_dsa_check.py).
import { readFileSync } from "node:fs";
import { pqVerify } from "../../packages/sdk/dist/index.js";
const v = JSON.parse(readFileSync(process.argv[2], "utf8"))["ml-dsa-44"];
const b = (h) => Uint8Array.from(Buffer.from(h, "hex"));
let bad = 0;
v.forEach((x, i) => {
  const ok = pqVerify("ml-dsa-44", b(x.publicKey), b(x.digest), b(x.foreignSignature));
  console.log(`  ${ok ? "ok  " : "FAIL"}  vector ${i}: dilithium-py signature verifies in the SDK`);
  bad += ok ? 0 : 1;
});
process.exit(bad ? 1 : 0);
