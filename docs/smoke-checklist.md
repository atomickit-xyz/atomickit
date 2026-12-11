# Smoke checklist

Run before every release and after every devnet reset. Sections A, B and the offline part of C are automated:

```bash
pnpm smoke             # A + B (offline)
pnpm smoke --network   # also live BSC Testnet checks in B and the dependency audit in E
pnpm smoke --full      # also C (pack test) and the ML-DSA known-answer check
NEWL1_RPC=<url> NEWL1_GATEWAY=<url> pnpm smoke --network   # also runs D against Devnet-3
```

Tick the manual items by hand. Untick everything when starting a new release or after a devnet reset.

Ticks below show the latest run: **Dec 11, 2026 (evening): 38/38 automated checks passed.** Section D ran against **Devnet-2** (Devnet-3 starts Dec 14): rerun it on Devnet-3. ⏸ = cannot run yet, 👤 = needs you. Details per run: [smoke-results.md](smoke-results.md).

## A. Build and unit tests (automated)

- [x] `pnpm install --frozen-lockfile` succeeds on Node 22 (pnpm downloads it)
- [x] `pnpm build` has no TypeScript errors
- [x] `pnpm test`: all tests pass (70 tests)
- [x] CI is green on `main` on GitHub (run 48841057915: `test`, `kat`)

## B. CLI behavior (automated)

Offline:
- [x] `newl1 --version` prints the package version
- [x] `newl1 --help` lists every command
- [x] `newl1 profiles` lists `newl1-devnet-3`, `newl1-devnet-2` (deprecated), `bsc-testnet`
- [x] `newl1 limits` shows 64 calls / 131072 B / 16777216 gas for 0x76 and 32 txs / 5000000 gas / 260096 B for bundles
- [x] `newl1 keygen --scheme ml-dsa-44` reports a 1312 B public key and 2420 B signatures
- [x] `newl1 keygen --scheme slh-dsa-sha2-128s` reports a 32 B public key and 7856 B signatures
- [x] `newl1 keygen --out <file>` writes an encrypted keystore (scrypt + AES-GCM) with mode 600; no password and no TTY → refuses
- [x] `--insecure-plaintext` is opt-in and warns
- [x] `registry sign` / `verify`; a registry from an untrusted signer is refused
- [x] `scan --ignore` and inline suppression remove findings
- [x] `send`, `sim`, `keys`, `bundle` reject bad arguments
- [x] Web scanner type-checks and builds (`pnpm web:build`); in a browser, an address and the example source both give findings
- [x] `newl1 scan examples` reports at least PQ001, PQ002, PQ005, PQ006
- [x] `newl1 scan examples --fail-on high` exits 1
- [x] `newl1 scan examples --format sarif` is valid JSON with `version: "2.1.0"`
- [x] `newl1 scan examples --format json` summary matches the text output
- [x] `newl1 bundle-check` passes a 2-tx file and fails a 33-tx file
- [x] `newl1 doctor` (Devnet-3, no RPC) exits 1 with "No RPC URL"
- [x] `newl1 codec-probe` without `--rpc` exits 1
- [x] Unknown command exits 2

Live (`--network`):
- [x] `newl1 doctor --profile bsc-testnet` exits 0, chain ID 97, genesis matches the pinned hash
- [x] `newl1 scan --address <known contract> --rpc <bsc testnet>` returns findings without error

## C. Packaging (before publishing)

- [x] `pnpm -r publish --dry-run` lists exactly 4 packages
- [x] Each tarball contains `dist/`, `README.md`, `package.json` only (no `src/`, tests, `.env`)
- [x] No `workspace:*` left in packed `package.json` files (pnpm rewrites them)
- [x] In an empty folder: `npm i <packed cli tarball + deps>` then `npx newl1 --version` works on Node 20.19 and 22 (both checked)
- [x] `import { createNewL1Client } from "@onchain-nomad/newl1-sdk"` works from a plain ESM project
- [x] `pnpm kat`: ML-DSA-44 byte-identical to dilithium-py
(Automated: `pnpm pack-test` and `pnpm smoke --full`.)
- [ ] README warning "devnet only, pre-1.0" is visible on the npm page  ⏸ not published yet

## D. Devnet-3 live (day one and after each reset)

Automated with `NEWL1_RPC` (and optionally `NEWL1_GATEWAY`):
- [x] `doctor` passes `chainId`; record the chain ID (Devnet-2: 1105)
- [x] `genesis` hash recorded and pinned in the profile (Devnet-2: `0x0f4f5040…c68a13`)
- [x] `newl1_*` methods reported; note which exist (Devnet-2: `newl1_getKey` only)
- [ ] Gateway reachable (if URL known)  ⏸ no Gateway URL published
- [x] `codec-probe`: `root-secp256k1` and `access-key-secp256k1` say "decoded", `self-sponsored` says "hash-confirmed"; PQ and `inline-key-grant` results recorded (Devnet-2: PQ = signature-rejected, inline grant = not-supported)
- [x] `keys` (newl1_getKey), `sim`, `send --dry-run` work; unfunded `send` is refused only for funds
- [x] `pnpm compat --rpc <url>` says COMPATIBLE; report committed under `docs/compat/`

Manual:
- [ ] Profile updated in `packages/profiles/src/index.ts`; `doctor` with no flags passes  ⏸ Devnet-3 values not published
- ~~tBNB bridged; balance > 0~~  dropped: no funded tests (decision Dec 11)
- ~~One 1559 transaction sent and mined (receipt status 1)~~  dropped: no funded tests (decision Dec 11)
- [ ] 2-tx Gateway bundle submitted; response saved as a test fixture  ⏸ needs Devnet-3 Gateway + tBNB
- [ ] Bundle with one reverting tx: confirm and record whether the other tx still lands  ⏸ needs Devnet-3 Gateway + tBNB
- [ ] Wrong chain ID in the profile → `sendBundle` refuses to submit  ⏸ live check needs Devnet-3 (unit-tested)
- ~~Funded 2-call 0x76 batch via `client.sendBatch` lands~~  dropped: no funded tests (decision Dec 11)
- ~~Sponsored batch (`signFeePayer`) lands with the sponsor paying~~  dropped: no funded tests (decision Dec 11)
- ~~Same batch with call 2 reverting: whole batch reverts~~  dropped: no funded tests (decision Dec 11)
- [ ] Official 0x76 codec / test vectors: found or not found; if found, compare byte-for-byte with ours  ⏸ not found as of Dec 11; recheck on Devnet-3
- [ ] PQ signing spec: found or not found (write it in `docs/status.md` and `docs/0x76-format.md`)  ⏸ not found as of Dec 11; recheck on Devnet-3

## E. Security spot-check (every release)

- [x] `git ls-files | grep -E '\.env|keystore|seed'` returns nothing
- [x] No private keys, seeds or tokens in test fixtures or docs
- [x] `@noble/post-quantum` still pinned to an exact version
- [x] `pnpm audit --prod` has no high or critical findings
