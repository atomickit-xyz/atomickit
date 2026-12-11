//! Post-quantum keys. Port of `packages/sdk/src/pq.ts`.
//!
//! Seed derivation is always available. ML-DSA-44 keygen, signing and verification need
//! the `pq` feature (on by default). SLH-DSA signing is not ported yet.

use crate::Error;
use hkdf::Hkdf;
use sha2::Sha256;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum PqScheme {
    /// FIPS 204. BSC BEP-736 precompile.
    MlDsa44,
    /// FIPS 205. BSC BEP-736 precompile.
    SlhDsaSha2_128s,
    /// FIPS 205. Tempo signature type 0x06, our New L1 candidate.
    SlhDsaShake128s,
}

impl PqScheme {
    /// Name used in the derivation label and the TypeScript SDK.
    pub fn name(self) -> &'static str {
        match self {
            Self::MlDsa44 => "ml-dsa-44",
            Self::SlhDsaSha2_128s => "slh-dsa-sha2-128s",
            Self::SlhDsaShake128s => "slh-dsa-shake-128s",
        }
    }

    /// Keygen seed length: 32 bytes for ML-DSA (xi), 3n = 48 bytes for SLH-DSA-128s.
    pub fn seed_len(self) -> usize {
        match self {
            Self::MlDsa44 => 32,
            Self::SlhDsaSha2_128s | Self::SlhDsaShake128s => 48,
        }
    }
}

/// Derive the per-scheme keygen seed from one 32-byte master seed:
/// HKDF-SHA256, no salt, info `newl1-sdk/v1/<scheme>`. Changing the label changes every key.
pub fn derive_scheme_seed(master_seed: &[u8; 32], scheme: PqScheme) -> Vec<u8> {
    let info = format!("newl1-sdk/v1/{}", scheme.name());
    let mut out = vec![0u8; scheme.seed_len()];
    Hkdf::<Sha256>::new(None, master_seed)
        .expand(info.as_bytes(), &mut out)
        .expect("seed length is far below the HKDF-SHA256 limit");
    out
}

/// BEP-736 precompile input: `publicKey || message(32 B) || signature`, no padding.
pub fn encode_precompile_input(public_key: &[u8], digest: &[u8; 32], signature: &[u8]) -> Vec<u8> {
    [public_key, digest.as_slice(), signature].concat()
}

#[cfg(feature = "pq")]
pub use ml_dsa::*;

#[cfg(feature = "pq")]
mod ml_dsa {
    use super::*;
    use fips204::ml_dsa_44;
    use fips204::traits::{KeyGen, SerDes, Signer, Verifier};

    pub const ML_DSA_44_PUBLIC_KEY_LEN: usize = ml_dsa_44::PK_LEN;
    pub const ML_DSA_44_SECRET_KEY_LEN: usize = ml_dsa_44::SK_LEN;
    pub const ML_DSA_44_SIGNATURE_LEN: usize = ml_dsa_44::SIG_LEN;

    /// An ML-DSA-44 key pair. `Debug` does not print the secret key.
    pub struct MlDsa44KeyPair {
        pub public_key: Vec<u8>,
        secret_key: Vec<u8>,
    }

    impl std::fmt::Debug for MlDsa44KeyPair {
        fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.debug_struct("MlDsa44KeyPair").field("public_key_len", &self.public_key.len()).finish_non_exhaustive()
        }
    }

    impl MlDsa44KeyPair {
        /// Same keys as the TypeScript SDK's `pqKeygen("ml-dsa-44", masterSeed)`.
        pub fn from_master_seed(master_seed: &[u8; 32]) -> Self {
            let seed: [u8; 32] = derive_scheme_seed(master_seed, PqScheme::MlDsa44).try_into().expect("32-byte seed");
            let (pk, sk) = ml_dsa_44::KG::keygen_from_seed(&seed);
            Self { public_key: pk.into_bytes().to_vec(), secret_key: sk.into_bytes().to_vec() }
        }

        pub fn secret_key(&self) -> &[u8] {
            &self.secret_key
        }

        /// Pure ML-DSA, empty context, hedged (fresh randomness per signature).
        pub fn sign(&self, digest: &[u8; 32]) -> Result<Vec<u8>, Error> {
            Ok(self.private()?.try_sign(digest, &[]).map_err(pq_err)?.to_vec())
        }

        /// Pure ML-DSA, empty context, deterministic (rnd = 0). Matches noble's `extraEntropy: false`.
        pub fn sign_deterministic(&self, digest: &[u8; 32]) -> Result<Vec<u8>, Error> {
            Ok(self.private()?.try_sign_with_seed(&[0u8; 32], digest, &[]).map_err(pq_err)?.to_vec())
        }

        fn private(&self) -> Result<ml_dsa_44::PrivateKey, Error> {
            let bytes: [u8; ML_DSA_44_SECRET_KEY_LEN] =
                self.secret_key.as_slice().try_into().map_err(|_| pq_err("bad secret key length"))?;
            ml_dsa_44::PrivateKey::try_from_bytes(bytes).map_err(pq_err)
        }
    }

    /// Verify a pure ML-DSA-44 signature (empty context) over a 32-byte digest.
    pub fn ml_dsa_44_verify(public_key: &[u8], digest: &[u8; 32], signature: &[u8]) -> bool {
        let (Ok(pk), Ok(sig)) = (
            <[u8; ML_DSA_44_PUBLIC_KEY_LEN]>::try_from(public_key),
            <[u8; ML_DSA_44_SIGNATURE_LEN]>::try_from(signature),
        ) else {
            return false;
        };
        ml_dsa_44::PublicKey::try_from_bytes(pk).is_ok_and(|pk| pk.verify(digest, &sig, &[]))
    }

    fn pq_err(e: &'static str) -> Error {
        Error::Pq(e.to_string())
    }
}
