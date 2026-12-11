# newl1-sdk

**Unofficial** TypeScript SDK, CLI and post-quantum readiness scanner for BNB Chain **New L1**.
Built for Devnet-3 (starts Dec 14, 2026 02:00 UTC / Dec 13, 6:00 PM PT). Not affiliated with or endorsed by BNB Chain.

> **Pre-1.0, devnet only.** Do not use keys that control real value. Parts of New L1 are unpublished; this SDK labels every assumption and refuses to sign when it can't verify the network.

## Why

New L1 has a native atomic batch transaction (type `0x76`, 1 to 64 calls) and a Gateway bundle API, but its docs say there is no supported SDK or client codec yet. Post-quantum signing is announced but its format is unpublished. This project fills the documented gap now and puts PQ behind a pluggable signer, plus a scanner that tells you what breaks when accounts move to PQ keys.

## Packages

| Package | What it does |
| --- | --- |
| [`@onchain-nomad/newl1-profiles`](packages/profiles) | Network profiles with per-field provenance (confirmed / draft / unknown) |
| [`@onchain-nomad/newl1-sdk`](packages/sdk) | Network probe, limits, PQ signers (ML-DSA-44, SLH-DSA), Gateway bundle client |
| [`@onchain-nomad/newl1-scanner`](packages/scanner) | PQ readiness scan of Solidity, off-chain code, bytecode and deployed contracts |
| [`@onchain-nomad/newl1-cli`](packages/cli) | `newl1 doctor`, `scan`, `keygen`, `limits`, `profiles`, `bundle-check` |

## Quickstart

```bash
pnpm install && pnpm build

# What do we know about each network?
node packages/cli/dist/index.js profiles

# Check that a node accepts our 0x76 encoding (no funds needed)
node packages/cli/dist/index.js codec-probe --rpc <rpc url>

# Probe a network before you sign anything
node packages/cli/dist/index.js doctor --profile bsc-testnet
node packages/cli/dist/index.js doctor --profile newl1-devnet-3 --rpc <devnet-3 rpc url>

# Scan a codebase for post-quantum blockers (text, json or sarif)
node packages/cli/dist/index.js scan examples
node packages/cli/dist/index.js scan ./contracts --format sarif --out pq.sarif --fail-on high

# PQ key tooling and limits
node packages/cli/dist/index.js keygen --scheme ml-dsa-44
node packages/cli/dist/index.js limits
```

```ts
import { createNewL1Client, networks, mldsa44Signer, withOverrides } from "@onchain-nomad/newl1-sdk";

const profile = withOverrides(networks.newl1Devnet3, { chainId: 0 /* day-one value */, rpcUrls: ["https://..."] });
const client = await createNewL1Client({ profile, signer: mldsa44Signer(seed) });

const report = await client.doctor();           // chain ID, client, genesis, newl1_* methods, Gateway
const res = await client.sendBundle([txA, txB]); // { guarantee: "ordered-contiguous", ... }
```

## Three kinds of "bundle"

| Mechanism | Scope | All-or-nothing? |
| --- | --- | --- |
| `0x76` batch | One account, 1 to 64 calls | **Yes**, by consensus |
| Gateway bundle | Up to 32 signed txs, any senders | Ordering yes, **execution no** |
| ERC-4337 UserOp bundle | BSC only | Per UserOp |

The SDK never reports a Gateway bundle as atomic.

## Status

| Feature | Status |
| --- | --- |
| Network profiles + `doctor` | Works (Devnet-3 values pending) |
| PQ readiness scanner | Works (heuristic, advisory) |
| ML-DSA-44 / SLH-DSA keys and signatures | Works (BEP-736 sizes) |
| Gateway `newl1_sendBundle` | Experimental (docs PR #983, unmerged) |
| `0x76` encoder | **Decodes on Devnet-2** (our own codec, found by probing the node; see docs/0x76-format.md). Funded-tx confirmation pending |
| New L1 native PQ signing | **Candidate** (SLH-DSA access key on your existing address); test with `newl1 codec-probe` on Devnet-3 |
| BSC ERC-4337 PQ account helper | Planned (week 1 to 2) |

Docs:

- [docs/implementation-plan.md](docs/implementation-plan.md): phases, tasks, gates and exit criteria
- [docs/launch-plan.md](docs/launch-plan.md): audience, messaging, assets and launch timeline
- [docs/smoke-checklist.md](docs/smoke-checklist.md): release checklist (`pnpm smoke`, `pnpm smoke --network`)
- [docs/status.md](docs/status.md): what is confirmed vs unknown
- [docs/0x76-format.md](docs/0x76-format.md): the 0x76 wire format we found, with evidence
- [docs/day-one.md](docs/day-one.md): Devnet-3 launch runbook

## License

MIT
