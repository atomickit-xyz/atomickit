//! Minimal blocking JSON-RPC over HTTP. Port of `packages/sdk/src/rpc.ts`.

use crate::{Error, U256};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fmt;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(10);

/// A JSON-RPC error. A non-2xx HTTP status is reported as code `-32000 - status`, like the TypeScript SDK.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RpcError {
    pub code: i64,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
}

impl RpcError {
    /// New L1: -38004 is retryable, -38001 must not be retried (design doc, nonce section).
    pub fn retryable(&self) -> bool {
        self.code == -38004
    }
}

impl fmt::Display for RpcError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "RPC error {}: {}", self.code, self.message)
    }
}

impl std::error::Error for RpcError {}

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Deserialize)]
struct Envelope {
    #[serde(default)]
    result: Value,
    error: Option<RpcError>,
}

/// Call `method` with a 10 s timeout.
pub fn rpc_call<T: DeserializeOwned>(url: &str, method: &str, params: Value) -> Result<T, Error> {
    rpc_call_with_timeout(url, method, params, DEFAULT_TIMEOUT)
}

pub fn rpc_call_with_timeout<T: DeserializeOwned>(
    url: &str,
    method: &str,
    params: Value,
    timeout: Duration,
) -> Result<T, Error> {
    let agent = ureq::Agent::new_with_config(
        ureq::Agent::config_builder().timeout_global(Some(timeout)).http_status_as_error(false).build(),
    );
    let body =
        json!({ "jsonrpc": "2.0", "id": NEXT_ID.fetch_add(1, Ordering::Relaxed), "method": method, "params": params });
    let mut res = agent
        .post(url)
        .header("content-type", "application/json")
        .send(body.to_string())
        .map_err(|e| Error::Transport(format!("{method} to {url}: {e}")))?;
    let status = res.status().as_u16();
    if !(200..300).contains(&status) {
        return Err(RpcError {
            code: -32000 - i64::from(status),
            message: format!("HTTP {status} from {url}"),
            data: None,
        }
        .into());
    }
    let text = res.body_mut().read_to_string().map_err(|e| Error::Transport(format!("{method} to {url}: {e}")))?;
    let env: Envelope = serde_json::from_str(&text)
        .map_err(|e| Error::Transport(format!("{method} to {url}: not a JSON-RPC response ({e})")))?;
    if let Some(err) = env.error {
        return Err(err.into());
    }
    serde_json::from_value(env.result)
        .map_err(|e| Error::Transport(format!("{method} to {url}: unexpected result ({e})")))
}

/// Parse a hex quantity (`0x1a`) into a `U256`.
pub fn quantity(hex: &str) -> Result<U256, Error> {
    let h = hex.strip_prefix("0x").ok_or_else(|| Error::Decode(format!("quantity without 0x: {hex}")))?;
    if h.is_empty() {
        return Ok(U256::ZERO);
    }
    U256::from_str_radix(h, 16).map_err(|e| Error::Decode(format!("bad quantity {hex}: {e}")))
}

pub fn quantity_u64(hex: &str) -> Result<u64, Error> {
    u64::try_from(quantity(hex)?).map_err(|_| Error::Decode(format!("quantity too large for u64: {hex}")))
}

pub fn quantity_u128(hex: &str) -> Result<u128, Error> {
    u128::try_from(quantity(hex)?).map_err(|_| Error::Decode(format!("quantity too large for u128: {hex}")))
}

/// `0x`-prefixed hex of bytes.
pub fn to_hex(bytes: impl AsRef<[u8]>) -> String {
    format!("0x{}", alloy_primitives::hex::encode(bytes))
}
