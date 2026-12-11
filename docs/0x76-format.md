# New L1 0x76 wire format: what we found

BNB has not published the 0x76 codec. On **Dec 11, 2026** we worked it out from New L1 **Devnet-2**'s decoder:
send encodings from a fresh, **empty** key (nothing can execute) and read the node's error. A decode error means
the bytes are wrong; "insufficient funds" means the node parsed the transaction, recovered a sender and checked
its balance. Tools: `packages/sdk/scripts/discover-0x76.mjs` and `newl1 codec-probe --rpc <url>`.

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
balance`). `newl1 codec-probe` repeats this check as the `self-sponsored` variant (`hash-confirmed`).

## Not confirmed yet

| Item | Status | How to confirm |
| --- | --- | --- |
| Key-authorization signing hash | 771 candidates rejected (no prefix and every one-byte prefix, over 3 inner shapes): all give `AA shape is not executable (… invalid inline authorization binding …)` | Needs the spec or a working example; try again on Devnet-3 |
| Meaning of key-authorization fields 4–7 | Types known; field 7 overflows at 2^64−1, so it is smaller than u64 (likely a flag); names inferred from docs (expiry, admin, limits, scopes) | Spec or `newl1_getKey` after a successful grant |
| `token_fee` structure | Only the empty form tested | Token-fee tx on Devnet-3 |
| Post-quantum signature | Devnet-2: `invalid NewL1 signature kind` for SLH-DSA `0x06 ‖ pk ‖ sig` | `newl1 codec-probe` on Devnet-3 |

## Day-one check

```bash
pnpm exec node packages/cli/dist/index.js codec-probe --rpc <devnet-3 rpc>
```

- `root-secp256k1` and `access-key-secp256k1` should say **decoded**. If either says **format-rejected**, the layout
  changed in Devnet-3: re-run the discovery script.
- `self-sponsored` should say **hash-confirmed**. Anything else means the signing hash changed.
- `pq-access-key` tells us whether Devnet-3 accepts our post-quantum candidate.
- Or run the whole suite: `pnpm compat --rpc <devnet-3 rpc>` (writes `docs/compat/<profile>-<date>.json`).
