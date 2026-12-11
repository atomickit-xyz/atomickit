//! Unofficial Rust SDK for BNB Chain New L1. Port of the TypeScript SDK in `packages/sdk`.
//!
//! - [`tx`]: the 0x76 batch codec (build, sign, sponsor, serialize, parse).
//! - [`secp`]: 65-byte secp256k1 signatures that match viem byte for byte.
//! - [`pq`]: post-quantum seed derivation, ML-DSA-44 and SLH-DSA-128s (feature `pq`).
//! - `pq_account`: candidate PQ access keys for an existing address (feature `pq`; format unverified).
//! - [`erc4337`]: EntryPoint v0.8 UserOperation hash.
//! - `bsc_pq`: BSC ERC-4337 PQ account owner, compatible with BNB's demo (feature `pq`).
//! - [`rlp`], [`limits`]: the pieces underneath.
//!
//! Tests check every output against vectors exported from the TypeScript SDK
//! (`tests/vectors`, regenerated with `pnpm rust:vectors`).

#![forbid(unsafe_code)]

// The README example compiles as a doc test.
#[doc = include_str!("../README.md")]
#[cfg(doctest)]
pub struct ReadmeDoctests;

#[cfg(feature = "pq")]
pub mod bsc_pq;
pub mod erc4337;
pub mod limits;
pub mod pq;
#[cfg(feature = "pq")]
pub mod pq_account;
pub mod rlp;
pub mod secp;
pub mod tx;

pub use alloy_primitives::{Address, Bytes, B256, U256};
pub use limits::LimitIssue;
pub use secp::Secp256k1Key;
pub use tx::{BatchCall, BatchFields, BatchTx, KeyAuthorization};

use std::fmt;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Error {
    /// The batch breaks a protocol rule; codes match the TypeScript SDK.
    Validation(Vec<LimitIssue>),
    Rlp(rlp::RlpError),
    Decode(String),
    Signing(String),
    Pq(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Validation(issues) => {
                let msgs: Vec<_> = issues.iter().map(|i| i.message.as_str()).collect();
                f.write_str(&msgs.join("; "))
            }
            Self::Rlp(e) => write!(f, "RLP: {e}"),
            Self::Decode(m) => write!(f, "decode: {m}"),
            Self::Signing(m) => write!(f, "signing: {m}"),
            Self::Pq(m) => write!(f, "post-quantum: {m}"),
        }
    }
}

impl std::error::Error for Error {}

impl From<rlp::RlpError> for Error {
    fn from(e: rlp::RlpError) -> Self {
        Self::Rlp(e)
    }
}
