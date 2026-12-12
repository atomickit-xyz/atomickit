# Launch plan

Companion to the [development plan](development-plan.md). Engineering decides **what ships**; this plan decides **who hears about it, when, and with what**.

Legend: 👤 you (accounts, posting, money, decisions) · 🤖 Claude can draft or build · ✅ done · 🔲 to do

## 1. Goal and audience

**Goal for the first 30 days:** become the tool New L1 builders reach for first, and the reference for what is confirmed vs unknown about New L1.

| Audience | What they want | What we lead with |
| --- | --- | --- |
| Builders trying Devnet-3 | Send a batch or bundle without reading a client codebase | `npm i`, `atomickit doctor`, `client.sendBatch` working on day one |
| Wallet and dApp teams on BSC | To know what breaks when users move to post-quantum keys | `atomickit scan` with SARIF in CI |
| BNB Chain devrel and grants | Ecosystem tooling that fills documented gaps | "BNB docs say no SDK exists; here it is, open source" |
| Security / PQ researchers | Honest, sourced detail | `docs/reference/status.md`, `docs/reference/0x76-format.md` |

**Success metrics (day 30):** 50+ GitHub stars · 200+ weekly npm downloads across packages · 5+ external issues or PRs · 1+ team using `atomickit scan` in CI · grant application submitted · BNB devrel aware of the project (reply, share or mention).

## 2. Positioning

**Name:** AtomicKit. **Site:** [atomickit.xyz](https://atomickit.xyz). **X:** [@atomickit_xyz](https://x.com/atomickit_xyz). **Repo:** `atomickit-xyz/atomickit`.

**One line:** AtomicKit is the open-source TypeScript SDK and CLI for BNB Chain New L1: atomic 0x76 batches, Gateway bundles, and post-quantum readiness, with every unconfirmed detail labeled.

**Three messages, in this order:**
1. **It works on day one.** `doctor` verifies the network before you sign; `sendBatch` sends native atomic batches.
2. **It tells the truth.** Three kinds of "bundle", and which are actually all-or-nothing. A public confirmed-vs-unknown table.
3. **It prepares you for post-quantum.** Scan your contracts and wallet code today; opt-in PQ signing as soon as Devnet-3 supports it.

**Proof points to show, not claim:** the Devnet-2 decoder evidence (`docs/reference/0x76-format.md`), the scan output on `LegacyVault.sol`, a `doctor` run against Devnet-3.

**Rules for every public word**
- Say **"independent"** and **"for BNB Chain New L1"**. Never use BNB's logo or "BNB SDK" as the product name, and never imply endorsement.
- Never call a Gateway bundle atomic. Never call our PQ format "the New L1 format" until Devnet-3 accepts it.
- Every claim about New L1 links to a source or to `docs/reference/status.md`.
- "Devnet only, pre-1.0" is visible on the README, npm pages and landing page.
- No token, no airdrop language, no price talk.

## 3. Assets

| # | Asset | Owner | Ready by | Notes |
| --- | --- | --- | --- | --- |
| A1 | GitHub repo public, topics set (`bnb-chain`, `post-quantum`, `typescript`, `sdk`, `evm`), social preview image | 👤 + 🤖 image | Dec 13 | Make public only after A2 and the npm publish dry run pass |
| A2 | README polished: 10-second pitch, install, 3 commands, status table, demo GIF | 🤖 | Dec 12 | Most visitors read only this |
| A3 | Demo GIF / asciinema: `doctor` → `scan` → `codec-probe` (≤ 30 s) | 🤖 script, 👤 record | Dec 13 | Re-record on Dec 14 against Devnet-3 |
| A4 | npm packages `@atomickit/*` v0.0.1 | 👤 org + token, 🤖 workflow | Dec 13 | Published Dec 12 with provenance (development plan 1.2) |
| A5 | Landing page (one page) | 🤖 | Dec 13 | Hero line, install command, GIF, 3 messages, links; at atomickit.xyz on GitHub Pages (DNS: development plan 1.8c) |
| A6 | Docs site (or README + `docs/` to start) | 🤖 | Week 1 | Quickstart, API, CLI reference, status, 0x76 format |
| A7 | Launch thread (X), 6 to 8 posts | 🤖 draft, 👤 post | Dec 13 draft | Draft in section 6 |
| A8 | Forum post (forum.bnbchain.org) | 🤖 draft, 👤 post | Dec 14 | Technical: the 0x76 findings + open questions |
| A9 | Write-up: "How we decoded New L1's 0x76 format without a spec" | 🤖 draft, 👤 publish | Week 1 | Blog / Mirror / dev.to; strongest piece of content we have |
| A10 | Grant application | 🤖 draft, 👤 submit | Week 2 | Check current BNB Chain builder grant programs and their form first |
| A11 | Logo / avatar (original, not BNB's) | 🤖 SVG draft, 👤 approve | Dec 13 | Simple "AtomicKit" wordmark is fine; the site uses a serif text wordmark for now |
| A12 | Accounts: X, forum, BNB developer Discord/Telegram, npm org, GitHub org | 👤 | Dec 12 | X is `@atomickit_xyz`; npm is `atomickit`, GitHub is `atomickit-xyz`; use `atomickit` on the forum if available |

## 4. Timeline

### Dec 12 (T-2): get ready
- [x] 👤 X handle: `@atomickit_xyz`
- [ ] 👤 Forum account (GitHub org `atomickit-xyz` is done); join BNB developer chats (A12). npm is done: user `atomickit` owns `@atomickit`
- [ ] 👤 Bridge Devnet-2 tBNB back to BSC Testnet; keep some to bridge to Devnet-3
- [x] 🤖 Polish README (A2), logo (A11, `apps/web/public/logo.svg`; 👤 approve), social preview image (A1, `apps/web/public/social.png`, source `docs/media/social-card.html`). Landing page (A5) and scanner restyled Dec 12
- [x] 🤖 Release workflow + publish dry run (implementation plan 1.4, 1.5): `pnpm -r publish --dry-run` and `pnpm pack-test` pass (Dec 12)

### Dec 13 (T-1): pre-launch
- [x] 🤖 Final thread draft (A7) and forum draft (A8) in [launch-posts.md](launch-posts.md); 👤 review
- [ ] 👤 Record demo GIF (A3) against Devnet-2 / BSC Testnet
- [x] Repo public (A1) and `v0.0.1` on npm (A4), done Dec 12; the published packages install and run from a clean folder
- [ ] 👤 Optional teaser post: "Devnet-3 starts tomorrow 02:00 UTC. We'll have an SDK ready for it." Link the repo
- [ ] 👤 Deploy landing page (A5)

### Dec 13 to 15: demo first, then launch

Launch is **Monday Dec 14, 6:00 PM PT** (Dec 15, 02:00 UTC; 10:00 Beijing), and only after a working demo.
Devnet-3 opens Sunday Dec 13 at 6:00 PM PT; `pnpm live-demo` runs that night, the demo post goes out Monday
9:00 AM PT, and the go/no-go is Monday 2:00 PM PT. No demo by then means launching Wednesday Dec 16, same time.
Step-by-step, with the failure table: [launch-runbook.md](launch-runbook.md).

| Pacific | Action | Owner |
| --- | --- | --- |
| Sun 6:00 PM | Devnet-3 opens. Collect endpoints; `pnpm day-one --write` | 👤 / 🤖 |
| Sun 7:00 PM | Fund the demo key; `pnpm live-demo`, then `--publish` | 👤 funds, 🤖 |
| Sun night | Redeploy the site with `live.json`; publish `v0.0.2` with the Devnet-3 profile | 👤 publish, 🤖 changes |
| Mon 9:00 AM | Post the demo (draft in the demo's REPORT.md) | 👤 |
| Mon 2:00 PM | Go / no-go | 👤 |
| Mon 6:00 PM | Launch thread (A7), forum post (A8), one message per developer chat | 👤 |
| Mon evening on | Reply to every question; fix anything broken; patch release if needed | 👤 + 🤖 |

**If Devnet-3 is late or broken:** no demo means no launch; slide to Wednesday Dec 16 and say so in one line. The site, scanner and Devnet-2 field notes stay up meanwhile.

**If `codec-probe` says format-rejected on Devnet-3:** post honestly ("Devnet-3 changed the 0x76 format; re-decoding now"), re-run the discovery script, ship the fix as `v0.0.3`. That story is content, not a failure.

### Week 1 (Dec 15 to 21): follow-through
- [ ] Publish the write-up (A9); share it as a reply to the launch thread
- [ ] Docs site live (A6)
- [ ] Open "good first issue"s: scanner rules, more profiles, examples
- [ ] Reply to BNB devrel posts about Devnet-3 with something useful (a fix, a finding), not a plug
- [ ] One short post per real milestone: first funded batch, PQ probe result, first external PR
- [ ] Weekly changelog post

### Week 2 (Dec 22 to 28)
- [ ] Submit the grant application (A10) with real numbers: stars, downloads, users, Devnet-3 evidence
- [ ] Reach out to 5 to 10 BSC wallet / dApp teams: offer a free `atomickit scan` report on their public contracts (send privately, never publish their findings without consent)
- [ ] Add a GitHub Action wrapper for `atomickit scan` (makes CI adoption one line)

### Weeks 3 to 8 (to the BSC PQ testnet, about January 2027)
- [ ] Post when PQ signing works on Devnet-3 (or when our candidate is confirmed/fixed)
- [ ] Talk or demo at a BNB community call / Twitter Space if offered
- [ ] Case study with the first team using the scanner in CI (with their permission)
- [ ] Review metrics (section 1); decide whether to go deeper (Go/Rust port, web scanner) or wider

## 5. Grant application outline (A10)

1. **Problem:** New L1 docs state there is no supported SDK or client codec; PQ migration is announced without developer tooling.
2. **What exists today:** links to repo, npm, Devnet-3 tx hashes, `docs/reference/0x76-format.md`, scanner output.
3. **Milestones:** take Phases 3 and 4 of the implementation plan, each with a deliverable and date.
4. **Budget:** engineering time per milestone; audit of the PQ signing path; infra (docs hosting, RPC).
5. **Traction:** metrics from section 1.
6. **Open source and maintenance:** MIT, CI, changelog per devnet, response time on issues.

## 6. Launch thread (A7) and 7. forum post (A8)

Final drafts, with character counts checked: [launch-posts.md](launch-posts.md).

## 8. Risks

| Risk | Response |
| --- | --- |
| Looks like an official BNB product | "Independent" in every asset; original logo; no BNB marks |
| Our 0x76 format turns out wrong on Devnet-3 | Say so publicly within hours; fix; the debugging story becomes content |
| BNB publishes an official SDK | Position ours as the independent cross-check and the PQ scanner; contribute findings upstream |
| Launch-day traffic hits a bug | Smoke C passes before publishing; patch release path is ready; pin a "known issues" note |
| Scanner false positives annoy teams | "Advisory, heuristic" in output; inline suppression (implementation plan 1.6); fix reported cases fast |
| Spam perception in community chats | One message per channel, only with something new; answer questions instead of posting links |
