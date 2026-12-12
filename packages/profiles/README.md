# @atomickit/newl1-profiles

Network profiles for BNB Chain **New L1** devnets and **BSC Testnet**, with per-field provenance (`confirmed`, `documented`, `draft`, `conflict`, `unknown`).

> **Independent, devnet only, pre-1.0.** Not affiliated with BNB Chain. Do not use keys that control real value.

Part of [AtomicKit](https://atomickit.xyz) ([GitHub](https://github.com/atomickit-xyz/atomickit), [@atomickit_xyz](https://x.com/atomickit_xyz) on X).

```bash
npm i @atomickit/newl1-profiles
```

```ts
import { getProfile, withOverrides, isUsable, loadRegistryFile } from "@atomickit/newl1-profiles";

const devnet3 = withOverrides(getProfile("newl1-devnet-3"), { chainId: 1234, rpcUrls: ["https://…"] });
isUsable(devnet3); // { ok: true, missing: [] }
```

Never hardcode chain IDs or precompile addresses in app code. Resolve a profile, then probe it with `probeNetwork` from `@atomickit/newl1-sdk` before signing.

Status of every value: [docs/reference/status.md](https://github.com/atomickit-xyz/atomickit/blob/main/docs/reference/status.md).
