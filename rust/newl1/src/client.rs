//! A client bound to one network profile. Port of `packages/sdk/src/client.ts`.
//! Every signing path runs `doctor` first and refuses on a chain ID mismatch.

use crate::bundle::{send_bundle, BundleResult, SubmissionPath};
use crate::probe::{assert_safe_to_sign, probe_network, Capabilities, DoctorReport};
use crate::profiles::NetworkProfile;
use crate::rpc::{quantity_u128, rpc_call, to_hex};
use crate::tx::{build_batch, BatchCall, BatchFields, BatchTx, KeyAuthorization};
use crate::txflow::{send_raw_with_retry, NonceManager, PollOptions, RetryOptions};
use crate::{Address, Error, B256};
use serde_json::json;
use std::sync::Mutex;

/// Options for [`NewL1Client::send_batch`].
#[derive(Clone, Debug, Default)]
pub struct SendBatchOptions {
    pub from: Address,
    /// Required: New L1 charges the declared limit, so set it from a measured estimate (`gas_with_margin`).
    pub gas: u64,
    pub max_fee_per_gas: Option<u128>,
    pub max_priority_fee_per_gas: Option<u128>,
    pub valid_after: Option<u64>,
    pub valid_before: Option<u64>,
    pub key_authorization: Option<KeyAuthorization>,
}

#[derive(Debug)]
pub struct NewL1Client {
    pub profile: NetworkProfile,
    pub rpc_url: Option<String>,
    last: Mutex<Option<DoctorReport>>,
    nonces: Option<NonceManager>,
}

impl NewL1Client {
    /// `rpc_url` overrides the profile's first URL (e.g. Devnet-3 on day one).
    pub fn new(profile: NetworkProfile, rpc_url: Option<String>) -> Self {
        let rpc_url = rpc_url.or_else(|| profile.rpc_urls.first().cloned());
        let nonces = rpc_url.as_ref().map(NonceManager::new);
        Self { profile, rpc_url, last: Mutex::new(None), nonces }
    }

    /// Replace the nonce manager's ordering wait (tests, slow networks).
    pub fn with_order_wait(mut self, wait: PollOptions) -> Self {
        self.nonces = self.rpc_url.as_ref().map(|u| NonceManager::with_options(u, wait));
        self
    }

    pub fn doctor(&self) -> DoctorReport {
        let report = probe_network(&self.profile, self.rpc_url.as_deref());
        *self.last.lock().unwrap_or_else(|e| e.into_inner()) = Some(report.clone());
        report
    }

    fn last_or_doctor(&self) -> DoctorReport {
        let cached = self.last.lock().unwrap_or_else(|e| e.into_inner()).clone();
        cached.unwrap_or_else(|| self.doctor())
    }

    pub fn capabilities(&self) -> Capabilities {
        self.last_or_doctor().capabilities
    }

    fn ensure_safe(&self) -> Result<(), Error> {
        assert_safe_to_sign(&self.last_or_doctor(), &self.profile)
    }

    fn require_url(&self) -> Result<&str, Error> {
        self.rpc_url.as_deref().ok_or_else(|| Error::Refused(format!("No RPC URL for {}", self.profile.id)))
    }

    pub fn send_raw_transaction(&self, signed: &[u8]) -> Result<B256, Error> {
        self.ensure_safe()?;
        rpc_call(self.require_url()?, "eth_sendRawTransaction", json!([to_hex(signed)]))
    }

    /// Submit through the profile's Gateway if it has one, else through the node RPC.
    pub fn send_bundle(&self, signed_txs: &[String], declared_gas: Option<&[u64]>) -> Result<BundleResult, Error> {
        self.ensure_safe()?;
        match &self.profile.gateway_url {
            Some(g) => send_bundle(g, SubmissionPath::Gateway, signed_txs, declared_gas),
            None => send_bundle(self.require_url()?, SubmissionPath::NodeRpc, signed_txs, declared_gas),
        }
    }

    /// Build, sign and send a 0x76 batch, waiting until it is ordered. `sign` turns the unsigned
    /// batch into raw bytes, e.g. `|tx| tx::sign_batch_secp256k1(tx, &key)`. Fees default to
    /// `eth_gasPrice` (priority) and twice that (max).
    pub fn send_batch<F>(&self, calls: Vec<BatchCall>, o: SendBatchOptions, sign: F) -> Result<B256, Error>
    where
        F: FnOnce(&BatchTx) -> Result<Vec<u8>, Error>,
    {
        self.ensure_safe()?;
        let url = self.require_url()?;
        let chain_id = self.profile.chain_id.ok_or_else(|| Error::Refused("no pinned chain ID".into()))?;
        let gas_price = quantity_u128(&rpc_call::<String>(url, "eth_gasPrice", json!([]))?)?;
        let nonces = self.nonces.as_ref().expect("an RPC URL implies a nonce manager");
        nonces.run(o.from, |nonce| {
            let tx = build_batch(BatchFields {
                chain_id,
                nonce,
                calls,
                gas: o.gas,
                max_priority_fee_per_gas: o.max_priority_fee_per_gas.unwrap_or(gas_price),
                max_fee_per_gas: o.max_fee_per_gas.unwrap_or(gas_price.saturating_mul(2)),
                valid_after: o.valid_after,
                valid_before: o.valid_before,
                key_authorization: o.key_authorization,
                sponsored: false,
            })?;
            send_raw_with_retry(url, &sign(&tx)?, RetryOptions::default())
        })
    }
}
