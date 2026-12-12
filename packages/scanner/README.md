# @atomickit/newl1-scanner

Post-quantum readiness scanner for Solidity, off-chain code, EVM bytecode and deployed contracts. Text, JSON and SARIF 2.1.0 output.

> **Independent, devnet only, pre-1.0.** Not affiliated with BNB Chain. Do not use keys that control real value.

Part of [AtomicKit](https://atomickit.xyz) ([GitHub](https://github.com/atomickit-xyz/atomickit), [@atomickit_xyz](https://x.com/atomickit_xyz) on X).

```bash
npm i @atomickit/newl1-scanner
```

```ts
import { scan, toSarif } from "@atomickit/newl1-scanner";
const report = await scan({ paths: ["./contracts"], ignore: ["**/mocks/**"] });
```

| Rule | Finds |
| --- | --- |
| PQ001 | `ecrecover` / `ECDSA.recover` (source) or STATICCALL to 0x01 (bytecode) |
| PQ002 | Fixed 64/65-byte signature checks |
| PQ003 | EIP-2612 permit / EIP-712 approvals |
| PQ004 | Permit2 |
| PQ005 | Signature checks without EIP-1271 |
| PQ006 | `tx.origin` / EOA-only gates |
| PQ007 | Address derived from a public key |
| PQ008 | Hardcoded ecrecover gas, small signature budgets |
| PQ009 | secp256k1-only key handling |
| PQ010 | Classical (secp256k1, P256, WebAuthn) access key on a New L1 account; admin keys are high. `atomickit scan --address 0x… --rpc … --key-id 0x…` (keys cannot be listed, so pass the IDs) |

Silence a finding with `// atomickit-scan-ignore PQ001` on the same line (or alone on the line above), or a whole file with `// atomickit-scan-ignore-file`.
Advisory and heuristic: expect false positives.
