//! Check a node against our 0x76 codec without funds. Port of `packages/sdk/src/codecProbe.ts`.
//! Every tx comes from a fresh, empty key, so nothing can execute.

use crate::rpc::{quantity_u128, quantity_u64, rpc_call, to_hex};
use crate::secp::Secp256k1Key;
use crate::tx::{
    build_batch, fee_payer_sign_payload, sign_batch_secp256k1, sign_batch_with_access_key, sign_key_authorization,
    BatchCall, BatchFields, BatchTx, KeyAuthorization,
};
use crate::{Address, Bytes, Error};
use serde::Serialize;
use serde_json::json;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ProbeVerdict {
    HashConfirmed,
    Decoded,
    NotSupported,
    FormatRejected,
    SignatureRejected,
    Unknown,
}

impl ProbeVerdict {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::HashConfirmed => "hash-confirmed",
            Self::Decoded => "decoded",
            Self::NotSupported => "not-supported",
            Self::FormatRejected => "format-rejected",
            Self::SignatureRejected => "signature-rejected",
            Self::Unknown => "unknown",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodecProbeResult {
    /// root-secp256k1, access-key-secp256k1, self-sponsored, inline-key-grant or pq-access-key.
    pub variant: String,
    pub verdict: ProbeVerdict,
    pub sender: Address,
    pub node_message: String,
    pub explanation: String,
}

fn any(msg: &str, needles: &[&str]) -> bool {
    needles.iter().any(|n| msg.contains(n))
}

/// Classify the node's answer. Same rules, in the same order, as the TypeScript `classifyProbe`.
pub fn classify_probe(variant: &str, sender: Address, msg: &str, sent: bool) -> CodecProbeResult {
    let r = |verdict, explanation: &str| CodecProbeResult {
        variant: variant.to_string(),
        verdict,
        sender,
        node_message: msg.to_string(),
        explanation: explanation.to_string(),
    };
    let m = msg.to_lowercase();
    if sent {
        return r(ProbeVerdict::Decoded, "Node accepted the tx into the pool.");
    }
    if m.contains("self-sponsored") {
        return r(ProbeVerdict::HashConfirmed, "Node recovered the same address from the account hash and the sponsor hash: both signing hashes are correct.");
    }
    if any(&m, &["insufficient", "balance", "funds", "cannot afford"]) {
        return r(ProbeVerdict::Decoded, "Node decoded the tx and checked the sender's balance.");
    }
    if any(&m, &["signing key is not active", "key not found", "key not active", "unknown key"]) {
        return r(
            ProbeVerdict::Decoded,
            "Node decoded the keychain signature and looked up the access key (expected: the key is not registered).",
        );
    }
    if m.contains("shape is not executable") {
        return r(ProbeVerdict::NotSupported, "Node rejects this transaction shape before checking signatures. Devnet-2 and Devnet-3 refuse every inline key grant this way, whatever its contents.");
    }
    if m.contains("invalid newl1 signature") {
        return r(
            ProbeVerdict::SignatureRejected,
            "Node parsed the tx but does not accept this signature encoding (expected while New L1's post-quantum format is unpublished).",
        );
    }
    if any(&m, &["decode", "rlp", "unexpected", "input too short", "overflow", "trailing", "unsupported", "malformed"])
    {
        return r(
            ProbeVerdict::FormatRejected,
            "Node could not decode the tx: the 0x76 layout changed. Re-run packages/sdk/scripts/discover-0x76.mjs.",
        );
    }
    if any(&m, &["signature", "keychain", "authorization", "recover", "shape is not executable"]) {
        return r(
            ProbeVerdict::SignatureRejected,
            "Node decoded the tx but rejected the signature or key authorization.",
        );
    }
    r(ProbeVerdict::Unknown, "Unrecognized response. Read nodeMessage and update the classifier.")
}

/// Send each codec variant from a fresh empty key and classify the node's answers.
pub fn probe_codec(rpc_url: &str) -> Result<Vec<CodecProbeResult>, Error> {
    let chain_id = quantity_u64(&rpc_call::<String>(rpc_url, "eth_chainId", json!([]))?)?;
    let gas_price =
        rpc_call::<String>(rpc_url, "eth_gasPrice", json!([])).and_then(|g| quantity_u128(&g)).unwrap_or(1_000_000_000);
    let root = Secp256k1Key::random()?;
    let sender = root.address();
    let target = Address::from_slice(&[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xde, 0xad]);
    let to = |data: &[u8]| BatchCall { to: Some(target), data: Bytes::copy_from_slice(data), ..Default::default() };
    let fields = |gas, calls, sponsored, key_authorization| BatchFields {
        chain_id,
        nonce: 0,
        gas,
        max_fee_per_gas: gas_price.saturating_mul(2),
        max_priority_fee_per_gas: gas_price,
        calls,
        sponsored,
        key_authorization,
        ..Default::default()
    };
    let send = |variant: &str, raw: Vec<u8>| match rpc_call::<String>(
        rpc_url,
        "eth_sendRawTransaction",
        json!([to_hex(&raw)]),
    ) {
        Ok(hash) => classify_probe(variant, sender, &format!("tx hash {hash}"), true),
        Err(Error::Rpc(e)) => classify_probe(variant, sender, &format!("{}: {}", e.code, e.message), false),
        Err(e) => classify_probe(variant, sender, &e.to_string(), false),
    };

    let mut results = Vec::new();
    let tx1 = build_batch(fields(100_000, vec![to(&[]), to(&[])], false, None))?;
    results.push(send("root-secp256k1", sign_batch_secp256k1(&tx1, &root)?));
    results.push(send("access-key-secp256k1", sign_batch_with_access_key(&tx1, sender, &Secp256k1Key::random()?)?));

    // Same key as sender and sponsor on purpose: a node that recovers both hashes correctly
    // answers "self-sponsored". (sign_fee_payer refuses this, so the probe signs directly.)
    let tx_s = build_batch(fields(100_000, vec![to(&[])], true, None))?;
    let sponsor_sig = root.sign_hash(&fee_payer_sign_payload(&tx_s, sender))?;
    let tx_s = BatchTx { fee_payer_signature: Some(Bytes::copy_from_slice(&sponsor_sig)), ..tx_s };
    results.push(send("self-sponsored", sign_batch_secp256k1(&tx_s, &root)?));

    // Inline grant of a new secp256k1 access key, used in the same tx.
    let grant_key = Secp256k1Key::random()?;
    let grant = sign_key_authorization(
        &KeyAuthorization {
            chain_id,
            key_type: 0,
            key_id: Bytes::copy_from_slice(grant_key.address().as_slice()),
            account: Some(sender),
            ..Default::default()
        },
        &root,
    )?;
    let tx_g = build_batch(fields(300_000, vec![to(&[])], false, Some(grant)))?;
    results.push(send("inline-key-grant", sign_batch_with_access_key(&tx_g, sender, &grant_key)?));

    #[cfg(feature = "pq")]
    {
        use crate::pq_account::{build_pq_key_authorization, sign_batch_with_pq_access_key, PqAccessKey};
        let key = PqAccessKey::from_master_seed(&zeroize::Zeroizing::new(crate::random_32()?))?;
        let grant = build_pq_key_authorization(chain_id, sender, &key, &root)?;
        let tx2 = build_batch(fields(500_000, vec![to(&[])], false, Some(grant)))?;
        results.push(send("pq-access-key", sign_batch_with_pq_access_key(&tx2, sender, &key)?));
    }
    Ok(results)
}
