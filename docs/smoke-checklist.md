# Smoke checklist

Run before every release and after every devnet reset; untick everything first.

```bash
pnpm smoke                                    # A, B (offline), F, E (F needs cargo; --skip-rust to skip)
pnpm smoke --network --full                   # also live B, C, dependency audit
NEWL1_RPC=<url> pnpm smoke --network --full   # also D against that node
```

Last run: **Dec 11, 2026 (evening), 42 of 43 automated checks passed**, with `--network --full` and D against Devnet-2
(Devnet-3 starts Dec 14), so redo D on Devnet-3. The one failure: `pnpm kat` could not run on the dev machine because
dilithium-py is not installed there; CI's `kat` job runs the same check and passed on every commit that day.
Open items say why. 👤 = needs you.

## A. Build and unit tests

- [x] `pnpm install --frozen-lockfile` on Node 22
- [x] `pnpm build` has no TypeScript errors
- [x] `pnpm test`: all 76 tests pass
- [x] CI green on `main` (`test`, `rust` and `kat` jobs)

## B. CLI

- [x] `atomickit --version` prints the package version
- [x] `atomickit --help` lists every command
- [x] `atomickit profiles` lists `newl1-devnet-3`, `newl1-devnet-2` (deprecated), `bsc-testnet`
- [x] `atomickit limits` shows 64 calls / 131072 B / 16777216 gas (0x76) and 32 txs / 5000000 gas / 260096 B (bundles)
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
- [x] `doctor` on a profile with no RPC exits 1; `codec-probe` without `--rpc` exits 1; an unknown command exits 2
- [x] `pnpm day-one`: usage errors exit 2 (including `--write` with plain http); an unreachable RPC exits 1 and still writes `rpc.json`
- [x] Website builds (`pnpm web:build`): landing page and scanner (`/scan/`), demo recording bundled; the landing page
  keeps "Independent" and "Devnet only, pre-1.0" and never calls a Gateway bundle atomic
- [x] In a browser, the scanner gives findings for an address and for the example source (Dec 11, before the move to
  `/scan/`), and the landing page loads from the built files (Dec 11, over a temporary public preview)
- [x] Live: `doctor --profile bsc-testnet` passes with chain 97 and the pinned genesis
- [x] Live: `scan --address` on a BSC Testnet contract runs without error

## C. Packaging

- [x] `pnpm -r publish --dry-run` lists exactly 4 packages
- [x] Tarballs hold only `dist/`, README, LICENSE, `package.json`; no `workspace:` dependencies
- [x] Tarballs install into an empty project; `npx atomickit --version` and ESM imports work on Node 20.19 and 22
- [x] `pnpm kat`: ML-DSA-44 byte-identical to dilithium-py (CI `kat` job; needs `pip install dilithium-py==1.5.1` to run locally)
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

## F. Rust port

- [x] `cargo fmt --check` and `cargo clippy -D warnings`, with and without the `pq` feature
- [x] `cargo test`, with and without `pq` (TypeScript vectors, mock-node network tests, CLI tests)
- [x] `pnpm rust:vectors` regenerates the vectors and `profiles.json` unchanged
- [x] The Rust `atomickit` gives the same output and exit code as the TypeScript CLI for `--version`, `limits`, `profiles`,
  `bundle-check`, `doctor` (text and JSON) and errors; only `scan` is left out of its help, on purpose
- [x] Keystores work both ways: each CLI signs a registry with the other's keystore, and the other verifies it

## E. Security

- [x] No env, keystore, seed or key files tracked by git
- [x] No private keys or tokens in tracked files
- [x] `@noble/post-quantum`, `@noble/hashes`, `ox` pinned to exact versions
- [x] `pnpm audit --prod`: no high or critical findings

Funded checks (bridged tBNB, a mined tx, funded and sponsored 0x76 batches, revert tests) are dropped by decision, Dec 11.
