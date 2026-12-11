//! ERC-4337 EntryPoint v0.8 UserOperation hash (EIP-712), matching viem's
//! `getUserOperationHash({ entryPointVersion: "0.8" })`.
//!
//! Not covered: EIP-7702 `initCode` (factory `0x7702`) and v0.9 paymaster signatures.

use crate::{Address, Bytes, B256, U256};
use alloy_primitives::keccak256;

/// EntryPoint v0.8 canonical address.
pub const ENTRY_POINT_V08: Address = alloy_primitives::address!("4337084D9E255Ff0702461CF8895CE9E3b5Ff108");

const PACKED_USER_OPERATION_TYPE: &[u8] = b"PackedUserOperation(address sender,uint256 nonce,bytes initCode,bytes callData,bytes32 accountGasLimits,uint256 preVerificationGas,bytes32 gasFees,bytes paymasterAndData)";
const EIP712_DOMAIN_TYPE: &[u8] = b"EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)";

/// An unpacked v0.7/v0.8 UserOperation, field names as in viem.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct UserOperation {
    pub sender: Address,
    pub nonce: U256,
    pub factory: Option<Address>,
    pub factory_data: Bytes,
    pub call_data: Bytes,
    pub call_gas_limit: u128,
    pub verification_gas_limit: u128,
    pub pre_verification_gas: U256,
    pub max_fee_per_gas: u128,
    pub max_priority_fee_per_gas: u128,
    pub paymaster: Option<Address>,
    pub paymaster_verification_gas_limit: u128,
    pub paymaster_post_op_gas_limit: u128,
    pub paymaster_data: Bytes,
    pub signature: Bytes,
}

fn pack128(hi: u128, lo: u128) -> B256 {
    let mut out = [0u8; 32];
    out[..16].copy_from_slice(&hi.to_be_bytes());
    out[16..].copy_from_slice(&lo.to_be_bytes());
    B256::from(out)
}

impl UserOperation {
    /// `factory || factoryData`, or empty.
    pub fn init_code(&self) -> Vec<u8> {
        self.factory.map_or_else(Vec::new, |f| [f.as_slice(), &self.factory_data].concat())
    }

    /// `verificationGasLimit (16 B) || callGasLimit (16 B)`.
    pub fn account_gas_limits(&self) -> B256 {
        pack128(self.verification_gas_limit, self.call_gas_limit)
    }

    /// `maxPriorityFeePerGas (16 B) || maxFeePerGas (16 B)`.
    pub fn gas_fees(&self) -> B256 {
        pack128(self.max_priority_fee_per_gas, self.max_fee_per_gas)
    }

    /// `paymaster || verificationGasLimit (16 B) || postOpGasLimit (16 B) || paymasterData`, or empty.
    pub fn paymaster_and_data(&self) -> Vec<u8> {
        self.paymaster.map_or_else(Vec::new, |p| {
            [
                p.as_slice(),
                &self.paymaster_verification_gas_limit.to_be_bytes(),
                &self.paymaster_post_op_gas_limit.to_be_bytes(),
                &self.paymaster_data,
            ]
            .concat()
        })
    }
}

fn word_address(a: Address) -> [u8; 32] {
    let mut out = [0u8; 32];
    out[12..].copy_from_slice(a.as_slice());
    out
}

/// EIP-712 domain separator: `{ name: "ERC4337", version: "1", chainId, verifyingContract: entryPoint }`.
pub fn domain_separator(entry_point: Address, chain_id: u64) -> B256 {
    keccak256(
        [
            keccak256(EIP712_DOMAIN_TYPE).as_slice(),
            keccak256(b"ERC4337").as_slice(),
            keccak256(b"1").as_slice(),
            &U256::from(chain_id).to_be_bytes::<32>(),
            &word_address(entry_point),
        ]
        .concat(),
    )
}

/// EntryPoint v0.8 userOpHash. The signature is not part of the hash.
pub fn user_op_hash_v08(op: &UserOperation, entry_point: Address, chain_id: u64) -> B256 {
    let struct_hash = keccak256(
        [
            keccak256(PACKED_USER_OPERATION_TYPE).as_slice(),
            &word_address(op.sender),
            &op.nonce.to_be_bytes::<32>(),
            keccak256(op.init_code()).as_slice(),
            keccak256(&op.call_data).as_slice(),
            op.account_gas_limits().as_slice(),
            &op.pre_verification_gas.to_be_bytes::<32>(),
            op.gas_fees().as_slice(),
            keccak256(op.paymaster_and_data()).as_slice(),
        ]
        .concat(),
    );
    keccak256([&[0x19, 0x01][..], domain_separator(entry_point, chain_id).as_slice(), struct_hash.as_slice()].concat())
}
