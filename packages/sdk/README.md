# @atomickit/newl1-sdk

TypeScript SDK for BNB Chain **New L1**: network probing, native **0x76** atomic batches, Gateway bundles, and opt-in **post-quantum** signing.

> **Independent, devnet only, pre-1.0.** Not affiliated with BNB Chain. Do not use keys that control real value.

Part of [AtomicKit](https://atomickit.xyz) ([GitHub](https://github.com/atomickit-xyz/atomickit), [@atomickit_xyz](https://x.com/atomickit_xyz) on X).

```bash
npm i @atomickit/newl1-sdk
```

```ts
import { createNewL1Client, networks, withOverrides, signBatchSecp256k1, gasWithMargin } from "@atomickit/newl1-sdk";

const profile = withOverrides(networks.newl1Devnet3, { chainId: 1234, rpcUrls: ["https://…"] });
const client = await createNewL1Client({ profile });
await client.doctor(); // refuses to sign later if the chain ID does not match

const hash = await client.sendBatch(
  [{ to: tokenAddress, data: approveCalldata }, { to: dexAddress, data: swapCalldata }],
  { from: account, gas: gasWithMargin(estimate), sign: (tx) => signBatchSecp256k1(tx, privateKey) },
);
```

| Feature | Status |
| --- | --- |
| `probeNetwork` / `doctor` | Works |
| 0x76 codec (`buildBatch`, `signBatchSecp256k1`, `signBatchWithAccessKey`) | Layout confirmed on Devnet-2; see [0x76-format.md](https://github.com/atomickit-xyz/atomickit/blob/main/docs/reference/0x76-format.md) |
| Gateway bundles (`sendBundle`, `trackBundle`) | Experimental (docs PR #983) |
| ML-DSA-44 / SLH-DSA keys, BEP-736 encoding | Works |
| PQ access key on an existing address (`pqAccount`) | Candidate, unverified on chain |
| Encrypted keystore | Works (scrypt + AES-256-GCM) |

A Gateway bundle is **never** reported as atomic: ordering is contiguous, but each transaction keeps its own outcome.
