//! Gateway bundles via `newl1_sendBundle({ transactions })`. Port of `packages/sdk/src/bundle.ts`.
//! Source: docs PR #983 (unmerged), so the method is experimental until `doctor` confirms it.

use crate::limits::{check_bundle, LimitIssue, Severity};
use crate::rpc::rpc_call;
use crate::Error;
use serde::Serialize;
use serde_json::{json, Value};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum SubmissionPath {
    #[serde(rename = "gateway")]
    Gateway,
    #[serde(rename = "node-rpc")]
    NodeRpc,
}

impl SubmissionPath {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Gateway => "gateway",
            Self::NodeRpc => "node-rpc",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleResult {
    /// Whatever the node returned; the response shape is not documented yet.
    pub raw: Value,
    pub bundle_id: Option<String>,
    pub submitted_to: String,
    pub submission_path: SubmissionPath,
    /// The guarantee the SDK can claim. Never "atomic" for Gateway bundles.
    pub guarantee: &'static str,
    pub warnings: Vec<LimitIssue>,
}

/// Check the bundle limits, then submit. Error-level issues refuse the bundle without sending.
pub fn send_bundle(
    url: &str,
    path: SubmissionPath,
    signed_txs: &[String],
    declared_gas: Option<&[u64]>,
) -> Result<BundleResult, Error> {
    let issues = check_bundle(signed_txs, declared_gas);
    if issues.iter().any(|i| i.severity == Severity::Error) {
        return Err(Error::Validation(issues.into_iter().filter(|i| i.severity == Severity::Error).collect()));
    }
    let raw: Value = rpc_call(url, "newl1_sendBundle", json!([{ "transactions": signed_txs }]))?;
    let bundle_id = match &raw {
        Value::String(s) => Some(s.clone()),
        Value::Object(o) => o.get("bundleHash").map(|h| h.as_str().map_or_else(|| h.to_string(), str::to_string)),
        _ => None,
    };
    Ok(BundleResult {
        raw,
        bundle_id,
        submitted_to: url.to_string(),
        submission_path: path,
        guarantee: "ordered-contiguous",
        warnings: issues,
    })
}
