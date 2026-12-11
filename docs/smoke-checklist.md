# Smoke checklist

Run before every release and after every devnet reset. Sections A, B and the offline part of C are automated:

```bash
pnpm smoke             # A + B (offline)
pnpm smoke --network   # also live BSC Testnet checks in B and the dependency audit in E
pnpm smoke --full      # also C (pack test) and the ML-DSA known-answer check
NEWL1_RPC=<url> NEWL1_GATEWAY=<url> pnpm smoke --network   # also runs D against Devnet-3
```

Tick the manual items by hand. Record each run (date, commit, result per item) in [smoke-results.md](smoke-results.md).

Latest run: **Dec 11, 2026, `ca98e1a`: 37/37 automated checks passed**; Devnet-3, funded and publishing items pending.

## A. Build and unit tests (automated)

- [ ] `pnpm install --frozen-lockfile` succeeds on Node 22 (pnpm downloads it)
- [ ] `pnpm build` has no TypeScript errors
- [ ] `pnpm test`: all tests pass
- [ ] CI is green on `main` on GitHub

## B. CLI behavior (automated)

Offline:
- [ ] `newl1 --version` prints the package version
- [ ] `newl1 --help` lists every command
- [ ] `newl1 profiles` lists `newl1-devnet-3`, `newl1-devnet-2` (deprecated), `bsc-testnet`
- [ ] `newl1 limits` shows 64 calls / 131072 B / 16777216 gas for 0x76 and 32 txs / 5000000 gas / 260096 B for bundles
- [ ] `newl1 keygen --scheme ml-dsa-44` reports a 1312 B public key and 2420 B signatures
- [ ] `newl1 keygen --scheme slh-dsa-sha2-128s` reports a 32 B public key and 7856 B signatures
- [ ] `newl1 keygen --out <file>` writes an encrypted keystore (scrypt + AES-GCM) with mode 600; no password and no TTY → refuses
- [ ] `--insecure-plaintext` is opt-in and warns
- [ ] `registry sign` / `verify`; a registry from an untrusted signer is refused
- [ ] `scan --ignore` and inline suppression remove findings
- [ ] `send`, `sim`, `keys`, `bundle` reject bad arguments
- [ ] `newl1 scan examples` reports at least PQ001, PQ002, PQ005, PQ006
- [ ] `newl1 scan examples --fail-on high` exits 1
- [ ] `newl1 scan examples --format sarif` is valid JSON with `version: "2.1.0"`
- [ ] `newl1 scan examples --format json` summary matches the text output
- [ ] `newl1 bundle-check` passes a 2-tx file and fails a 33-tx file
- [ ] `newl1 doctor` (Devnet-3, no RPC) exits 1 with "No RPC URL"
- [ ] `newl1 codec-probe` without `--rpc` exits 1
- [ ] Unknown command exits 2

Live (`--network`):
- [ ] `newl1 doctor --profile bsc-testnet` exits 0, chain ID 97, genesis matches the pinned hash
- [ ] `newl1 scan --address <known contract> --rpc <bsc testnet>` returns findings without error

## C. Packaging (before publishing)

- [ ] `pnpm -r publish --dry-run` lists exactly 4 packages
- [ ] Each tarball contains `dist/`, `README.md`, `package.json` only (no `src/`, tests, `.env`)
- [ ] No `workspace:*` left in packed `package.json` files (pnpm rewrites them)
- [ ] In an empty folder: `npm i <packed cli tarball + deps>` then `npx newl1 --version` works on Node 20.19 and 22
- [ ] `import { createNewL1Client } from "@onchain-nomad/newl1-sdk"` works from a plain ESM project
- [ ] `pnpm kat`: ML-DSA-44 byte-identical to dilithium-py
(Automated: `pnpm pack-test` and `pnpm smoke --full`.)
- [ ] README warning "devnet only, pre-1.0" is visible on the npm page

## D. Devnet-3 live (day one and after each reset)

Automated with `NEWL1_RPC` (and optionally `NEWL1_GATEWAY`):
- [ ] `doctor` passes `chainId`; record the chain ID
- [ ] `genesis` hash recorded and pinned in the profile
- [ ] `newl1_*` methods reported; note which exist
- [ ] Gateway reachable (if URL known)
- [ ] `codec-probe`: `root-secp256k1` and `access-key-secp256k1` say "decoded", `self-sponsored` says "hash-confirmed"; PQ result recorded
- [ ] `keys` (newl1_getKey), `sim`, `send --dry-run` work; unfunded `send` is refused only for funds
- [ ] `pnpm compat --rpc <url>` says COMPATIBLE; report committed under `docs/compat/`

Manual:
- [ ] Profile updated in `packages/profiles/src/index.ts`; `doctor` with no flags passes
- [ ] tBNB bridged; balance > 0
- [ ] One 1559 transaction sent and mined (receipt status 1)
- [ ] 2-tx Gateway bundle submitted; response saved as a test fixture
- [ ] Bundle with one reverting tx: confirm and record whether the other tx still lands
- [ ] Wrong chain ID in the profile → `sendBundle` refuses to submit
- [ ] Funded 2-call 0x76 batch via `client.sendBatch` lands
- [ ] Sponsored batch (`signFeePayer`) lands with the sponsor paying
- [ ] Same batch with call 2 reverting: whole batch reverts
- [ ] Official 0x76 codec / test vectors: found or not found; if found, compare byte-for-byte with ours
- [ ] PQ signing spec: found or not found (write it in `docs/status.md` and `docs/0x76-format.md`)

## E. Security spot-check (every release)

- [ ] `git ls-files | grep -E '\.env|keystore|seed'` returns nothing
- [ ] No private keys, seeds or tokens in test fixtures or docs
- [ ] `@noble/post-quantum` still pinned to an exact version
- [ ] `pnpm audit --prod` has no high or critical findings
