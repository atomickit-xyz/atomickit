//! One interface for every signing backend. Port of `packages/sdk/src/signer.ts`.
//! The transaction builder hands over a 32-byte digest; the signer never sees the transaction.

use crate::secp::Secp256k1Key;
use crate::{Address, Error, B256};

pub trait DigestSigner {
    /// secp256k1, ml-dsa-44, slh-dsa-sha2-128s, ...
    fn scheme(&self) -> &'static str;
    fn public_key(&self) -> Vec<u8>;
    /// EVM address, when the scheme maps to one today.
    fn address(&self) -> Option<Address> {
        None
    }
    fn sign_digest(&self, digest: &B256) -> Result<Vec<u8>, Error>;
}

impl DigestSigner for Secp256k1Key {
    fn scheme(&self) -> &'static str {
        "secp256k1"
    }

    /// Uncompressed public key (65 bytes, 0x04 prefix), as viem's `account.publicKey`.
    fn public_key(&self) -> Vec<u8> {
        self.uncompressed_public_key().to_vec()
    }

    fn address(&self) -> Option<Address> {
        Some(Secp256k1Key::address(self))
    }

    fn sign_digest(&self, digest: &B256) -> Result<Vec<u8>, Error> {
        Ok(self.sign_hash(digest)?.to_vec())
    }
}

#[cfg(feature = "pq")]
pub use pq_signers::*;

#[cfg(feature = "pq")]
mod pq_signers {
    use super::*;
    use crate::pq::{ml_dsa_44_verify, slh_dsa_verify, MlDsa44KeyPair, PqScheme, SlhDsaKeyPair};

    /// ML-DSA-44 (FIPS 204) signer from a 32-byte master seed. The default PQ backend.
    impl DigestSigner for MlDsa44KeyPair {
        fn scheme(&self) -> &'static str {
            "ml-dsa-44"
        }
        fn public_key(&self) -> Vec<u8> {
            self.public_key.clone()
        }
        fn sign_digest(&self, digest: &B256) -> Result<Vec<u8>, Error> {
            self.sign(&digest.0)
        }
    }

    /// SLH-DSA signer (7,856-byte signatures: opt in only).
    impl DigestSigner for SlhDsaKeyPair {
        fn scheme(&self) -> &'static str {
            self.scheme().name()
        }
        fn public_key(&self) -> Vec<u8> {
            self.public_key.clone()
        }
        fn sign_digest(&self, digest: &B256) -> Result<Vec<u8>, Error> {
            self.sign(&digest.0)
        }
    }

    pub fn mldsa44_signer(master_seed: &[u8; 32]) -> MlDsa44KeyPair {
        MlDsa44KeyPair::from_master_seed(master_seed)
    }

    pub fn slhdsa_signer(master_seed: &[u8; 32]) -> Result<SlhDsaKeyPair, Error> {
        SlhDsaKeyPair::from_master_seed(PqScheme::SlhDsaSha2_128s, master_seed)
    }

    /// Verify a signature made by any of the PQ signers.
    pub fn pq_verify(scheme: PqScheme, public_key: &[u8], digest: &B256, sig: &[u8]) -> bool {
        match scheme {
            PqScheme::MlDsa44 => ml_dsa_44_verify(public_key, &digest.0, sig),
            s => slh_dsa_verify(s, public_key, &digest.0, sig),
        }
    }
}

/// New L1 native PQ signing ("opt in, keep your address"). Refused until BNB publishes the
/// scheme, key registration and encoding. See `pq_account` for the unverified candidate.
pub fn newl1_pq_signer(_master_seed: &[u8; 32]) -> Result<Box<dyn DigestSigner>, Error> {
    Err(Error::Refused(
        "newl1-pq: New L1 PQ format is unpublished as of Dec 11, 2026. Use mldsa44_signer for BSC BEP-736 flows."
            .into(),
    ))
}

/// Public ID stored in a keystore: the address for secp256k1, the public key hex for PQ schemes.
pub fn public_id_for(scheme: &str, secret: &[u8; 32]) -> Result<String, Error> {
    match scheme {
        "secp256k1" => Ok(Secp256k1Key::from_slice(secret)?.address().to_checksum(None)),
        #[cfg(feature = "pq")]
        "ml-dsa-44" => Ok(crate::rpc::to_hex(&crate::pq::MlDsa44KeyPair::from_master_seed(secret).public_key)),
        #[cfg(feature = "pq")]
        "slh-dsa-sha2-128s" | "slh-dsa-shake-128s" => {
            let s = if scheme == "slh-dsa-sha2-128s" {
                crate::pq::PqScheme::SlhDsaSha2_128s
            } else {
                crate::pq::PqScheme::SlhDsaShake128s
            };
            Ok(crate::rpc::to_hex(&crate::pq::SlhDsaKeyPair::from_master_seed(s, secret)?.public_key))
        }
        other => Err(Error::Keystore(format!("unsupported scheme {other}"))),
    }
}
