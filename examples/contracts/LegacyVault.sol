// SPDX-License-Identifier: MIT
// Deliberately PQ-unready example for `atomickit scan examples/`.
pragma solidity ^0.8.20;

contract LegacyVault {
    mapping(address => uint256) public nonces;

    function withdrawWithSig(uint256 amount, bytes calldata signature) external {
        require(signature.length == 65, "sig length");
        require(tx.origin == msg.sender, "EOA only");
        bytes32 h = keccak256(abi.encode(msg.sender, amount, nonces[msg.sender]++));
        (bytes32 r, bytes32 s, uint8 v) = abi.decode(signature, (bytes32, bytes32, uint8));
        require(ecrecover(h, v, r, s) == msg.sender, "bad sig");
        payable(msg.sender).transfer(amount);
    }
}
