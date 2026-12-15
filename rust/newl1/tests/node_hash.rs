//! The tx hash the node reports for 0x76, checked against two real Devnet-3 txs (Dec 15, 2026).
//! The node stores sender and fee-payer signatures with v = 27/28; we send v = 0/1.

use alloy_primitives::{hex, keccak256};
use newl1::tx::{batch_hash, canonical_batch_raw};
use newl1::txflow::raw_tx_hash;
use serde_json::Value;

const FX: &str = include_str!("fixtures/devnet3-0x76-hashes.json");

fn b(v: &Value, k: &str) -> Vec<u8> {
    hex::decode(v[k].as_str().unwrap()).unwrap()
}

#[test]
fn sent_bytes_hash_to_the_node_hash() {
    let fx: Value = serde_json::from_str(FX).unwrap();
    for t in fx["txs"].as_array().unwrap() {
        let (sent, node, hash) = (b(t, "sentRaw"), b(t, "nodeRaw"), b(t, "hash"));
        assert_eq!(keccak256(&sent).as_slice(), b(t, "keccakOfSent").as_slice(), "old answer");
        assert_eq!(raw_tx_hash(&sent).as_slice(), hash.as_slice(), "{}", t["name"]);
        assert_eq!(batch_hash(&sent).as_slice(), hash.as_slice());
        assert_eq!(canonical_batch_raw(&sent).unwrap(), node);
        assert_eq!(raw_tx_hash(&node).as_slice(), hash.as_slice());
    }
}

#[test]
fn other_input_hashes_as_sent() {
    for raw in [&[0x02, 0xf8, 0x6c][..], &[0x01], &[0x76, 0xc0]] {
        assert_eq!(raw_tx_hash(raw), keccak256(raw));
    }
}
