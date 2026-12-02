// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity 0.8.33;

import {OphisOtcEscrow} from "../src/OphisOtcEscrow.sol";
import {IOphisOtcEscrow} from "../src/interfaces/IOphisOtcEscrow.sol";

function reviewedTerms(OphisOtcEscrow desk, uint256 id) view returns (bytes32) {
    IOphisOtcEscrow.Order memory order = desk.getOrder(id);
    return keccak256(
        abi.encode(
            block.chainid, address(desk), id, order.maker, order.tokenA, order.amountA, order.tokenB, order.amountB
        )
    );
}
