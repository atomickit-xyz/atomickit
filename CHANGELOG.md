# Changelog

## Unreleased

- Devnet-3 profile filled from the live network (Dec 14): chain ID 1105 (unchanged from Devnet-2), RPC and WebSocket, Gateway at the RPC address, genesis `0xe7bcb9be…f5b5`. Day-one report in `docs/compat/day-one-newl1-devnet-3-2026-12-14/`: our 0x76 codec is compatible; `newl1_sendBundle` and `newl1_subscribe` answer "Method not found".
- `pnpm live-demo`: says to bridge tBNB from BSC Testnet (New L1 has no faucet); `--rehearsal` lets `--chain-id` replace the profile's pinned chain ID and genesis, so rehearsals on the mock node keep working now that Devnet-3 is pinned.
- Website, README and `docs/reference/status.md` updated for Devnet-3: the hero card shows the day-one check (newl1/v0.1.3, 4 of 8 facts confirmed), the live demo says it waits on bridged funds and that Gateway bundles can't pass yet, and a Devnet-3 field note links the day-one report.
- Live demo ran on Devnet-3 (Dec 15): the 3-call 0x76 batch and the sponsored send succeeded; the Gateway bundle failed with "Method not found". It also showed that the node's 0x76 tx hash isn't keccak256 of the bytes sent (fixed below). Report in `docs/compat/live-demo-newl1-devnet-3-2026-12-15/`; the website shows the results and no longer promises explorer links when there is no explorer.
- Fix: `rawTxHash` and `batchHash` (TypeScript) and `raw_tx_hash` and `batch_hash` (Rust) now return the hash the node reports for 0x76 transactions. The node stores sender and sponsor signatures with v = 27/28, while we sign with v = 0/1, so keccak256 of the bytes sent was the wrong hash; `trackBundle` looked up receipts that never existed. New `canonicalBatchRaw` / `canonical_batch_raw`. Checked against both Devnet-3 demo transactions. The bytes sent don't change. The mock node hashes the same way.
- Website: the landing page opens with a six-scene story (0x76 batches, the missing SDK, network checks, post-quantum signature sizes, labeled facts, a Devnet-3 command); the existing sections follow it.
- Web scanner: the New L1 network option is now Devnet-3 (same RPC address; old `#network=newl1-devnet-2` links still open it).
- `codec-probe` (TypeScript and Rust): explanations no longer say "Devnet-2" when run on another network.

## 0.0.1 (2026-12-12)

- Project name **AtomicKit** ([atomickit.xyz](https://atomickit.xyz), [@atomickit_xyz](https://x.com/atomickit_xyz)): packages are `@atomickit/newl1-*`, the command is `atomickit`, the repo is `atomickit-xyz/atomickit`, and inline scan suppressions are `atomickit-scan-ignore`. Key derivation and keystore format identifiers are unchanged.
- `pnpm live-demo`: proves the SDK on a live network with real transactions (a 3-call 0x76 batch, a sponsored send from an empty account, a 3-tx Gateway bundle with receipt tracking); checks the network first, refuses mainnet chain IDs and Devnet-2, writes a report with a demo post draft and, with `--publish`, the website's `live.json`. `pnpm mock-node` is a local in-memory node for rehearsals.
- JSON-RPC: retry once when a reused keep-alive connection was reset before any reply. Post-quantum signing blocks the event loop for seconds, which could outlast a node's keep-alive timeout and make the next request (often the PQ probe or send) fail as "unknown". Fixes an intermittent CI failure in the codec-probe tests.
- Website: "Live demo" section, hero card and top bar read `live.json`; a waiting state until Devnet-3 results are published.
- `pnpm day-one`: one-command Devnet-3 day-one runner (endpoints, doctor, codec-probe, unfunded Gateway bundles, report, optional profile fill).
- Website: landing page and scanner in a ledger style (Newsreader and IBM Plex, self-hosted; light and dark), logo and social preview image.
- Network profiles for New L1 Devnet-3 (values pending), Devnet-2 (deprecated) and BSC Testnet.
- `probeNetwork` / `atomickit doctor`: chain ID pinning, client version, genesis reset detection, `newl1_*` method probe, Gateway reachability, BEP-736 precompile known-answer probe.
- ML-DSA-44 and SLH-DSA-SHA2-128s key generation, signing and BEP-736 precompile input encoding.
- 0x76 batch and Gateway bundle limit validators; declared-gas overpay check.
- Gateway `newl1_sendBundle` client (experimental; docs PR #983).
- PQ readiness scanner for Solidity, off-chain code and EVM bytecode with text, JSON and SARIF output.
- Own 0x76 codec: layout found from New L1 Devnet-2 decoder errors; root secp256k1 and keychain V2 access-key signing; inline key authorization (shape only). `client.sendBatch` now builds, signs and sends.
- PQ access-key candidate: SLH-DSA-SHAKE-128s key registered on an existing address, Tempo-style signature. Unverified on chain.
- `atomickit codec-probe`: checks a node against the codec using an empty key; `self-sponsored` variant confirms both signing hashes.
- Sponsored 0x76 transactions: `buildBatch({ sponsored: true })`, `signFeePayer`, `feePayerSignPayload` (hashes confirmed on Devnet-2).
- viem extension: `newl1Chain(profile)`, `signBatchWithAccount(tx, localAccount)`, `walletClient.extend(newl1Actions())` with `sendBatch`, `getKey`, `sendBundle`.
- Transaction flow: per-account `NonceManager`, `sendRawWithRetry` (retries -38004, never -38001), `waitForReceipt`, `trackBundle`, `getAccessKey`.
- CLI: `send` (root key or access key, secp256k1 or PQ candidate; `--dry-run`, `--wait`), `sim`, `bundle --track`, `keys`, `registry sign|verify`, `doctor --write-profile`.
- Encrypted keystore (scrypt + AES-256-GCM) is the default for `keygen --out`; `--insecure-plaintext` to opt out.
- Signed profile registry: `--registry`, `NEWL1_REGISTRY`, `NEWL1_TRUSTED_SIGNERS`.
- Scanner: `--ignore <glob>`, `atomickit-scan-ignore` inline and file suppressions, PQ010 classical access keys via `newl1_getKey` (`--key-id`).
- BSC ERC-4337 PQ accounts: `bscPqOwner`, `signUserOperationPq`, `verifyPqUserOpSignature`, `verifyViaPrecompile` (compatible with bnb-chain/erc4337-pqc-wallet-demo).
- ML-DSA-44 known-answer check against dilithium-py (`pnpm kat`, CI job `kat`); compatibility suite (`pnpm compat`); demo recording (`pnpm record-demo`).
- Web scanner (`apps/web`, at `/scan/`): address or Solidity source → findings in the browser, JSON/SARIF download, share links; GitHub Pages workflow.
- Landing page (`apps/web`): what is confirmed vs unknown about New L1, the three kinds of bundle, PQ readiness, install commands.
- Scanner: detects selectors stored as left-aligned `PUSH32` constants (fixes a false PQ005 on Permit2); bytecode scanning no longer needs Node's `Buffer`.
- `codec-probe`: `inline-key-grant` variant and `not-supported` verdict.
- Release workflow (tag `v*` → build, test, smoke, publish with provenance); pack test (`pnpm pack-test`).
