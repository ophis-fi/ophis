import { ARC_ENABLED } from '@cowprotocol/common-const'

export const CCTP_ENABLED = ARC_ENABLED && process.env.REACT_APP_CCTP_ENABLED === 'true'
// Paxos PATH shares the direct wallet-bridge surface (network list, token
// discovery, swap-box card) that CCTP_ENABLED gates, so it cannot be on alone.
export const PAXOS_PATH_ENABLED = CCTP_ENABLED && process.env.REACT_APP_PAXOS_PATH_ENABLED === 'true'

export const TENET_ENABLED = CCTP_ENABLED && process.env.REACT_APP_TENET_ENABLED === 'true'

export const ordersTableFeatures = {
  // Temporary hide estimated execution price because it requires rework and retest
  DISPLAY_EST_EXECUTION_PRICE: false,
  DISPLAY_EXECUTION_TIME: false,
}
