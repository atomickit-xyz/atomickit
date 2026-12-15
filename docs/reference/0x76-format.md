# New L1 0x76 wire format: what we found

BNB has not published the 0x76 codec. On **Dec 11, 2026** we worked it out from New L1 **Devnet-2**'s decoder:
send encodings from a fresh, **empty** key (nothing can execute) and read the node's error. A decode error means
the bytes are wrong; "insufficient funds" means the node parsed the transaction, recovered a sender and checked
its balance. Tools: `packages/sdk/scripts/discover-0x76.mjs` and `atomickit codec-probe --rpc <url>`.

## Confirmed on Devnet-2

```
0x76 || rlp([
  chain_id,                  // 0
  nonce_key,                 // 1  must be 0
  nonce,                     // 2
  max_priority_fee_per_gas,  // 3
  max_fee_per_gas,           // 4
  gas_limit,                 // 5
  calls,                     // 6  [[to, value, input], ...]
  access_list,               // 7
  valid_after,               // 8
  valid_before,              // 9
  fee_payer_signature,       // 10 bytes; empty = no sponsor
  key_authorization,         // 11 [inner(8 fields), signature] or empty
  token_fee,                 // 12 empty = none
  signature,                 // 13
])
```

| Item | Evidence (node response) |
| --- | --- |
| Layout above with a 65-byte `r‖s‖v` root signature | `insufficient funds … available 0` |
| `v` as 0/1 or 27/28 | both decode |
| Keychain V2 signature `0x04 ‖ account(20) ‖ sig(65)` | `keychain key rejected: signing key is not active` (decoded, key looked up) |
| Keychain `0x03 ‖ …` | `invalid NewL1 signature` |
| Signature as `[v, r, s]` list or three fields | `unexpected length` / `invalid NewL1 signature` |
| Position 10 is the fee payer | non-empty bytes there → `bad fee payer` |
| `key_authorization` = `[[8 fields], sig]` | 8 fields decode; 6 → `input too short`, 9+ → `trailing key-authorization bytes` |
| Key-authorization field types | 0 int, 1 int, 2 20-byte id, 3 address-sized (account), 4 int, 5 list, 6 list, 7 int |

Tempo's 0x76 (in `ox`) is **not** the same layout: it puts the fee fields before `nonce_key` and orders the tail
differently. The node rejects it with `unexpected list`.

## Inline key authorization: what Devnet-2 tells us (Dec 11)

| Probe | Node answer | Meaning |
| --- | --- | --- |
| Field 0 ≠ 1105 | `inline key_authorization chain_id mismatch` | Field 0 is the chain ID and is checked |
| Field 1 = 3 or 4 | `invalid NewL1 signature kind` | Field 1 is the signature kind; 0, 1, 2 valid. No PQ kind on Devnet-2 |
| Fields 5/6 = `[]` | `input too short` | Optional fields: empty = byte string `0x`, not an empty list |
| Field 6 = `[address]` | `leading zero` | Field 6 entries are integers |
| Field 5 = `[[token, [limit, period]]]` | `unexpected length` | Field 5 entries look like `[token, [...]]` |
| Everything else (account, expiry, flags, tx validity window, sponsor, signer type, zero signature) | `AA shape is not executable (…)` | Rejected before signature checks: inline grants appear unsupported in Devnet-2's v1 rules |
| `nonce_key` = 1 | `nonce_key must be zero in v1` | Only nonce_key 0 in v1 |

`atomickit codec-probe` sends an `inline-key-grant` variant: `not-supported` on Devnet-2. On Devnet-3, anything else
(especially a funds error) means grants pass the shape check and the hash can finally be tested.

## Signing hashes (confirmed Dec 11 without funds)

```
account hash = keccak256(0x76 ‖ rlp(fields 0–12))   with field 10 = ""   (no sponsor)
                                                   or field 10 = 0x00 (sponsored)
sponsor hash = keccak256(0x76 ‖ rlp(fields 0–12))   with field 10 = sender address
wire         = 0x76 ‖ rlp(fields 0–12 with field 10 = sponsor's 65-byte signature, signature)
```

Evidence: signing both hashes with the same key makes the node answer `self-sponsored fee payer`. It only says that
when the address it recovers from the account signature equals the one from the sponsor signature, so both
hashes are right. Every other construction we tried recovered two different addresses (`insufficient fee-payer
balance`). `atomickit codec-probe` repeats this check as the `self-sponsored` variant (`hash-confirmed`).

## Transaction hash (confirmed Dec 15 on Devnet-3, with funds)

```
tx hash = keccak256(0x76 ‖ rlp(fields 0–12, signature))   with every plain 65-byte signature's v as 27/28
```

We sign with v = 0/1 (`r ‖ s ‖ yParity`). The node accepts that, but stores the sender signature (field 13)
and the sponsor signature (field 10) with v = 27/28, and the hash `eth_sendRawTransaction` returns is keccak256
of that stored form. So keccak256 of the bytes we sent is not the tx hash. `eth_getRawTransactionByHash` returns
the stored form. Evidence: the two live-demo transactions (blocks 393617 and 393628); the bytes and hashes are in
`rust/newl1/tests/fixtures/devnet3-0x76-hashes.json`. `rawTxHash` / `batchHash` (TS) and `raw_tx_hash` /
`batch_hash` (Rust) compute the node's hash. Not confirmed: keychain-wrapped signatures and key-grant
signatures, which are left as sent.

## Not confirmed yet

| Item | Status | How to confirm |
| --- | --- | --- |
| Key-authorization signing hash | **Not reachable on Devnet-2.** The node rejects every inline grant with `AA shape is not executable (…)` *before* checking signatures: a zero signature gets the same answer as a real one, for root-signed, keychain-signed and sponsored transactions. So no hash can be confirmed there; the 771 earlier hash candidates were never actually tested | Needs the spec or a working example; try again on Devnet-3 |
| Meaning of key-authorization fields 4–7 | Types known; field 7 overflows at 2^64−1, so it is smaller than u64 (likely a flag); names inferred from docs (expiry, admin, limits, scopes) | Spec or `newl1_getKey` after a successful grant |
| `token_fee` structure | Only the empty form tested | Token-fee tx on Devnet-3 |
| Post-quantum signature | Devnet-2: `invalid NewL1 signature kind` for SLH-DSA `0x06 ‖ pk ‖ sig` | `atomickit codec-probe` on Devnet-3 |

## Day-one check

```bash
pnpm exec node packages/cli/dist/index.js codec-probe --rpc <devnet-3 rpc>
```

- `root-secp256k1` and `access-key-secp256k1` should say **decoded**. If either says **format-rejected**, the layout
  changed in Devnet-3: re-run the discovery script.
- `self-sponsored` should say **hash-confirmed**. Anything else means the signing hash changed.
- `inline-key-grant`: `not-supported` on Devnet-2. If Devnet-3 says anything else, inline grants are live: test the key-authorization hash.
- `pq-access-key` tells us whether Devnet-3 accepts our post-quantum candidate.
- Or run the whole suite: `pnpm compat --rpc <devnet-3 rpc>` (writes `docs/compat/<profile>-<date>.json`).
