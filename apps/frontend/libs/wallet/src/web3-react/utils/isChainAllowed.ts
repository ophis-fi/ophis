import { ARC_ENABLED_CHAIN_IDS, HYPEREVM_CHAIN_ID, HYPEREVM_LOCAL, HYPEREVM_TRADING } from '@cowprotocol/common-const'
import { ALL_SUPPORTED_CHAIN_IDS, SupportedChainId } from '@cowprotocol/cow-sdk'
import { Connector } from '@web3-react/types'

import { getWeb3ReactConnection } from './getWeb3ReactConnection'

import { ConnectionType } from '../../api/types'

// Only the read-only network connector may use the local HyperEVM preview.
const OPHIS_ALL_SUPPORTED_CHAIN_IDS: SupportedChainId[] = [
  ...ALL_SUPPORTED_CHAIN_IDS,
  ...ARC_ENABLED_CHAIN_IDS,
  ...(HYPEREVM_TRADING ? [HYPEREVM_CHAIN_ID] : []),
  10 as unknown as SupportedChainId,
  4663 as unknown as SupportedChainId,
]

const allowedChainsByWallet: Record<ConnectionType, SupportedChainId[]> = {
  [ConnectionType.INJECTED]: OPHIS_ALL_SUPPORTED_CHAIN_IDS,
  [ConnectionType.METAMASK]: OPHIS_ALL_SUPPORTED_CHAIN_IDS,
  [ConnectionType.COINBASE_WALLET]: OPHIS_ALL_SUPPORTED_CHAIN_IDS,
  [ConnectionType.WALLET_CONNECT_V2]: OPHIS_ALL_SUPPORTED_CHAIN_IDS,
  [ConnectionType.NETWORK]: HYPEREVM_LOCAL
    ? [...OPHIS_ALL_SUPPORTED_CHAIN_IDS, HYPEREVM_CHAIN_ID]
    : OPHIS_ALL_SUPPORTED_CHAIN_IDS,
  [ConnectionType.GNOSIS_SAFE]: OPHIS_ALL_SUPPORTED_CHAIN_IDS,
  [ConnectionType.TREZOR]: OPHIS_ALL_SUPPORTED_CHAIN_IDS,
}

export function isChainAllowed(connector: Connector, chainId: number): boolean {
  const connection = getWeb3ReactConnection(connector)

  return allowedChainsByWallet[connection.type].includes(chainId)
}
