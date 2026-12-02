// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity 0.8.33;

import {Script} from "forge-std/Script.sol";
import {OphisOtcEscrow} from "../src/OphisOtcEscrow.sol";

/// @notice Ethereum mainnet release. Foundry simulates unless explicitly asked to broadcast.
contract DeployOphisOtcEscrow is Script {
    address internal constant WETH = 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2;
    address internal constant FEE_SAFE = 0x858f0F5eE954846D47155F5203c04aF1819eCeF8;

    function run() external returns (OphisOtcEscrow escrow) {
        require(block.chainid == 1, "Ethereum mainnet required");
        vm.broadcast();
        escrow = new OphisOtcEscrow(WETH, FEE_SAFE);
    }
}
