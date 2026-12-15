# Live demo: New L1 Devnet-3

Run 2026-12-15T00:55:46.345Z → 2026-12-15T00:55:53.832Z with @atomickit/newl1-sdk 0.0.1. Status: **done**, 2/3 steps passed.

| | |
| --- | --- |
| Chain ID | 1105 |
| Client | newl1/v0.1.3 |
| Genesis | `0xe7bcb9be1cd9d7a99c2d8fda6b3a090219101a88572fad1d6c605b4170d6f5b5` |
| RPC | https://newl1-devnet-rpc.bnbchain.org/ |
| Gateway | https://newl1-devnet-rpc.bnbchain.org/ |
| Explorer | none |
| Demo account | `0x91c5f26650dAa54534224c92c23ab19eB8dB778C` |

## ✓ One 0x76 transaction, three calls

all 3 calls executed in one transaction (block 393617); each new address received 0.000000001

| Kind | Hash | Status | Block | Index |
| --- | --- | --- | --- | --- |
| 0x76 | `0x550de6948d66238b983cdcc02cf885f5b18f0a40583fe58e35ba096f53cb188f` | success | 393617 | 0 |

```json
{
  "calls": 3,
  "recipients": [
    "0xA84f90D1A907bd98aE93Ce9aBbE597176E73750d",
    "0x485f645aB4aC2EfE1BDB0420ba63141cdDf2001C",
    "0x8190320A55fcfb251bc543109E1eA512649Fa90E"
  ],
  "received": [
    "1000000000",
    "1000000000",
    "1000000000"
  ],
  "hashMatches": false
}
```

## ✓ An empty account sends; another key pays the fee

an account holding nothing sent a transaction (block 393628); the demo key paid 0.00000015 in fees

| Kind | Hash | Status | Block | Index |
| --- | --- | --- | --- | --- |
| 0x76 sponsored | `0xbef1ebe7f5dcac5335bee4dc3f353fd15b97e9fdd9f2c13a3aecf927b9a9d073` | success | 393628 | 0 |

```json
{
  "sender": "0x7189dAeD02A55B6b3fd91a5834603083367A21C2",
  "senderBalanceBefore": "0",
  "senderBalanceAfter": "0",
  "senderNonceAfter": 1,
  "feePaidBySponsor": "150000000000"
}
```

## ✗ A three-transaction bundle through the Gateway

newl1_sendBundle at the Gateway failed (-32601): Method not found

```json
{}
```

Raw record: `demo.json`. Console output: `transcript.txt`.
