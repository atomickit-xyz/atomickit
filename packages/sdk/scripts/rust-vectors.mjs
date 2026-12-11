// Export reference vectors from the TypeScript SDK for the Rust port's tests.
// Usage: pnpm build && pnpm rust:vectors   (writes rust/newl1/tests/vectors/*.json)
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { privateKeyToAccount } from "viem/accounts";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s, slh_dsa_shake_128s } from "@noble/post-quantum/slh-dsa.js";
import { concatHex } from "viem";
import {
  buildBatch, batchSignPayload, batchAccessKeySignPayload, feePayerSignPayload, keyAuthorizationHash,
  signBatchSecp256k1, signBatchWithAccessKey, signFeePayer, signKeyAuthorization, deriveSchemeSeed, pqKeygen,
  pqAccessKey, buildPqKeyAuthorization, signBatchWithPqAccessKey, keychainSignature, serializeSignedBatch,
  PQ_SIGNATURE_PREFIX, PQ_KEY_TYPE, bscPqOwner, bscUserOpHash, signUserOperationPq, verifyPqUserOpSignature,
  pqUserOpSignatureBytes, BSC_PQ_ALGORITHM_ID, encodePrecompileInput, builtinProfiles, makeRegistry,
  signRegistry, registryHash, classifyProbe, checkBundle, gasWithMargin,
} from "../dist/index.js";
import { canonicalJson, registrySigningPayload, mergeRegistry } from "@onchain-nomad/newl1-profiles";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const outDir = join(root, "rust/newl1/tests/vectors");
const hex = (b) => "0x" + Buffer.from(b).toString("hex");
const str = (v) => (typeof v === "bigint" ? v.toString() : v);

const rootKey = "0x" + "11".repeat(32);
const accessKey = "0x" + "22".repeat(32);
const sponsorKey = "0x" + "33".repeat(32);
const account = privateKeyToAccount(rootKey).address;
const A = "0x" + "aa".repeat(20);
const B = "0x" + "bb".repeat(20);
const base = { chainId: 1105, nonce: 0n, gas: 100_000n, maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n };

const grant = await signKeyAuthorization(
  { chainId: 1105, keyType: 0, keyId: privateKeyToAccount(accessKey).address, account, f4: 1_900_000_000n, f7: 1n },
  rootKey,
);

const cases = [
  ["single-call", { ...base, calls: [{ to: A, data: "0x1234" }] }],
  ["two-calls-validity-window", { ...base, nonce: 7n, calls: [{ to: A, data: "0x1234" }, { to: B, value: 5n }], validAfter: 10, validBefore: 2_000_000_000 }],
  ["create-first", { ...base, nonce: 1n, gas: 16_777_216n, calls: [{ to: null, data: "0x6080604052" }, { to: A, value: 10n ** 30n }] }],
  ["large-fees", { ...base, nonce: 2n ** 63n, maxFeePerGas: 2n ** 100n, maxPriorityFeePerGas: 2n ** 64n, calls: [{ to: B, value: 2n ** 255n, data: "0x" + "ab".repeat(100) }] }],
  ["sponsored", { ...base, nonce: 3n, sponsored: true, calls: [{ to: A, data: "0xdeadbeef" }] }],
  ["inline-key-grant", { ...base, nonce: 4n, keyAuthorization: grant, calls: [{ to: A, data: "0x" }] }],
];

const codec = [];
for (const [name, fields] of cases) {
  const tx = buildBatch(fields);
  const v = {
    name,
    fields: JSON.parse(JSON.stringify(fields, (_, x) => str(x))),
    signPayload: batchSignPayload(tx),
    accessKeySignPayload: batchAccessKeySignPayload(tx, account),
    rootSigned: null,
    accessKeySigned: null,
  };
  if (tx.sponsored) {
    v.feePayerSignPayload = feePayerSignPayload(tx, account);
    const sponsoredTx = await signFeePayer(tx, account, sponsorKey);
    v.feePayerSignature = sponsoredTx.feePayerSignature;
    v.rootSigned = await signBatchSecp256k1(sponsoredTx, rootKey);
    v.accessKeySigned = await signBatchWithAccessKey(sponsoredTx, account, accessKey);
  } else {
    v.rootSigned = await signBatchSecp256k1(tx, rootKey);
    v.accessKeySigned = await signBatchWithAccessKey(tx, account, accessKey);
  }
  if (tx.keyAuthorization) v.keyAuthorizationHash = keyAuthorizationHash(tx.keyAuthorization);
  codec.push(v);
}

const mlDsa = [];
for (let i = 0; i < 3; i++) {
  const master = new Uint8Array(32).map((_, j) => (i * 31 + j * 7) & 0xff);
  const digest = new Uint8Array(32).map((_, j) => (i * 13 + j * 3 + 1) & 0xff);
  const kp = pqKeygen("ml-dsa-44", master);
  mlDsa.push({
    masterSeed: hex(master),
    derivedSeed: hex(deriveSchemeSeed(master, "ml-dsa-44")),
    slhDsaSha2DerivedSeed: hex(deriveSchemeSeed(master, "slh-dsa-sha2-128s")),
    slhDsaShakeDerivedSeed: hex(deriveSchemeSeed(master, "slh-dsa-shake-128s")),
    publicKey: hex(kp.publicKey),
    secretKey: hex(kp.secretKey),
    digest: hex(digest),
    deterministicSignature: hex(ml_dsa44.sign(digest, kp.secretKey, { extraEntropy: false })),
  });
}

// SLH-DSA signing is slow, so two cases per scheme.
const slhImpl = { "slh-dsa-sha2-128s": slh_dsa_sha2_128s, "slh-dsa-shake-128s": slh_dsa_shake_128s };
const slhDsa = [];
for (let i = 0; i < 2; i++) {
  const master = new Uint8Array(32).map((_, j) => (i * 17 + j * 5 + 3) & 0xff);
  const digest = new Uint8Array(32).map((_, j) => (i * 7 + j * 11 + 2) & 0xff);
  for (const [scheme, impl] of Object.entries(slhImpl)) {
    const kp = pqKeygen(scheme, master);
    slhDsa.push({
      scheme,
      masterSeed: hex(master),
      publicKey: hex(kp.publicKey),
      secretKey: hex(kp.secretKey),
      digest: hex(digest),
      deterministicSignature: hex(impl.sign(digest, kp.secretKey, { extraEntropy: false })),
    });
  }
}

// PQ access key (candidate format, pqAccount.ts). TS signs hedged, so the deterministic batch is
// assembled from the same pieces with extraEntropy: false, then checked against TS's own output
// everywhere except the random signature bytes.
const pqMaster = new Uint8Array(32).fill(5);
const pqKey = pqAccessKey(pqMaster);
const pqGrant = await buildPqKeyAuthorization({ chainId: 1105, account, key: pqKey, rootPrivateKey: rootKey });
const pqTx = buildBatch({ ...base, gas: 500_000n, nonce: 9n, calls: [{ to: A }], keyAuthorization: pqGrant });
const pqPayload = batchAccessKeySignPayload(pqTx, account);
const pqSecret = pqKeygen("slh-dsa-shake-128s", pqMaster).secretKey;
const pqDetSig = hex(slh_dsa_shake_128s.sign(Buffer.from(pqPayload.slice(2), "hex"), pqSecret, { extraEntropy: false }));
const pqAccount = {
  keyType: PQ_KEY_TYPE,
  signaturePrefix: PQ_SIGNATURE_PREFIX,
  masterSeed: hex(pqMaster),
  publicKey: pqKey.publicKey,
  keyId: pqKey.keyId,
  account,
  fields: JSON.parse(JSON.stringify({ ...base, gas: 500_000n, nonce: 9n, calls: [{ to: A }], keyAuthorization: pqGrant }, (_, x) => str(x))),
  keyAuthorizationHash: keyAuthorizationHash(pqGrant),
  accessKeySignPayload: pqPayload,
  deterministicSigned: serializeSignedBatch(pqTx, keychainSignature(account, concatHex([PQ_SIGNATURE_PREFIX, pqKey.publicKey, pqDetSig]))),
};
const hedged = signBatchWithPqAccessKey(pqTx, account, pqKey);
const sigHexLen = 2 * 7856;
if (hedged.length !== pqAccount.deterministicSigned.length || hedged.slice(0, -sigHexLen) !== pqAccount.deterministicSigned.slice(0, -sigHexLen))
  throw new Error("deterministic PQ batch does not match signBatchWithPqAccessKey's layout");

// BSC ERC-4337 PQ accounts (bscPq.ts). EntryPoint v0.8 userOpHash cases, then per-scheme owners
// with deterministic signatures (TS signs hedged; layout checked against signUserOperationPq).
const entryPoint = "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108";
const op = {
  sender: "0x1111111111111111111111111111111111111111", nonce: 0n, callData: "0x",
  callGasLimit: 100_000n, verificationGasLimit: 490_000n, preVerificationGas: 500_000n,
  maxFeePerGas: 1_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n, signature: "0x",
};
const opCases = [
  ["minimal", op, 97],
  ["mainnet-chain", op, 56],
  ["call-data-and-nonce", { ...op, nonce: (5n << 64n) | 3n, callData: "0xb61d27f6" + "ab".repeat(96) }, 97],
  ["factory", { ...op, factory: B, factoryData: "0x5fbfb9cf" + "00".repeat(64) }, 97],
  ["paymaster", { ...op, paymaster: A, paymasterVerificationGasLimit: 60_000n, paymasterPostOpGasLimit: 20_000n, paymasterData: "0x1234" }, 97],
  ["large-values", { ...op, nonce: 2n ** 255n, preVerificationGas: 2n ** 200n, maxFeePerGas: 2n ** 127n, callGasLimit: 2n ** 128n - 1n }, 56],
];
const bscOps = opCases.map(([name, o, chainId]) => ({
  name, chainId, userOperation: JSON.parse(JSON.stringify(o, (_, x) => str(x))), userOpHash: bscUserOpHash(o, entryPoint, chainId),
}));
const bscSeed = new Uint8Array(32).fill(9);
const bscImpl = { "ml-dsa-44": ml_dsa44, "slh-dsa-sha2-128s": slh_dsa_sha2_128s };
const bscOwners = [];
for (const [scheme, impl] of Object.entries(bscImpl)) {
  const owner = bscPqOwner(scheme, bscSeed);
  const hash = bscOps[0].userOpHash;
  const sk = pqKeygen(scheme, bscSeed).secretKey;
  const signature = concatHex([owner.publicKey, hex(impl.sign(Buffer.from(hash.slice(2), "hex"), sk, { extraEntropy: false }))]);
  const hedged = (await signUserOperationPq(op, { owner, entryPointAddress: entryPoint, chainId: 97 })).userOperation.signature;
  if (hedged.length !== signature.length || !hedged.startsWith(owner.publicKey) || !verifyPqUserOpSignature(scheme, signature, hash, owner.ownerKeyHash))
    throw new Error(`${scheme}: deterministic user-op signature does not match signUserOperationPq's layout`);
  const pkLen = (owner.publicKey.length - 2) / 2;
  const sigBytes = Buffer.from(signature.slice(2), "hex");
  bscOwners.push({
    scheme, algorithmId: BSC_PQ_ALGORITHM_ID[scheme], masterSeed: hex(bscSeed), publicKey: owner.publicKey,
    ownerKeyHash: owner.ownerKeyHash, signatureBytes: pqUserOpSignatureBytes(scheme), userOpHash: hash,
    deterministicSignature: signature,
    precompileInput: hex(encodePrecompileInput(sigBytes.subarray(0, pkLen), Buffer.from(hash.slice(2), "hex"), sigBytes.subarray(pkLen))),
  });
}

// Registry signing (EIP-191 over canonical JSON). The second profile has awkward strings and an
// extra field to pin down canonicalJson's escaping and key handling.
const odd = {
  ...builtinProfiles[2], id: "odd-profile", name: "Ünïcode \"quoted\" \\ back\tslash\n\u0001", notes: ["emoji 🚀", "</script>"],
  extraField: { z: 1, a: [true, null, "x"] }, chainId: 424242,
};
const registry = await signRegistry(makeRegistry([builtinProfiles[1], odd], "2026-12-11T00:00:00.000Z"), rootKey);
const registryVectors = {
  registry,
  signingPayload: registrySigningPayload(registry),
  canonicalOdd: canonicalJson(odd),
  hash: registryHash(registry),
  merged: mergeRegistry([{ id: "newl1-devnet-3", chainId: 777, rpcUrls: ["https://example.invalid/rpc"] }], builtinProfiles),
};

// Codec-probe classifier and bundle checks.
const probeMessages = [
  ["root-secp256k1", "tx hash 0xabc", true],
  ["self-sponsored", "-32000: self-sponsored fee payer is not allowed", false],
  ["root-secp256k1", "-32000: insufficient funds for gas * price + value", false],
  ["access-key-secp256k1", "-32000: signing key is not active", false],
  ["inline-key-grant", "-32000: AA shape is not executable (self-sponsorship, invalid inline authorization binding, keychain-signed CREATE, or unsupported form)", false],
  ["pq-access-key", "-32000: invalid NewL1 signature kind", false],
  ["root-secp256k1", "-32602: rlp: input too short for decode", false],
  ["access-key-secp256k1", "-32000: keychain verification failed", false],
  ["root-secp256k1", "-32000: something new", false],
].map(([variant, msg, sent]) => ({ variant, msg, sent, result: classifyProbe(variant, account, msg, sent) }));
const bundleChecks = [[["0x01", "0x0203"]], [[]], [["0x01"], [3_000_000n, 2_000_001n]]].map(([txs, gas]) => ({
  txs, declaredGas: gas?.map(String) ?? null, issues: checkBundle(txs, gas ? { declaredGas: gas } : {}),
}));
const gasMargins = [[100_000n, 10], [101n, 10], [21_000n, 15], [0n, 20]].map(([e, m]) => ({ estimated: String(e), marginPct: m, result: String(gasWithMargin(e, m)) }));

mkdirSync(outDir, { recursive: true });
const keys = { rootKey, accessKey, sponsorKey, account };
writeFileSync(join(outDir, "codec.json"), JSON.stringify({ keys, cases: codec }, null, 2) + "\n");
writeFileSync(join(outDir, "pq.json"), JSON.stringify(mlDsa, null, 2) + "\n");
writeFileSync(join(outDir, "pq-account.json"), JSON.stringify(pqAccount, null, 2) + "\n");
writeFileSync(join(outDir, "bsc-pq.json"), JSON.stringify({ entryPoint, userOps: bscOps, owners: bscOwners }, null, 2) + "\n");
writeFileSync(join(root, "rust/newl1/src/profiles.json"), JSON.stringify(builtinProfiles, null, 2) + "\n");
writeFileSync(join(outDir, "registry.json"), JSON.stringify(registryVectors, null, 2) + "\n");
writeFileSync(join(outDir, "behavior.json"), JSON.stringify({ probeMessages, bundleChecks, gasMargins }, null, 2) + "\n");
writeFileSync(join(outDir, "slh-dsa.json"), JSON.stringify(slhDsa, null, 2) + "\n");
console.log(`wrote ${codec.length} codec cases, ${mlDsa.length} ML-DSA-44 cases, ${slhDsa.length} SLH-DSA cases, 1 PQ access-key case and ${bscOps.length} + ${bscOwners.length} BSC ERC-4337 cases to ${outDir}`);
