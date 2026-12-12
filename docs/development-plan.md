# Development plan

Devnet-3 starts **Dec 14, 2026 02:00 UTC**. Updated Dec 12, 2026.
👤 = needs you. Everything else is mine. Release checks: [smoke-checklist.md](smoke-checklist.md).

## Phase 0: Scaffold (Dec 11)

- [x] Monorepo, TypeScript project references, Node 22 via pnpm
- [x] Network profiles with per-field provenance
- [x] `doctor`: chain ID pin, client, genesis, `newl1_*` methods, Gateway, BEP-736 known-answer probe
- [x] ML-DSA-44 / SLH-DSA keygen, sign, verify, BEP-736 input encoding
- [x] 0x76 and Gateway limit validators, declared-gas check
- [x] Gateway `newl1_sendBundle` client (experimental)
- [x] Readiness scanner for source, bytecode and addresses; text, JSON and SARIF output
- [x] CLI: `profiles`, `doctor`, `scan`, `keygen`, `limits`, `bundle-check`
- [x] CI: build, test, scan dogfood

## Phase 0.5: Our own 0x76 codec (Dec 11)

- [x] 0x76 layout found from Devnet-2 decoder errors ([evidence](reference/0x76-format.md))
- [x] Root secp256k1 and keychain V2 access-key signing (decode on Devnet-2)
- [x] `client.sendBatch` builds, signs and sends
- [x] `atomickit codec-probe` (no funds needed)
- [x] PQ access-key candidate (SLH-DSA-SHAKE-128s); confirmation is item 4.1

## Phase 1: First release (by Dec 13)

- [x] 1.1 npm account (Dec 11): user `atomickit` owns the `@atomickit` scope, so no separate org is needed (users and orgs share names); email verified. Two-factor skipped for now: security-key registration failed in Chrome on Windows 10, though npm still reports two-factor mode `auth-and-writes` (see 1.2). The website sign-in once failed with "invalid OTP"; `npm login --auth-type=legacy` in a terminal worked
- [x] 1.2 First npm release (Dec 12): `v0.0.1` tagged; the release workflow built, tested and published `@atomickit/newl1-profiles`, `-sdk`, `-scanner` and `-cli` 0.0.1 with provenance, using a granular token kept as the org secret `NPM_TOKEN`. npm held the four as staged publishes until 👤 approved them on npmjs.com (the token cannot skip two-factor confirmation); each package also lists a `0.0.0-stage` placeholder, but `latest` is 0.0.1. Checked from a clean folder: `npx @atomickit/newl1-cli doctor --profile bsc-testnet` and `npm i @atomickit/newl1-sdk` work
- [ ] 1.2b Trusted publishing (skipped for now, Dec 12: editing package settings on npmjs.com needs two-factor, and security-key registration fails on the Windows 10 PC; retry from a phone browser, whose built-in passkey should work). Until then releases use the token and 👤 approve the staged packages on npmjs.com. When resumed, so releases need no token and no approval step: 👤 on each package's settings page on npmjs.com, add GitHub Actions as trusted publisher (repo `atomickit-xyz/atomickit`, workflow `release.yml`, environment `npm`); then I drop `NODE_AUTH_TOKEN` from the workflow and 👤 delete the token and the org secret. Optional: 👤 `npm deprecate` the `0.0.0-stage` placeholders
- [x] 1.3 Per-package READMEs
- [x] 1.4 Release workflow: tag `v*` → build, test, smoke, publish with provenance
- [x] 1.5 Pack test: install the tarballs in an empty project (Node 20.19 and 22)
- [x] 1.6 `scan --ignore` and inline suppressions
- [x] 1.7 Encrypted keystore by default for `keygen --out`
- [x] 1.8b GitHub org (Dec 12): the org is `atomickit-xyz` (`atomickit` was not used); the repo moved from `knoxpqc/newl1-sdk` to `atomickit-xyz/atomickit` (old URLs redirect), the git remote points there and the push token has admin access. All commits are authored by knoxpqc
- [ ] 1.8c 👤 Point `atomickit.xyz` at GitHub Pages: at your DNS host add A records for `@` to 185.199.108.153, 185.199.109.153, 185.199.110.153 and 185.199.111.153 (optionally AAAA 2606:50c0:8000::153, 8001::153, 8002::153, 8003::153) and a CNAME for `www` to `atomickit-xyz.github.io`; after the first deploy, set the custom domain in Settings > Pages and tick "Enforce HTTPS". The site ships a `CNAME` file
- [x] 1.9 Repo public and GitHub Pages on (Dec 12, after a history scan for secrets: none). The site deploys from GitHub Actions on every push to main that touches it, and is at https://atomickit-xyz.github.io/atomickit/ until 1.8c is done and atomickit.xyz is set as the custom domain. v0.0.1 is on npm (1.2)
- [x] 1.10 Terminal demo (`docs/media/demo.svg`, `demo.cast`)
- [x] 1.11 Pre-public review (Dec 12): no tokens, keys, `.env` or personal data in any commit; the only committed secrets are test fixtures; publish dry run and pack test pass. Commits are authored by knoxpqc with its GitHub noreply address (history rewritten Dec 12), so no personal email is public
- [x] 1.12 Site restyle (Dec 12): ledger look for the landing page and scanner (Newsreader, IBM Plex, self-hosted fonts, light and dark), logo, social preview image; launch drafts in [launch-posts.md](launch-posts.md)
- [x] Exit check: smoke A, B and C pass

## Phase 2: Devnet-3 day one (Dec 14 to 15)

Runbook: [day-one.md](day-one.md).

- [x] 2.0 Day-one runner (Dec 12): `pnpm day-one --rpc … [--gateway --ws --explorer --source] --write` does 2.1 to 2.3, 2.6 and 2.8 in one run and drafts 2.7; rehearsed against Devnet-2 and a mock Devnet-3, including a full test run with the profile filled. See [day-one.md](day-one.md)
- [x] 2.0b Live demo (Dec 12): `pnpm live-demo` sends a funded 0x76 batch, a sponsored transaction and a Gateway bundle, tracks receipts and publishes the record to the site; rehearsed on a mock node and in smoke. Schedule and go/no-go: [launch-runbook.md](launch-runbook.md)
- [ ] 2.0c 👤 Fund the demo key on Devnet-3 (address printed by the first `pnpm live-demo` run), then I run it with `--publish`
- [ ] 2.1 Collect chain ID, RPC, WS, explorer and Gateway URL, with sources, into [status](reference/status.md)
- [ ] 2.2 Run `doctor` against Devnet-3 and save the output
- [ ] 2.3 Fill the `newl1Devnet3` profile and pin its genesis hash
- [ ] 2.6 Submit 2 unfunded signed txs to the Gateway; save the response shape as a test fixture
- [ ] 2.7 Answer the open questions in `day-one.md`
- [ ] 2.8 Run `codec-probe` and `pnpm compat` against Devnet-3; record every variant, including `inline-key-grant` and PQ
- [ ] 2.9 Release `v0.0.2` (me); 👤 post the demo Monday Dec 14 morning PT, then the launch thread and forum post at 6:00 PM PT if the go/no-go passes ([launch-runbook.md](launch-runbook.md)); otherwise Wednesday Dec 16
- [ ] Exit check: smoke D passes against Devnet-3

## Phase 3: Weeks 1 to 2 (to about Dec 28)

- [x] 3.1a Sponsored (fee-payer) signing hash confirmed on Devnet-2
- [ ] 3.1b Key-authorization signing hash: Devnet-2 rejects inline grants before checking signatures, so this waits for a network that accepts them (`codec-probe` `inline-key-grant` stops saying `not-supported`)
- [ ] 3.2 Switch to BNB's official codec and test vectors if published; keep ours as a cross-check (waits on BNB)
- [x] 3.3 viem extension: `newl1Chain`, `signBatchWithAccount`, `walletClient.extend(newl1Actions())`
- [x] 3.4 Nonce manager and retries (retry -38004, stop on -38001)
- [ ] 3.5 Live bundle tracking with `newl1_subscribe` (waits on Devnet-3 and 2.6; receipt-based tracking already works)
- [x] 3.6 Onchain key check PQ010 via `newl1_getKey`
- [x] 3.7 BSC ERC-4337 PQ account helper, compatible with BNB's demo (live test waits on 4.2)
- [x] 3.8 ML-DSA-44 known-answer check against dilithium-py (CI job `kat`)
- [x] 3.9 Confirmed signing mode against BNB's demo: pure, empty context, over the 32-byte userOpHash

## Phase 4: Weeks 3 to 8 (to about January 2027)

- [ ] 4.1 Confirm or fix the New L1 PQ access-key candidate with `codec-probe` (done when the PQ variant gets past `signature-rejected`; waits on Devnet-3 PQ support)
- [ ] 4.2 BSC PQ testnet profile, `PQ_TIMESTAMP`, settle precompile addresses 0x71/0x72 vs 0x101/0x102 (waits on BEP-736 activation)
- [x] 4.3 Bundler notes for PQ UserOperations ([bsc-pq-accounts.md](reference/bsc-pq-accounts.md))
- [x] 4.4 Compatibility suite: `pnpm compat --rpc …` → `docs/compat/`
- [x] 4.5 Signed profile registry: `atomickit registry sign/verify`
- [x] 4.6 Web scanner: `apps/web`, served at `/scan/` next to the landing page
- [x] 4.7 Rust port (Dec 11): `rust/newl1` (codec, secp256k1, PQ, PQ access keys, BSC 4337, RPC, profiles and registry, tx flow, bundles, doctor and client, codec probe, keystore, signers) and `rust/newl1-cli` (all CLI commands but `scan`), tested against TS vectors, a mock node and the TS CLI

## Not doing (decided Dec 11)

No funded tests: bridging tBNB (1.8, 2.4), a funded ordinary tx (2.5), a funded 0x76 batch (2.8b), the atomic-revert
and `token_fee` tests (3.1), and the funded smoke D items. No grant application (3.10).
