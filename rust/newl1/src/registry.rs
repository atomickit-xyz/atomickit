//! Signed profile registries: an EIP-191 personal signature over the canonical JSON.
//! Port of `packages/sdk/src/registry.ts`.

use crate::profiles::{
    builtin_profiles, merge_registry, registry_signing_payload, NetworkProfile, RegistryFile, RegistrySignature,
};
use crate::rpc::to_hex;
use crate::secp::{hash_message, recover_message_address, Secp256k1Key};
use crate::{Address, Error, B256};
use alloy_primitives::hex;
use std::str::FromStr;

/// Sign a registry. Same signature as the TypeScript `signRegistry` (deterministic RFC 6979).
pub fn sign_registry(r: &RegistryFile, key: &Secp256k1Key) -> Result<RegistryFile, Error> {
    let sig = key.sign_message(registry_signing_payload(r).as_bytes())?;
    Ok(RegistryFile {
        signature: Some(RegistrySignature { signer: key.address().to_checksum(None), sig: to_hex(sig) }),
        ..r.clone()
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RegistryTrust {
    Ok { signer: Address },
    Rejected { reason: String },
}

/// Verify the registry signature against trusted signer addresses.
pub fn verify_registry(r: &RegistryFile, trusted: &[Address]) -> RegistryTrust {
    let reject = |reason: String| RegistryTrust::Rejected { reason };
    let Some(sig) = &r.signature else {
        return reject("registry is not signed".into());
    };
    let signer = match hex::decode(&sig.sig)
        .map_err(|_| ())
        .and_then(|b| recover_message_address(registry_signing_payload(r).as_bytes(), &b).map_err(|_| ()))
    {
        Ok(a) => a,
        Err(()) => return reject("malformed signature".into()),
    };
    if Address::from_str(&sig.signer).ok() != Some(signer) {
        return reject("signature does not match the declared signer".into());
    }
    if !trusted.contains(&signer) {
        return reject(format!("signer {} is not trusted", signer.to_checksum(None)));
    }
    RegistryTrust::Ok { signer }
}

/// Merge a registry over the built-ins. With `trusted`, an unsigned or untrusted registry is
/// rejected; without, the caller accepts it as-is (local files).
pub fn apply_registry(r: &RegistryFile, trusted: Option<&[Address]>) -> Result<Vec<NetworkProfile>, Error> {
    if let Some(t) = trusted {
        if let RegistryTrust::Rejected { reason } = verify_registry(r, t) {
            return Err(Error::Refused(format!("registry rejected: {reason}")));
        }
    }
    merge_registry(&r.profiles, builtin_profiles())
}

/// EIP-191 hash of the signing payload (TypeScript `registryHash`).
pub fn registry_hash(r: &RegistryFile) -> B256 {
    hash_message(registry_signing_payload(r).as_bytes())
}
