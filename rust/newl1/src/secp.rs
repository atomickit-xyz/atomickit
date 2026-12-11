//! secp256k1 signing in the 65-byte `r || s || yParity` form New L1 expects.
//! Signatures are deterministic (RFC 6979) and low-S, so they match viem byte for byte.

use crate::Error;
use alloy_primitives::{keccak256, Address, B256};
use k256::ecdsa::{RecoveryId, Signature, SigningKey, VerifyingKey};

/// A secp256k1 private key. `Debug` does not print the key.
#[derive(Clone)]
pub struct Secp256k1Key(SigningKey);

impl std::fmt::Debug for Secp256k1Key {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Secp256k1Key({})", self.address())
    }
}

fn address_of(vk: &VerifyingKey) -> Address {
    let point = vk.to_encoded_point(false);
    Address::from_slice(&keccak256(&point.as_bytes()[1..])[12..])
}

impl Secp256k1Key {
    pub fn from_slice(bytes: &[u8]) -> Result<Self, Error> {
        SigningKey::from_slice(bytes).map(Self).map_err(|e| Error::Signing(e.to_string()))
    }

    pub fn address(&self) -> Address {
        address_of(self.0.verifying_key())
    }

    /// Sign a 32-byte hash: `r || s || yParity`.
    pub fn sign_hash(&self, hash: &B256) -> Result<[u8; 65], Error> {
        let (sig, recid) =
            self.0.sign_prehash_recoverable(hash.as_slice()).map_err(|e| Error::Signing(e.to_string()))?;
        let mut out = [0u8; 65];
        out[..64].copy_from_slice(&sig.to_bytes());
        out[64] = recid.to_byte();
        Ok(out)
    }
}

/// Recover the signer's address from a 65-byte `r || s || yParity` signature.
pub fn recover_address(hash: &B256, sig: &[u8]) -> Result<Address, Error> {
    if sig.len() != 65 {
        return Err(Error::Signing(format!("signature must be 65 bytes, got {}", sig.len())));
    }
    let signature = Signature::from_slice(&sig[..64]).map_err(|e| Error::Signing(e.to_string()))?;
    let recid = RecoveryId::from_byte(sig[64]).ok_or_else(|| Error::Signing(format!("bad recovery id {}", sig[64])))?;
    let vk = VerifyingKey::recover_from_prehash(hash.as_slice(), &signature, recid)
        .map_err(|e| Error::Signing(e.to_string()))?;
    Ok(address_of(&vk))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sign_and_recover() {
        let key = Secp256k1Key::from_slice(&[0x11; 32]).unwrap();
        // Same address viem derives from 0x11..11 (tests/vectors/codec.json).
        assert_eq!(key.address().to_string(), "0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A");
        let hash = keccak256(b"newl1");
        let sig = key.sign_hash(&hash).unwrap();
        assert_eq!(recover_address(&hash, &sig).unwrap(), key.address());
        assert!(sig[64] <= 1);
    }
}
