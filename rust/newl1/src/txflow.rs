//! Sending, receipts, per-account nonce ordering, bundle tracking and access-key reads.
//! Port of `packages/sdk/src/txflow.ts`.

use crate::rpc::{quantity, quantity_u64, rpc_call, to_hex};
use crate::{Address, Error, B256, U256};
use alloy_primitives::keccak256;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::thread::sleep;
use std::time::{Duration, Instant};

#[derive(Clone, Copy, Debug)]
pub struct RetryOptions {
    pub retries: u32,
    pub base_delay: Duration,
}

impl Default for RetryOptions {
    fn default() -> Self {
        Self { retries: 5, base_delay: Duration::from_millis(250) }
    }
}

/// `eth_sendRawTransaction` with New L1's retry rules: -38004 is retried with backoff,
/// -38001 is never retried, anything else is returned as-is.
pub fn send_raw_with_retry(rpc_url: &str, raw: &[u8], o: RetryOptions) -> Result<B256, Error> {
    let raw_hex = to_hex(raw);
    for attempt in 0.. {
        match rpc_call::<B256>(rpc_url, "eth_sendRawTransaction", json!([raw_hex])) {
            Err(Error::Rpc(e)) if e.retryable() && attempt < o.retries => {
                sleep(o.base_delay * 2u32.pow(attempt));
            }
            other => return other,
        }
    }
    unreachable!("the loop returns")
}

/// A transaction receipt. Fields the SDK does not use are kept in `other`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Receipt {
    pub transaction_hash: B256,
    /// `0x1` success, `0x0` reverted.
    pub status: String,
    pub block_number: String,
    pub transaction_index: String,
    pub gas_used: String,
    #[serde(flatten)]
    pub other: Map<String, Value>,
}

impl Receipt {
    pub fn success(&self) -> bool {
        self.status == "0x1"
    }
}

#[derive(Clone, Copy, Debug)]
pub struct PollOptions {
    pub timeout: Duration,
    pub poll: Duration,
}

impl PollOptions {
    pub fn new(timeout: Duration, poll: Duration) -> Self {
        Self { timeout, poll }
    }
}

pub fn get_receipt(rpc_url: &str, hash: &B256) -> Result<Option<Receipt>, Error> {
    rpc_call(rpc_url, "eth_getTransactionReceipt", json!([hash]))
}

/// Poll until the receipt exists (default 60 s, every 1 s).
pub fn wait_for_receipt(rpc_url: &str, hash: &B256, o: Option<PollOptions>) -> Result<Receipt, Error> {
    let o = o.unwrap_or(PollOptions::new(Duration::from_secs(60), Duration::from_secs(1)));
    let deadline = Instant::now() + o.timeout;
    loop {
        if let Some(r) = get_receipt(rpc_url, hash)? {
            return Ok(r);
        }
        if Instant::now() > deadline {
            return Err(Error::Transport(format!("no receipt for {hash} after {} ms", o.timeout.as_millis())));
        }
        sleep(o.poll);
    }
}

pub fn nonce_of(rpc_url: &str, account: Address) -> Result<u64, Error> {
    quantity_u64(&rpc_call::<String>(rpc_url, "eth_getTransactionCount", json!([account, "latest"]))?)
}

/// Serializes sends per account. New L1's `eth_getTransactionCount("latest")` returns the
/// ordered-tip nonce and does not look into the unordered pool, so the next send for an
/// account waits until the previous one is ordered (its nonce consumed).
#[derive(Debug)]
pub struct NonceManager {
    rpc_url: String,
    wait: PollOptions,
    locks: Mutex<HashMap<Address, Arc<Mutex<()>>>>,
}

impl NonceManager {
    pub fn new(rpc_url: impl Into<String>) -> Self {
        Self::with_options(rpc_url, PollOptions::new(Duration::from_secs(60), Duration::from_millis(500)))
    }

    pub fn with_options(rpc_url: impl Into<String>, wait: PollOptions) -> Self {
        Self { rpc_url: rpc_url.into(), wait, locks: Mutex::new(HashMap::new()) }
    }

    /// Run `send(nonce)` once every earlier send for this account has been ordered.
    pub fn run<F>(&self, account: Address, send: F) -> Result<B256, Error>
    where
        F: FnOnce(u64) -> Result<B256, Error>,
    {
        let lock = {
            let mut locks = self.locks.lock().unwrap_or_else(|e| e.into_inner());
            Arc::clone(locks.entry(account).or_default())
        };
        let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
        let nonce = nonce_of(&self.rpc_url, account)?;
        let hash = send(nonce)?;
        let deadline = Instant::now() + self.wait.timeout;
        while nonce_of(&self.rpc_url, account)? <= nonce {
            if Instant::now() > deadline {
                return Err(Error::Transport(format!("nonce {nonce} for {account} not ordered in time")));
            }
            sleep(self.wait.poll);
        }
        Ok(hash)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TrackedStatus {
    Success,
    Reverted,
    Pending,
}

impl TrackedStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Success => "success",
            Self::Reverted => "reverted",
            Self::Pending => "pending",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackedTx {
    pub hash: B256,
    pub status: TrackedStatus,
    pub block_number: Option<u64>,
    pub index: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleTracking {
    pub txs: Vec<TrackedTx>,
    /// All txs landed in one block at consecutive indexes (`None` until all landed).
    pub contiguous: Option<bool>,
    /// Some succeeded and some reverted: the documented non-atomic case.
    pub mixed_outcome: bool,
    pub expired: bool,
}

/// The hash the node reports for a signed raw tx. For 0x76 this is not `keccak256(raw)`: the node
/// stores signatures with v = 27/28 (see [`crate::tx::canonical_batch_raw`]). Other types hash as sent.
pub fn raw_tx_hash(raw: &[u8]) -> B256 {
    if raw.first() == Some(&crate::tx::TX_TYPE) {
        crate::tx::batch_hash(raw)
    } else {
        keccak256(raw)
    }
}

/// Poll receipts for a submitted bundle (default 65 s, every 1 s). Bundles expire after
/// 60 s, so anything still pending then is reported as expired.
pub fn track_bundle(rpc_url: &str, signed_txs: &[Vec<u8>], o: Option<PollOptions>) -> Result<BundleTracking, Error> {
    let o = o.unwrap_or(PollOptions::new(Duration::from_secs(65), Duration::from_secs(1)));
    let hashes: Vec<B256> = signed_txs.iter().map(|t| raw_tx_hash(t)).collect();
    let deadline = Instant::now() + o.timeout;
    let receipts = loop {
        let receipts = hashes.iter().map(|h| get_receipt(rpc_url, h)).collect::<Result<Vec<_>, _>>()?;
        if receipts.iter().all(Option::is_some) || Instant::now() > deadline {
            break receipts;
        }
        sleep(o.poll);
    };
    let txs = hashes
        .iter()
        .zip(&receipts)
        .map(|(hash, r)| -> Result<TrackedTx, Error> {
            Ok(match r {
                Some(r) => TrackedTx {
                    hash: *hash,
                    status: if r.success() { TrackedStatus::Success } else { TrackedStatus::Reverted },
                    block_number: Some(quantity_u64(&r.block_number)?),
                    index: Some(quantity_u64(&r.transaction_index)?),
                },
                None => TrackedTx { hash: *hash, status: TrackedStatus::Pending, block_number: None, index: None },
            })
        })
        .collect::<Result<Vec<_>, _>>()?;
    let all_landed = txs.iter().all(|t| t.block_number.is_some());
    let contiguous = all_landed.then(|| {
        txs.iter().map(|t| t.block_number).collect::<HashSet<_>>().len() == 1
            && txs.windows(2).all(|w| w[1].index == w[0].index.map(|i| i + 1))
    });
    Ok(BundleTracking {
        mixed_outcome: txs.iter().any(|t| t.status == TrackedStatus::Success)
            && txs.iter().any(|t| t.status == TrackedStatus::Reverted),
        expired: txs.iter().any(|t| t.status == TrackedStatus::Pending),
        contiguous,
        txs,
    })
}

/// An access key as `newl1_getKey` reports it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessKeyInfo {
    /// `secp256k1`, `p256`, `webauthn` or `unknown(n)`.
    pub sig_type: String,
    pub expiry: U256,
    pub is_revoked: bool,
    pub is_admin: bool,
    pub scoped: bool,
    pub spend_limit: U256,
    pub spend_period: U256,
    pub spent: U256,
    /// Derived: any non-zero field means the key exists.
    pub registered: bool,
}

/// `newl1_getKey(account, keyId)`. An unregistered key comes back as all zeros.
pub fn get_access_key(rpc_url: &str, account: Address, key_id: Address, block: &str) -> Result<AccessKeyInfo, Error> {
    let r: Map<String, Value> = rpc_call(rpc_url, "newl1_getKey", json!([account, key_id, block]))?;
    let n = |k: &str| -> Result<U256, Error> { r.get(k).and_then(Value::as_str).map_or(Ok(U256::ZERO), quantity) };
    let flag = |k: &str| r.get(k) == Some(&Value::Bool(true));
    let t = n("sigType")?;
    let sig_type = match u64::try_from(t) {
        Ok(0) => "secp256k1".to_string(),
        Ok(1) => "p256".to_string(),
        Ok(2) => "webauthn".to_string(),
        _ => format!("unknown({t})"),
    };
    let mut info = AccessKeyInfo {
        sig_type,
        expiry: n("expiry")?,
        is_revoked: flag("isRevoked"),
        is_admin: flag("isAdmin"),
        scoped: flag("scoped"),
        spend_limit: n("spendLimit")?,
        spend_period: n("spendPeriod")?,
        spent: n("spent")?,
        registered: false,
    };
    info.registered = !info.expiry.is_zero()
        || info.is_admin
        || info.scoped
        || info.is_revoked
        || !info.spend_limit.is_zero()
        || !t.is_zero();
    Ok(info)
}
