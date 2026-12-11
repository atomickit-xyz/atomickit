# Implementation plan

Source: the design doc (Dec 11, 2026). Dates assume Devnet-3 starts **Dec 14, 2026 02:00 UTC**.
Each phase ends with a release and a pass of the [smoke checklist](smoke-checklist.md). Launch and outreach work is in the [launch plan](launch-plan.md).

Status as of Dec 11, 2026 (after the build round). Legend: ✅ done · 🔲 to do · ⛔ blocked on information BNB hasn't published · 👤 needs you (accounts, funds, decisions)

## Decisions (Dec 11, 2026)

| Item | Decision |
| --- | --- |
| 1.1 npm scope | Keep `@onchain-nomad`; you create the free npm org |
| 1.2 Publishing | Granular npm token (org write only, 30-day expiry) as `NPM_TOKEN` for v0.0.1, then switch the release workflow to npm trusted publishing (OIDC) and delete the token |
| 1.9 Go public | Dec 13, before Devnet-3, after a final review |
| 1.8 / 2.4 Test funds | **No funded tests.** Items that need tBNB (1.8, 2.4, 2.5, 2.8b, 3.1 atomic revert and `token_fee`, smoke D funded items) are dropped; 2.6 stays with unfunded transactions; we rely on unfunded node checks |
| 2.9 Launch posts | You write and post; I supply the facts |
| 3.10 Grant | Not applying; dropped |
| 4.6 Web scanner | Built Dec 11 |
| 3.1 Key-authorization hash | Probed again (time-boxed): Devnet-2 rejects inline grants before signature checks, so stop until Devnet-3 |
| 4.7 Port | Rust port planned, starting after v0.1 |

## Phase 0: Scaffold (Dec 11) ✅

| Item | Status | Where |
| --- | --- | --- |
| Monorepo, TypeScript project references, Node 22 via pnpm | ✅ | root `package.json`, `tsconfig.base.json` |
| Network profiles with per-field provenance | ✅ | `packages/profiles` |
| `probeNetwork` / `doctor`: chain ID pin, client, genesis, `newl1_*`, Gateway, BEP-736 known-answer probe | ✅ | `packages/sdk/src/probe.ts` |
| ML-DSA-44 / SLH-DSA keygen, sign, verify, BEP-736 input encoding | ✅ | `packages/sdk/src/pq.ts` |
| 0x76 and Gateway limit validators, declared-gas check | ✅ | `packages/sdk/src/limits.ts` |
| Gateway `newl1_sendBundle` client (experimental) | ✅ | `packages/sdk/src/bundle.ts` |
| Readiness scanner: source, bytecode, address; text/JSON/SARIF | ✅ | `packages/scanner` |
| CLI: `profiles`, `doctor`, `scan`, `keygen`, `limits`, `bundle-check` | ✅ | `packages/cli` |
| CI (build, test, scan dogfood) | ✅ | `.github/workflows/ci.yml` |

## Phase 0.5: Our own 0x76 codec and PQ candidate (Dec 11) ✅

Built instead of waiting for BNB. Evidence and open items: [0x76-format.md](0x76-format.md).

| Item | Status | Where |
| --- | --- | --- |
| 0x76 layout found from Devnet-2 decoder errors | ✅ confirmed (decodes) | `packages/sdk/src/tx0x76.ts` |
| Root secp256k1 and keychain V2 access-key signing | ✅ decodes on Devnet-2 | `signBatchSecp256k1`, `signBatchWithAccessKey` |
| Inline key authorization | 🟡 shape confirmed, signing hash unknown | `signKeyAuthorization` |
| `client.sendBatch` builds, signs, sends | ✅ | `packages/sdk/src/client.ts` |
| PQ access key (SLH-DSA-SHAKE-128s, Tempo-style) | 🟡 candidate; Devnet-2 has no PQ | `packages/sdk/src/pqAccount.ts` |
| `newl1 codec-probe` (no funds needed) | ✅ | CLI |

## Phase 1: First release, before the chain is live (Dec 12 to 13): build done, release needs you

Goal: `npm i -g @onchain-nomad/newl1-cli` works and `newl1 scan` is useful on day zero.

| # | Task | Owner | Done when |
| --- | --- | --- | --- |
| 1.1 | Claim npm org `onchain-nomad` (or rename scope) | 👤 | `npm org ls onchain-nomad` shows you |
| 1.2 | Add an `NPM_TOKEN` secret to the GitHub repo | 👤 | Secret listed in repo settings |
| 1.3 | Per-package README (install, 10-line example, status table) | ✅ | Each `packages/*/README.md` exists and is in `files` |
| 1.4 | Release workflow: on tag `v*`, build, test, `pnpm -r publish --provenance` | ✅ | Dry run (`pnpm -r publish --dry-run`) lists 4 packages with `dist/` only |
| 1.5 | Pack test: install the packed tarballs in an empty folder, run `newl1 --version` | ✅ | Smoke section C passes |
| 1.6 | `scan`: add `--ignore <glob>` and a `// newl1-scan-ignore PQ00x` inline suppression | ✅ | Unit tests for both |
| 1.7 | Encrypted keystore for `keygen --out` (scrypt + AES-GCM, seed only) | ✅ | Round-trip test; plain-seed output needs `--insecure-plaintext` |
| 1.8 | ~~Bridge Devnet-2 tBNB back to BSC Testnet; keep tBNB ready to bridge~~ dropped (no funded tests) | — | Balance visible on testnet.bscscan.com |
| 1.9 | Make repo public, tag `v0.0.1`, publish | 👤 + 🔲 | Smoke sections A to C pass on the published packages |
| 1.10 | Terminal demo (asciinema or GIF) of `doctor` + `scan` | ✅ | Linked from README |

**Exit criteria:** smoke A, B and C pass (✅ Dec 11, see [smoke-results.md](smoke-results.md)); published packages install cleanly on Node 20.19+ and 22.

## Phase 2: Devnet-3 day one (Dec 14 to 15): tools ready, waiting for Devnet-3

Goal: the SDK talks to Devnet-3 within hours of launch. Follow [day-one.md](day-one.md).

| # | Task | Owner | Done when |
| --- | --- | --- | --- |
| 2.1 | Collect chain ID, RPC, WS, explorer, Gateway URL from BNB docs | 🔲 | Values with source links in `docs/status.md` |
| 2.2 | `newl1 doctor --profile newl1-devnet-3 --rpc … --gateway …` | 🔲 | Output saved in `docs/devnet-3-doctor.txt` |
| 2.3 | Fill `newl1Devnet3` profile, pin `genesisHash`, statuses → `confirmed` | 🔲 | `doctor` with no flags passes `chainId` and `genesis` |
| 2.4 | ~~Bridge tBNB to Devnet-3~~ dropped (no funded tests) | — | Balance > 0 via `eth_getBalance` |
| 2.5 | ~~Send one legacy/1559 tx with viem using the profile~~ dropped; `send --dry-run` + unfunded `send` instead | — | Receipt status 1 |
| 2.6 | Gateway bundle: submit 2 unfunded signed txs and record the request/response or error shapes (funded landing dropped) | 🔲 | Response fixture saved in `packages/sdk/test/fixtures/` and `BundleResult` parses it |
| 2.7 | Answer open questions 1, 3, 4, 5, 8 from `day-one.md` where possible | 🔲 | `docs/status.md` updated |
| 2.8 | `newl1 codec-probe --rpc <devnet-3>`: root and access-key variants must say "decoded"; record the PQ result | 🔲 | Output saved in `docs/0x76-format.md` |
| 2.8b | ~~Send one funded 2-call 0x76 batch~~ dropped; signing hashes already confirmed without funds | — | Receipt status 1: confirms the signing hash |
| 2.9 | Release `v0.0.2` (me); launch thread and forum post (you write and post) | 👤 + 🔲 | Smoke D passes |

**Exit criteria:** smoke D passes against Devnet-3.

## Phase 3: Weeks 1 to 2 (to about Dec 28): 6 of 10 done

| # | Task | Gate | Done when |
| --- | --- | --- | --- |
| 3.1 | 0x76 codec hardening: ✅ fee-payer signing hash (confirmed Dec 11 via the node's self-sponsorship check); ~~atomic-revert test, `token_fee`~~ dropped (need funds); ⛔ key-authorization signing hash: not testable on Devnet-2 (inline grants rejected before signature checks; see 0x76-format.md) | Our layout (Phase 0.5); a network that accepts inline grants | `codec-probe` `inline-key-grant` no longer says `not-supported`, and an unfunded grant reaches the funds check (meaning the signature was accepted) |
| 3.2 | Switch to the official codec/vectors if BNB publishes them; keep ours as a cross-check | BNB release | Byte-exact agreement |
| 3.3 | ✅ `newl1Chain`, `signBatchWithAccount`, `newl1Actions` (`packages/sdk/src/viem.ts`). viem extension: chain factory + serializer + `walletClient.extend(newl1Actions)` | 3.1 | `viem` users can call `sendBatch` from a wallet client |
| 3.4 | ✅ `NonceManager`, `sendRawWithRetry` (`txflow.ts`). Nonce handling: serialize per account, wait for ordering, retry -38004, stop on -38001 | — | Unit tests with a mock RPC |
| 3.5 | Bundle tracking: `newl1_subscribe` to SubBlocks, reconcile with receipts, report per-tx outcomes | 2.6 | Test shows mixed success/revert inside one bundle reported correctly |
| 3.6 | ✅ PQ010 via `scan --address … --key-id …`; live on Devnet-2. Onchain scanner checks: `newl1_getKey(account, keyId)` | method exists on Devnet-3 | `scan --address` reports key type |
| 3.7 | ✅ offline (`bscPq.ts`, demo-compatible); live precompile test waits for BEP-736 activation. BSC ERC-4337 PQ account helper, ported from `bnb-chain/erc4337-pqc-wallet-demo`, config-driven precompile addresses | precompiles active on BSC Testnet for live test; unit tests can start now | UserOp signed with ML-DSA-44 verifies via the precompile (or the ZKNox verifier as fallback) |
| 3.8 | ✅ ML-DSA-44 vs dilithium-py (Python; Go not available), byte-identical; CI job `kat`. SLH-DSA: noble 0.6.1 only. Known-answer cross-check: noble vs `circl` (Go) in CI for ML-DSA-44 and SLH-DSA | — | CI job compares signatures/verification on fixed vectors |
| 3.9 | ✅ pure, empty context, over the 32-byte userOpHash; cross-verified with noble 0.6.1. Confirm pure vs pre-hash ML-DSA and context string against BNB demo (noble 0.6.1) | — | Test vector from the demo verifies with `pqVerify` |
| 3.10 | ~~Grant application~~ dropped (decision Dec 11) | — | — |

## Phase 4: Weeks 3 to 8 (to BSC PQ testnet, about January 2027): 4 of 7 done

| # | Task | Gate |
| --- | --- | --- |
| 4.1 | New L1 native PQ signing: confirm or fix our SLH-DSA access-key candidate with `codec-probe` on Devnet-3 (unfunded: done when the PQ variant reaches the funds or key-lookup check instead of `signature-rejected`) | Devnet-3 PQ support (no longer waiting on a spec) |
| 4.2 | BSC PQ testnet profile; `PQ_TIMESTAMP`; resolve 0x71/0x72 vs 0x101/0x102 | BEP-736 activation |
| 4.3 | ✅ [bsc-pq-accounts.md](bsc-pq-accounts.md). Bundler compatibility notes (SLH-DSA needs larger UserOp limits) | 3.7 |
| 4.4 | ✅ `pnpm compat --rpc …` → `docs/compat/`. Compatibility suite that runs against each devnet reset | — |
| 4.5 | ✅ `newl1 registry sign/verify`; `NEWL1_TRUSTED_SIGNERS`. Signed remote profile registry (verify signature in `mergeRegistry`) | — |
| 4.6 | ✅ Web version of the scanner: `apps/web-scanner` (address or source → report, JSON/SARIF, share links); deploy with the `web-scanner` workflow once public | — |
| 4.7 | Rust port (decided Dec 11) | after v0.1 |

## Risks to watch

| Risk | Signal | Response |
| --- | --- | --- |
| Devnet-3 changes the 0x76 layout | `codec-probe` says format-rejected | Re-run `packages/sdk/scripts/discover-0x76.mjs` against Devnet-3 (same method as Dec 11) |
| Gateway semantics differ from PR #983 | Fixture from 2.6 disagrees | Update `GATEWAY_BUNDLE`, `BundleResult`, README table |
| Devnet reset mid-phase | `doctor` reports genesis change | Re-run Phase 2.1 to 2.3, patch release |
| noble API or behavior change | CI cross-check fails | Pin stays exact; upgrade only with vectors green |
