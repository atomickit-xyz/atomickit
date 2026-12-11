# Smoke checklist

Run before every release and after every devnet reset; untick everything first.

```bash
pnpm smoke                                    # A, B (offline), E
pnpm smoke --network --full                   # also live B, C, dependency audit
NEWL1_RPC=<url> pnpm smoke --network --full   # also D against that node
```

Last run: **Dec 11, 2026, 38/38 automated checks passed.** D ran against Devnet-2 (Devnet-3 starts Dec 14), so redo D on
Devnet-3. Open items say why. 👤 = needs you.

## A. Build and unit tests

- [x] `pnpm install --frozen-lockfile` on Node 22
- [x] `pnpm build` has no TypeScript errors
- [x] `pnpm test`: all 74 tests pass
- [x] CI green on `main` (`test` and `kat` jobs)

## B. CLI

- [x] `newl1 --version` prints the package version
- [x] `newl1 --help` lists every command
- [x] `newl1 profiles` lists `newl1-devnet-3`, `newl1-devnet-2` (deprecated), `bsc-testnet`
- [x] `newl1 limits` shows 64 calls / 131072 B / 16777216 gas (0x76) and 32 txs / 5000000 gas / 260096 B (bundles)
- [x] `keygen --scheme ml-dsa-44` reports 1312 B public key, 2420 B signature
- [x] `keygen --scheme slh-dsa-sha2-128s` reports 32 B public key, 7856 B signature
- [x] `keygen --out` writes an encrypted keystore with mode 600; with no password and no terminal it refuses
- [x] `--insecure-plaintext` is opt-in and warns
- [x] `registry sign` / `verify` work; a registry from an untrusted signer is refused
- [x] `scan examples` reports PQ001, PQ002, PQ005, PQ006
- [x] `scan --fail-on high` exits 1
- [x] `scan --format sarif` is SARIF 2.1.0; `--format json` matches the text summary
- [x] `scan --ignore` and inline suppressions remove findings
- [x] `bundle-check` passes 2 txs and fails 33
- [x] `send`, `sim`, `keys`, `bundle` reject bad arguments
- [x] `doctor` on Devnet-3 with no RPC exits 1; `codec-probe` without `--rpc` exits 1; an unknown command exits 2
- [x] Web scanner builds (`pnpm web:build`); in a browser, an address and the example source both give findings
- [x] Live: `doctor --profile bsc-testnet` passes with chain 97 and the pinned genesis
- [x] Live: `scan --address` on a BSC Testnet contract runs without error

## C. Packaging

- [x] `pnpm -r publish --dry-run` lists exactly 4 packages
- [x] Tarballs hold only `dist/`, README, LICENSE, `package.json`; no `workspace:` dependencies
- [x] Tarballs install into an empty project; `npx newl1 --version` and ESM imports work on Node 20.19 and 22
- [x] `pnpm kat`: ML-DSA-44 byte-identical to dilithium-py
- [ ] README warning shows on the npm page (not published yet; after 1.9)

## D. Live New L1 (redo on Devnet-3)

- [x] `doctor` reaches the node; chain ID recorded (Devnet-2: 1105)
- [x] Genesis hash recorded and pinned (Devnet-2: `0x0f4f5040…c68a13`)
- [x] `newl1_*` methods recorded (Devnet-2: `newl1_getKey` only)
- [x] `codec-probe`: root and access key "decoded", self-sponsored "hash-confirmed"; `inline-key-grant` and PQ results recorded (Devnet-2: not-supported, signature-rejected)
- [x] `keys`, `sim`, `send --dry-run` work; an unfunded `send` is refused only for funds
- [x] `pnpm compat` says COMPATIBLE; report saved in `docs/compat/`
- [ ] Gateway reachable (no Gateway URL published yet)
- [ ] Devnet-3 profile filled in; `doctor` with no flags passes (values not published yet)
- [ ] 2 unfunded signed txs sent to the Gateway; response shape saved as a test fixture (needs the Gateway)
- [ ] Wrong chain ID in the profile: `sendBundle` refuses to submit, live (unit-tested already)
- [ ] BNB's official 0x76 codec or test vectors: found or not (none as of Dec 11)
- [ ] BNB's PQ signing spec: found or not (none as of Dec 11)

## E. Security

- [x] No env, keystore, seed or key files tracked by git
- [x] No private keys or tokens in tracked files
- [x] `@noble/post-quantum`, `@noble/hashes`, `ox` pinned to exact versions
- [x] `pnpm audit --prod`: no high or critical findings

Funded checks (bridged tBNB, a mined tx, funded and sponsored 0x76 batches, revert tests) are dropped by decision, Dec 11.
