# Launch posts: final drafts (A7, A8)

Drafted Dec 12, 2026, for review. 👤 You post them; nothing here is posted automatically.
Fill every `[bracket]` on launch day from real Devnet-3 output, and delete any post whose bracket you can't fill
(for example, no funded batch yet means post 3 goes, not a made-up hash).

Images to attach: `apps/web/public/social.png` (link card, also used by atomickit.xyz), `docs/media/demo.svg`
exported as PNG or a GIF (A3), and a screenshot of the "three kinds of bundle" cards from atomickit.xyz.

## Demo post for X, Monday Dec 14, 9:00 AM PT

`pnpm live-demo` writes this post at the end of its `REPORT.md`
(`docs/compat/live-demo-newl1-devnet-3-<date>/`), with the real explorer links and its X character count.
Its shape:

```text
AtomicKit is live on BNB Chain New L1 Devnet-3:

- 1 tx, 3 calls (0x76): [batch link]
- empty account, fee paid by another key: [sponsored link]
- 3-tx Gateway bundle, one block, in order: [bundle link]

github.com/atomickit-xyz/atomickit
```

Drop a line whose step failed rather than softening it. Attach a screenshot of the site's Live demo section.

## Launch thread for X (A7), from @atomickit_xyz, Monday Dec 14, 6:00 PM PT

Each post is under 280 characters as written. Brackets add a little; recount after filling.

**1/8**
New L1 Devnet-3 is live, and its docs say there's no supported SDK yet.

So we built one: AtomicKit, an independent, open-source TypeScript SDK and CLI (with a Rust port) for 0x76 batches, Gateway bundles and post-quantum keys.

atomickit.xyz 🧵

**2/8**
Start here. One command checks a network before you sign anything: chain ID, client, genesis hash, newl1_* methods and the Gateway.

npx @atomickit/newl1-cli doctor --profile newl1-devnet-3 --rpc [devnet-3 rpc]

[demo GIF]

**3/8**
Native 0x76 batches: up to 64 calls, one signature, all-or-nothing by consensus.

await client.sendBatch({ calls: [approve, swap] })

Our first batch on Devnet-3: [batch link from the demo record]

**4/8**
"Bundle" means three different things around BNB Chain, and only one is atomic:

0x76 batch: all-or-nothing
Gateway bundle: order kept, execution not
ERC-4337: per user operation

The SDK reports which guarantee you actually got. [bundle cards image]

**5/8**
There's no public 0x76 spec, so we worked out the wire format from the node's own error messages, using a key with no funds. Nothing could execute; every response was a clue.

The layout and the evidence for each field: [link to docs/reference/0x76-format.md]

**6/8**
Post-quantum: a PQ signature is 2,420 to 7,856 bytes, not 65, and can't be recovered with ecrecover.

atomickit scan finds contracts that will break: ecrecover, 65-byte checks, tx.origin gates, missing EIP-1271. SARIF for CI.

Or in your browser: atomickit.xyz/scan

**7/8**
Every detail we haven't confirmed is labeled: confirmed, draft, candidate or unknown. The table, with a source for each row: [link to docs/reference/status.md]

Independent, devnet only, pre-1.0. Don't use keys that hold real value.

**8/8**
MIT licensed: github.com/atomickit-xyz/atomickit

Issues and PRs welcome, especially scanner rules and network findings. What should we check next on Devnet-3?

### Optional teaser (Sunday Dec 13)

Devnet-3 for BNB Chain New L1 starts today at 6:00 PM PT (Dec 14, 02:00 UTC). We'll have an independent SDK ready for it on day one: 0x76 batches, Gateway bundles, post-quantum readiness. atomickit.xyz

## Forum post (A8), for forum.bnbchain.org

**Category:** New L1 / Developers (whichever the forum uses for devnet feedback)

**Title:** Independent open-source SDK for New L1, and what Devnet-2 told us about the 0x76 format

---

Hi all. We've been building AtomicKit, an **independent** TypeScript SDK and CLI (with a Rust port) for New L1:
0x76 batches, Gateway bundles and post-quantum readiness. It isn't affiliated with BNB Chain. This post shares
what we learned about the 0x76 wire format on Devnet-2, and asks the team to confirm or correct a few things.

**Links:** site atomickit.xyz · source github.com/atomickit-xyz/atomickit (MIT) · npm `@atomickit/newl1-sdk`, `@atomickit/newl1-cli`

### How we worked out the format

The 0x76 codec isn't published yet, so we sent candidate encodings to Devnet-2 from a fresh key with **no funds**
and read the decoder's errors. A decode error means the bytes are wrong; "insufficient funds" means the node
parsed the transaction, recovered a sender and checked its balance. Nothing could execute.

The layout the node accepted:

```
0x76 || rlp([chain_id, nonce_key, nonce, max_priority_fee_per_gas, max_fee_per_gas, gas_limit,
             calls, access_list, valid_after, valid_before, fee_payer_signature,
             key_authorization, token_fee, signature])
```

- Root signature: 65 bytes `r‖s‖v`; `v` as 0/1 or 27/28 both decode.
- Keychain V2 signature: `0x04 ‖ account(20) ‖ sig(65)`; the node decodes it and looks up the key.
- Position 10 is the fee payer: non-empty bytes there give `bad fee payer`.
- `nonce_key` must be 0 in v1.
- Both signing hashes (sender and sponsor) are confirmed: the node recovered the same address we computed.

Every row, with the exact node response: [link to docs/reference/0x76-format.md]

### What we could not confirm (please correct us)

1. **Inline key authorization:** fields 0 (chain ID) and 1 (signature kind 0 to 2) are checked, but every grant
   we sent was rejected with `AA shape is not executable` before any signature check. Are inline grants disabled
   in Devnet-2's v1 rules, and will Devnet-3 accept them? What is the key-authorization signing hash?
2. **`token_fee`:** we only send it empty. What is its shape?
3. **Post-quantum signing for New L1 accounts:** the signature kinds stop at 2 on Devnet-2. Will PQ be a new 0x76
   signature kind, a keychain key type or a new transaction type? Our SDK ships a clearly labeled candidate
   (SLH-DSA access key) and a probe that reports what the node says about it.
4. **Gateway bundles:** the unmerged docs change says up to 32 transactions, ordered, not all-or-nothing at
   execution. Is that the final behavior, and what does admission return?
5. **BEP-736 precompiles:** the drafts give both 0x71/0x72 and 0x101/0x102. Which will BSC Testnet use?
6. **Devnet resets:** do devnets keep the chain ID across resets?
7. **Codec and test vectors:** will the client release include them? We'd switch to them and keep ours as a
   cross-check.

### Try it

```bash
npx @atomickit/newl1-cli doctor --profile newl1-devnet-3 --rpc [devnet-3 rpc]
npx @atomickit/newl1-cli codec-probe --rpc [devnet-3 rpc]   # no funds needed
npx @atomickit/newl1-cli scan ./contracts                   # post-quantum readiness
```

`codec-probe` sends five signed shapes and prints what the node says about each. If you run it on Devnet-3, we'd
love the output in an issue. Everything is pre-1.0 and devnet only: please don't use keys that hold real value.

Bug reports and corrections: github.com/atomickit-xyz/atomickit/issues
