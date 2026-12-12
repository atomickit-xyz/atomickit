# Launch runbook: Devnet-3 demo, then launch (Dec 13 to 15, 2026)

The plan: prove AtomicKit works on Devnet-3 with real transactions **before** launching, so the launch
shows results instead of a promise. Devnet-3 opens Sunday evening (Pacific). We run the demo Sunday night,
post it Monday morning, and launch Monday evening, which is Tuesday morning in Beijing.

👤 = you, 🤖 = Claude. Every command runs from the repo root.

## Timeline

| Pacific (PT) | UTC | Beijing | What happens | Who |
| --- | --- | --- | --- | --- |
| Sun Dec 13, 6:00 PM | Mon Dec 14, 02:00 | Mon Dec 14, 10:00 | Devnet-3 opens. Collect the endpoints | 👤 / 🤖 |
| Sun, about 6:30 PM | 02:30 | 10:30 | Network check: `pnpm day-one … --write` | 🤖 |
| Sun, about 7:00 PM | 03:00 | 11:00 | Fund the demo key, run `pnpm live-demo`, then `--publish` | 👤 funds, 🤖 runs |
| Sun night | | | Rebuild and redeploy the site; commit the record; tag `v0.0.2` | 👤 deploy/publish, 🤖 changes |
| **Mon Dec 14, 9:00 AM** | 17:00 | Tue 01:00 | **Post the demo** (draft is in the demo's REPORT.md) | 👤 |
| **Mon, 2:00 PM** | 22:00 | Tue 06:00 | **Go / no-go** (below) | 👤 |
| **Mon Dec 14, 6:00 PM** | **Tue Dec 15, 02:00** | **Tue Dec 15, 10:00** | **Launch**: thread, forum post, chats | 👤 |
| Fallback: Wed Dec 16, 6:00 PM | Thu Dec 17, 02:00 | Thu Dec 17, 10:00 | Launch here if Monday is a no-go | 👤 |

## Go / no-go, Monday 2:00 PM PT

**Go** only if all of these are true:

- [ ] `pnpm live-demo` passed the **batch** and **bundle** steps on Devnet-3 (the sponsored step is a bonus).
- [ ] The demo post is up, and its explorer links open.
- [ ] atomickit.xyz shows the "Live demo" section with the real record (not "Waiting").
- [ ] The repo is public, `v0.0.2` is on npm, and `npx @atomickit/newl1-cli doctor --profile newl1-devnet-3` works from a clean machine.

**No-go → slide to Wednesday Dec 16, 6:00 PM PT.** Say so in one line if you posted a teaser
("Devnet-3 demo is taking longer; launching Wednesday."). Don't launch on a promise.

If Devnet-3 itself is late or down, the same rule applies: no demo, no launch. The Devnet-2 field notes
and the scanner stay up meanwhile.

## Sunday night, step by step

### 1. Endpoints (👤 / 🤖)

From BNB's network-info page (docs.bnbchain.org/newl1/get-started/network-info) and announcements: chain ID,
RPC, WS, explorer, Gateway URL, faucet or bridge. Paste them into the session.

### 2. Network check and profile (🤖), no funds needed

```bash
pnpm build
pnpm day-one --rpc <rpc> --gateway <gateway> --ws <wss> --explorer <explorer> \
  --source https://docs.bnbchain.org/newl1/get-started/network-info/ --write
pnpm build && pnpm test
```

Exit 0 means our 0x76 codec is compatible. Details: [day-one.md](day-one.md). If it says *not compatible*,
stop here: the demo can't pass until the codec is fixed (that is a no-go for Monday unless fixed by noon).

### 3. Live demo (👤 funds, 🤖 runs)

```bash
pnpm live-demo --rpc <rpc> --gateway <gateway> --explorer <explorer>
```

The first run creates the demo key in `.demo/newl1-devnet-3.key` (gitignored, owner-only), prints its address
and exits 3. 👤 Send it devnet funds from the faucet or bridge: about 0.0013 of the native token at a
1 gwei gas price; 0.05 leaves room for re-runs. This key is devnet-only; never send it anything of value.

Run the same command again. It checks the network (chain ID, genesis; it refuses Devnet-2's genesis and any
mainnet chain ID), then:

1. **batch**: one 0x76 transaction with three calls; passes if all three new addresses received funds.
2. **sponsored**: a new empty account sends a 0x76 transaction while the demo key pays the fee; passes if
   the account still holds nothing and its nonce moved.
3. **bundle**: a 0x76, an EIP-1559 and a 0x76 sent together with `newl1_sendBundle` through the Gateway;
   tracks each receipt and reports whether they landed in one block, in order. It never calls the bundle
   atomic.

It writes `docs/compat/live-demo-newl1-devnet-3-<date>/` with `demo.json`, `REPORT.md` (results, explorer
links, and a demo post draft with its X character count) and `transcript.txt`.

When the result is right, publish it to the site:

```bash
pnpm live-demo --rpc <rpc> --gateway <gateway> --explorer <explorer> --publish
```

This runs the demo again and writes `apps/web/public/live.json`. The site's "Live demo" section, the hero
card and the top bar all read it.

Exit codes: 0 every step passed, 1 a step or the network check failed, 2 usage error, 3 needs funds.

**If a step fails**, the record says which and why (the node's own error). Typical fixes:

| Failure | What to do |
| --- | --- |
| bundle: `Method not found` | Wrong Gateway URL, or the Gateway's public adapter is off. Check BNB's docs; try without `--gateway` (node RPC) to see if the node accepts bundles |
| batch or sponsored: `-32602 … decode_2718` | The 0x76 format changed. Run `pnpm compat`, fix the codec, rebuild |
| `insufficient funds` | Fund the demo key again |
| `nonce too low` | Another process used the demo key; run again |
| reverted / not contiguous | Real network behaviour: keep the record, describe it honestly in the post |

Rehearsed Dec 12 against a local mock (`pnpm mock-node`, then `pnpm live-demo --rehearsal --chain-id 7777 …`)
and refused against live Devnet-2 as designed. The smoke test runs the same rehearsal on every release.

### 4. Site, record, release (👤 + 🤖)

- 🤖 commit `apps/web/public/live.json`, the `docs/compat/live-demo-…` folder and the filled profile.
- 🤖 only if the batch and bundle steps passed: change the hero kicker in `apps/web/index.html` from "Built for Devnet-3" to "Live on Devnet-3". If the demo failed, leave it.
- 🤖 update `docs/reference/status.md` and the CHANGELOG; bump to 0.0.2.
- 🤖 push to main: the site redeploys by itself (GitHub Pages workflow). 👤 check the Live demo section.
- 🤖 tag `v0.0.2`: the release workflow publishes to npm. 👤 approve the four staged packages on npmjs.com, unless
  trusted publishing (development plan 1.2b) is set up by then; they appear a few minutes after approval.

## Monday morning: the demo post

Use the draft at the end of the demo's `REPORT.md`: three explorer links, one per step, under 280 characters
as X counts them. Attach a screenshot of the site's Live demo section. Pin it until the launch thread.

## Monday 6:00 PM PT: launch

The thread and forum post are in [launch-posts.md](launch-posts.md). Post 3 links the real batch from the
demo record. Then share once in each BNB developer chat, and answer every reply.
