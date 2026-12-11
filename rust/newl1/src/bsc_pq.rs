//! BSC ERC-4337 post-quantum account helper, compatible with bnb-chain/erc4337-pqc-wallet-demo
//! (PQAccount.sol, EntryPoint v0.8). Port of `packages/sdk/src/bscPq.ts`.
//!
//! - owner = `keccak256(publicKey)`; algorithm id 0 = ML-DSA-44, 1 = SLH-DSA-SHA2-128s;
//! - UserOperation signature = `publicKey || signature` over the 32-byte userOpHash
//!   (pure FIPS 204/205, empty context);
//! - the account verifies through the BEP-736 precompile. [`precompile_input`] builds the
//!   `eth_call` data; sending it waits on the Rust RPC client.

use crate::erc4337::{user_op_hash_v08, UserOperation};
use crate::pq::{
    encode_precompile_input, ml_dsa_44_verify, slh_dsa_verify, MlDsa44KeyPair, PqScheme, SlhDsaKeyPair,
    ML_DSA_44_PUBLIC_KEY_LEN, ML_DSA_44_SIGNATURE_LEN, SLH_DSA_128S_PUBLIC_KEY_LEN, SLH_DSA_128S_SIGNATURE_LEN,
};
use crate::{Address, Bytes, Error, B256};
use alloy_primitives::keccak256;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum BscPqScheme {
    MlDsa44,
    SlhDsaSha2_128s,
}

impl BscPqScheme {
    /// Algorithm id in PQAccount.sol.
    pub fn algorithm_id(self) -> u8 {
        match self {
            Self::MlDsa44 => 0,
            Self::SlhDsaSha2_128s => 1,
        }
    }

    pub fn pq_scheme(self) -> PqScheme {
        match self {
            Self::MlDsa44 => PqScheme::MlDsa44,
            Self::SlhDsaSha2_128s => PqScheme::SlhDsaSha2_128s,
        }
    }

    pub fn public_key_len(self) -> usize {
        match self {
            Self::MlDsa44 => ML_DSA_44_PUBLIC_KEY_LEN,
            Self::SlhDsaSha2_128s => SLH_DSA_128S_PUBLIC_KEY_LEN,
        }
    }

    pub fn signature_len(self) -> usize {
        match self {
            Self::MlDsa44 => ML_DSA_44_SIGNATURE_LEN,
            Self::SlhDsaSha2_128s => SLH_DSA_128S_SIGNATURE_LEN,
        }
    }

    /// Size of `userOp.signature` (`publicKey || signature`). SLH-DSA (7,888 B) exceeds some
    /// bundlers' default limits; check before sending.
    pub fn user_op_signature_len(self) -> usize {
        self.public_key_len() + self.signature_len()
    }
}

#[derive(Debug)]
enum OwnerKey {
    MlDsa44(MlDsa44KeyPair),
    Slh(SlhDsaKeyPair),
}

/// The post-quantum owner of a PQAccount.
#[derive(Debug)]
pub struct BscPqOwner {
    scheme: BscPqScheme,
    key: OwnerKey,
    deterministic: bool,
}

impl BscPqOwner {
    /// Same key as the TypeScript SDK's `bscPqOwner(scheme, masterSeed)`.
    pub fn from_master_seed(scheme: BscPqScheme, master_seed: &[u8; 32]) -> Result<Self, Error> {
        let key = match scheme {
            BscPqScheme::MlDsa44 => OwnerKey::MlDsa44(MlDsa44KeyPair::from_master_seed(master_seed)),
            BscPqScheme::SlhDsaSha2_128s => {
                OwnerKey::Slh(SlhDsaKeyPair::from_master_seed(PqScheme::SlhDsaSha2_128s, master_seed)?)
            }
        };
        Ok(Self { scheme, key, deterministic: false })
    }

    /// Sign deterministically instead of hedged. For reproducible test vectors; hedged is the default.
    pub fn deterministic(mut self) -> Self {
        self.deterministic = true;
        self
    }

    pub fn scheme(&self) -> BscPqScheme {
        self.scheme
    }

    pub fn public_key(&self) -> &[u8] {
        match &self.key {
            OwnerKey::MlDsa44(k) => &k.public_key,
            OwnerKey::Slh(k) => &k.public_key,
        }
    }

    /// Constructor argument for PQAccount / PQAccountFactory: `keccak256(publicKey)`.
    pub fn owner_key_hash(&self) -> B256 {
        keccak256(self.public_key())
    }

    /// `publicKey || signature`, ready for `userOp.signature`.
    pub fn sign_user_op_hash(&self, user_op_hash: &B256) -> Result<Vec<u8>, Error> {
        let digest = &user_op_hash.0;
        let sig = match (&self.key, self.deterministic) {
            (OwnerKey::MlDsa44(k), false) => k.sign(digest)?,
            (OwnerKey::MlDsa44(k), true) => k.sign_deterministic(digest)?,
            (OwnerKey::Slh(k), false) => k.sign(digest)?,
            (OwnerKey::Slh(k), true) => k.sign_deterministic(digest)?,
        };
        Ok([self.public_key(), &sig].concat())
    }
}

/// Hash the operation for EntryPoint v0.8 and set its signature. Returns the hash and the signed operation.
pub fn sign_user_operation_pq(
    op: &UserOperation,
    owner: &BscPqOwner,
    entry_point: Address,
    chain_id: u64,
) -> Result<(B256, UserOperation), Error> {
    let hash = user_op_hash_v08(op, entry_point, chain_id);
    let signature = Bytes::from(owner.sign_user_op_hash(&hash)?);
    Ok((hash, UserOperation { signature, ..op.clone() }))
}

/// Same checks as `PQAccount._verify`, done locally: length, owner hash, signature.
pub fn verify_pq_user_op_signature(
    scheme: BscPqScheme,
    signature: &[u8],
    user_op_hash: &B256,
    owner_key_hash: &B256,
) -> bool {
    if signature.len() != scheme.user_op_signature_len() {
        return false;
    }
    let (pk, sig) = signature.split_at(scheme.public_key_len());
    if keccak256(pk) != *owner_key_hash {
        return false;
    }
    match scheme {
        BscPqScheme::MlDsa44 => ml_dsa_44_verify(pk, &user_op_hash.0, sig),
        BscPqScheme::SlhDsaSha2_128s => slh_dsa_verify(PqScheme::SlhDsaSha2_128s, pk, &user_op_hash.0, sig),
    }
}

/// BEP-736 precompile `eth_call` data for a `publicKey || signature` user-op signature:
/// `publicKey || userOpHash || signature`.
pub fn precompile_input(scheme: BscPqScheme, signature: &[u8], user_op_hash: &B256) -> Result<Vec<u8>, Error> {
    if signature.len() != scheme.user_op_signature_len() {
        return Err(Error::Pq(format!(
            "user-op signature must be {} bytes, got {}",
            scheme.user_op_signature_len(),
            signature.len()
        )));
    }
    let (pk, sig) = signature.split_at(scheme.public_key_len());
    Ok(encode_precompile_input(pk, &user_op_hash.0, sig))
}

/// Ask the chain's BEP-736 precompile to verify (`eth_call`). Candidate addresses come from the
/// profile (or `address`), never hardcoded; the first that answers a 32-byte 1 wins.
pub fn verify_via_precompile(
    profile: &crate::profiles::NetworkProfile,
    scheme: BscPqScheme,
    signature: &[u8],
    user_op_hash: &B256,
    rpc_url: Option<&str>,
    address: Option<Address>,
) -> Result<bool, Error> {
    use crate::rpc::{rpc_call, to_hex};
    let url = rpc_url
        .or(profile.rpc_urls.first().map(String::as_str))
        .ok_or_else(|| Error::Profile(format!("no RPC for {}", profile.id)))?;
    let candidates: Vec<String> = match address {
        Some(a) => vec![a.to_string()],
        None => profile
            .pq_precompiles
            .as_ref()
            .map(|p| match scheme {
                BscPqScheme::MlDsa44 => p.mldsa44.clone(),
                BscPqScheme::SlhDsaSha2_128s => p.slhdsa_sha2_128s.clone(),
            })
            .unwrap_or_default(),
    };
    if candidates.is_empty() {
        return Err(Error::Profile(format!(
            "{} has no {} precompile configured",
            profile.id,
            scheme.pq_scheme().name()
        )));
    }
    let input = to_hex(precompile_input(scheme, signature, user_op_hash)?);
    Ok(candidates.iter().any(|to| {
        rpc_call::<String>(url, "eth_call", serde_json::json!([{ "to": to, "data": input }, "latest"]))
            .is_ok_and(|out| crate::probe::precompile_true(&out))
    }))
}
