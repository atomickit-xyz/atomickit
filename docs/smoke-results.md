# Smoke results

One entry per run of [smoke-checklist.md](smoke-checklist.md), newest first.
✅ passed · ⏸ cannot run yet (reason given) · 👤 needs the maintainer

## Dec 11, 2026 (evening): web scanner and key-authorization probe

**Result: 38 of 38 automated checks passed** (one more than the morning run: the web scanner build). 74 unit tests.
Same commands as below, on the commit that adds this entry.

Changes since `ca98e1a`, and their checks:

| Check | Result |
| --- | --- |
| `pnpm web:build` (type-check and build) | ✅ |
| Web scanner in headless Chromium: invalid address message, BSC mainnet scan, share link, wallet address, Devnet-2 CORS message, custom RPC, keyboard tabs, example source findings, SARIF download, no horizontal scroll at 375 px | ✅ 12 of 12 (console shows only Chrome's own logs of the expected Devnet-2 CORS block) |
| Permit2 on BSC mainnet | ✅ 3 findings; the false PQ005 (missed padded EIP-1271 selector) is fixed and covered by tests |
| `codec-probe` on Devnet-2 | ✅ root and access-key: decoded; self-sponsored: hash-confirmed; inline-key-grant: not-supported; PQ: signature-rejected |

Everything ⏸ or 👤 in the morning entry is unchanged, except that funded checks are now dropped by decision (see the implementation plan).

## Dec 11, 2026, commit `ca98e1a` (pre-Devnet-3, v0.0.1 candidate)

**Result: 37 of 37 automated checks passed; packaging also passed on Node 20.19.0. Not released.**

Commands:

```bash
NEWL1_RPC=https://newl1-devnet-rpc.bnbchain.org/ NEWL1_PROFILE=newl1-devnet-2 pnpm smoke --network --full  # Node 22.24.0
node scripts/pack-test.mjs                                                                               # again on Node 20.19.0
pnpm -r publish --dry-run --no-git-checks
```

CI on GitHub for `ca98e1a`: jobs `test` and `kat` both passed (run 48841057915).

### A. Build and unit tests

| Check | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` on Node 22 | ✅ |
| `pnpm build` (clean, `dist/` and build info deleted first) | ✅ |
| `pnpm test` | ✅ 70 tests in 10 files |
| CI green on `main` | ✅ `test` and `kat` |

### B. CLI

| Check | Result |
| --- | --- |
| 21 offline checks (version, help, profiles, limits, keygen sizes, encrypted keystore, no-password refusal, plaintext opt-in, registry sign/verify and untrusted signer, scan rules / fail-on / SARIF / JSON / ignore, bundle-check, argument validation, doctor without RPC, codec-probe without RPC, unknown command) | ✅ all 21 |
| `doctor --profile bsc-testnet`: chain 97, pinned genesis | ✅ |
| `scan --address` on BSC Testnet (WBNB) | ✅ |

### C. Packaging

| Check | Result |
| --- | --- |
| `pnpm -r publish --dry-run` lists exactly 4 packages | ✅ profiles, sdk, scanner, cli at 0.0.1 |
| Tarballs contain only `dist/`, README, LICENSE, package.json; no key or env files | ✅ |
| No `workspace:` dependencies in packed package.json | ✅ |
| `npm install` of the tarballs into an empty project, `npx newl1 --version` | ✅ Node 22.24.0 and Node 20.19.0 |
| ESM import of sdk, scanner, profiles | ✅ Node 22.24.0 and Node 20.19.0 |
| `pnpm kat`: ML-DSA-44 vs dilithium-py 1.5.1 | ✅ 4 vectors: identical keys and deterministic signatures, cross-verification both ways |
| README warning visible on the npm page | ⏸ not published (needs 1.1, 1.2, 1.9) |

### D. Live New L1

Run against **Devnet-2** (chain 1105, `newl1/v0.1.2`) because Devnet-3 starts Dec 14 02:00 UTC. Repeat against Devnet-3 on day one.

| Check | Result |
| --- | --- |
| `doctor` reaches the node; chain ID recorded | ✅ 1105 |
| Genesis recorded and pinned | ✅ `0x0f4f5040…c68a13` pinned in `newl1Devnet2` |
| `newl1_*` methods | ✅ reported: `newl1_getKey` yes; `newl1_sendBundle`, `newl1_subscribe` no |
| Gateway reachable | ⏸ no Gateway URL published |
| `codec-probe` | ✅ root and access-key: decoded; self-sponsored: **hash-confirmed**; PQ access key: signature-rejected (expected on Devnet-2) |
| `keys`, `sim`, `send --dry-run`; unfunded `send` refused only for funds | ✅ |
| `pnpm compat` | ✅ COMPATIBLE ([report](compat/newl1-devnet-2-2026-12-11.json)) |
| Devnet-3 profile filled, `doctor` with no flags passes | ⏸ Devnet-3 values not published |
| tBNB bridged | 👤 |
| 1559 tx, Gateway bundle, reverting-bundle test, wrong-chain bundle refusal on a live node | ⏸ needs Devnet-3 and tBNB (wrong-chain refusal is unit-tested) |
| Funded 0x76 batch, sponsored batch, atomic revert | ⏸ needs tBNB (signing hashes already confirmed without funds) |
| Official 0x76 codec or test vectors | Not found as of Dec 11 |
| PQ signing spec | Not found as of Dec 11 |

### E. Security

| Check | Result |
| --- | --- |
| No env, keystore or seed files tracked by git | ✅ |
| No private keys or tokens in tracked files | ✅ |
| `@noble/post-quantum`, `@noble/hashes`, `ox` pinned to exact versions | ✅ |
| `pnpm audit --prod`: no high or critical | ✅ |
