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

**Name:** AtomicKit. **Site:** [atomickit.xyz](https://atomickit.xyz). **X:** [@atomickit_xyz](https://x.com/atomickit_xyz). **Repo:** `atomickit/atomickit`.

**One line:** AtomicKit is the open-source TypeScript SDK and CLI for BNB Chain New L1: atomic 0x76 batches, Gateway bundles, and post-quantum readiness, with every unconfirmed detail labeled.

**Three messages, in this order:**
1. **It works on day one.** `doctor` verifies the network before you sign; `sendBatch` sends native atomic batches.
2. **It tells the truth.** Three kinds of "bundle", and which are actually all-or-nothing. A public confirmed-vs-unknown table.
3. **It prepares you for post-quantum.** Scan your contracts and wallet code today; opt-in PQ signing as soon as Devnet-3 supports it.

**Proof points to show, not claim:** the Devnet-2 decoder evidence (`docs/reference/0x76-format.md`), the scan output on `LegacyVault.sol`, a `doctor` run against Devnet-3.

**Rules for every public word**
- Say **"unofficial"** and **"for BNB Chain New L1"**. Never use BNB's logo or "BNB SDK" as the product name, and never imply endorsement.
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
| A4 | npm packages `@atomickit/*` v0.0.1 | 👤 org + token, 🤖 workflow | Dec 13 | See implementation plan 1.1 to 1.9 |
| A5 | Landing page (one page) | 🤖 | Dec 13 | Hero line, install command, GIF, 3 messages, links; at atomickit.xyz on GitHub Pages (DNS: development plan 1.8c) |
| A6 | Docs site (or README + `docs/` to start) | 🤖 | Week 1 | Quickstart, API, CLI reference, status, 0x76 format |
| A7 | Launch thread (X), 6 to 8 posts | 🤖 draft, 👤 post | Dec 13 draft | Draft in section 6 |
| A8 | Forum post (forum.bnbchain.org) | 🤖 draft, 👤 post | Dec 14 | Technical: the 0x76 findings + open questions |
| A9 | Write-up: "How we decoded New L1's 0x76 format without a spec" | 🤖 draft, 👤 publish | Week 1 | Blog / Mirror / dev.to; strongest piece of content we have |
| A10 | Grant application | 🤖 draft, 👤 submit | Week 2 | Check current BNB Chain builder grant programs and their form first |
| A11 | Logo / avatar (original, not BNB's) | 🤖 SVG draft, 👤 approve | Dec 13 | Simple "AtomicKit" wordmark is fine; the site uses a serif text wordmark for now |
| A12 | Accounts: X, forum, BNB developer Discord/Telegram, npm org, GitHub org | 👤 | Dec 12 | X is `@atomickit_xyz`; use `atomickit` for npm and GitHub, and on the forum if available |

## 4. Timeline

### Dec 12 (T-2): get ready
- [x] 👤 X handle: `@atomickit_xyz`
- [ ] 👤 Create npm org `atomickit`, GitHub org `atomickit`, forum account; join BNB developer chats (A12)
- [ ] 👤 Bridge Devnet-2 tBNB back to BSC Testnet; keep some to bridge to Devnet-3
- [ ] 🤖 Polish README (A2), logo (A11). Landing page (A5) drafted Dec 11 in `apps/web`
- [ ] 🤖 Release workflow + publish dry run (implementation plan 1.4, 1.5)

### Dec 13 (T-1): pre-launch
- [ ] 🤖 Final thread draft (A7) and forum draft (A8); 👤 review
- [ ] 👤 Record demo GIF (A3) against Devnet-2 / BSC Testnet
- [ ] 👤 Make repo public, tag `v0.0.1`, publish to npm (A1, A4); run smoke section C on the published packages
- [ ] 👤 Optional teaser post: "Devnet-3 starts tomorrow 02:00 UTC. We'll have an SDK ready for it." Link the repo
- [ ] 👤 Deploy landing page (A5)

### Dec 14 (launch day, UTC)
| Time (UTC) | Action | Owner |
| --- | --- | --- |
| 02:00 | Devnet-3 starts. Collect endpoints from BNB docs | 👤 / 🤖 |
| +0:30 | `doctor` + `codec-probe` against Devnet-3; save output | 🤖 |
| +1:00 | Fill the profile, bridge tBNB, send the first funded 0x76 batch | 👤 funds, 🤖 code |
| +2:00 | Publish `v0.0.2` with Devnet-3 profile; update `docs/reference/status.md` | 👤 publish, 🤖 changes |
| +2:30 | Post the launch thread (A7) with a real Devnet-3 tx hash | 👤 |
| +3:00 | Post on the forum (A8); share in BNB developer chats (one message each, no spam) | 👤 |
| +4:00 → end of day | Reply to every question; fix anything broken; patch release if needed | 👤 + 🤖 |

**If Devnet-3 is late or broken:** launch on BSC Testnet + the scanner + the Devnet-2 decoding story anyway. Post "Devnet-3 support lands as soon as the network is up." Don't wait silently.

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

## 6. Draft launch thread (A7)

Fill the bracketed values on launch day. Keep each post under the character limit.

1. New L1 Devnet-3 is live, and BNB's own docs say there's no SDK yet. So we built one. Open source, TypeScript: AtomicKit, atomickit.xyz 🧵
2. `npm i -g @atomickit/newl1-cli` then `atomickit doctor --profile newl1-devnet-3`. It checks chain ID, client, genesis and RPC methods before you sign anything. [GIF]
3. Native 0x76 batches: up to 64 calls, one signature, all-or-nothing. `client.sendBatch([...])`. First batch on Devnet-3: [tx hash]
4. "Bundle" means three different things on BNB. Only one is atomic. The SDK tells you which guarantee you actually got. [image of the table]
5. There's no public 0x76 spec, so we decoded the format from the node's own error messages using an empty key. Full evidence: [link to docs/reference/0x76-format.md]
6. Post-quantum: `atomickit scan ./contracts` finds what breaks when users move to PQ keys: ecrecover, 65-byte signature checks, tx.origin gates, missing EIP-1271. SARIF for GitHub code scanning.
7. Everything unconfirmed is labeled. Our confirmed-vs-unknown table: [link]. Unofficial, devnet-only, pre-1.0.
8. Repo: github.com/atomickit/atomickit. Issues and PRs welcome, especially scanner rules. What should we build next?

## 7. Draft forum post outline (A8)

**Title:** Open-source TypeScript SDK for New L1 + notes on the 0x76 wire format

- What it is (2 lines) and that it's unofficial
- The 0x76 layout we found, the method (empty key, decoder errors) and the evidence table
- What is still unconfirmed (signing hash, key-authorization hash, `token_fee`, PQ format), with an explicit ask to BNB devs to confirm or correct
- The nine open questions from `docs/day-one.md`
- How to try it (3 commands) and where to report issues

## 8. Risks

| Risk | Response |
| --- | --- |
| Looks like an official BNB product | "Unofficial" in every asset; original logo; no BNB marks |
| Our 0x76 format turns out wrong on Devnet-3 | Say so publicly within hours; fix; the debugging story becomes content |
| BNB publishes an official SDK | Position ours as the independent cross-check and the PQ scanner; contribute findings upstream |
| Launch-day traffic hits a bug | Smoke C passes before publishing; patch release path is ready; pin a "known issues" note |
| Scanner false positives annoy teams | "Advisory, heuristic" in output; inline suppression (implementation plan 1.6); fix reported cases fast |
| Spam perception in community chats | One message per channel, only with something new; answer questions instead of posting links |
