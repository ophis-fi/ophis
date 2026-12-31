import { Connector } from '@web3-react/types'

import { ConnectionType } from '../../api/types'

test.each([
  { trading: false, local: false },
  { trading: false, local: true },
  { trading: true, local: false },
])('gates HyperEVM wallet switching separately from local reads %o', ({ trading, local }) => {
  jest.isolateModules(() => {
    let type = ConnectionType.NETWORK
    jest.doMock('./getWeb3ReactConnection', () => ({ getWeb3ReactConnection: () => ({ type }) }))
    jest.doMock('@cowprotocol/common-const', () => ({
      ARC_ENABLED_CHAIN_IDS: [],
      HYPEREVM_CHAIN_ID: 999,
      HYPEREVM_LOCAL: local,
      HYPEREVM_TRADING: trading,
    }))
    const { isChainAllowed } = require('./isChainAllowed') as typeof import('./isChainAllowed')
    const connector = {} as Connector
    expect(isChainAllowed(connector, 999)).toBe(trading || local)
    for (type of [ConnectionType.WALLET_CONNECT_V2, ConnectionType.INJECTED]) {
      expect(isChainAllowed(connector, 999)).toBe(trading)
    }
  })
})

test.each([false, true])('permits Arc wallet switching only when the local flag enables it: %s', (enabled) => {
  jest.isolateModules(() => {
    jest.doMock('./getWeb3ReactConnection', () => ({
      getWeb3ReactConnection: () => ({ type: ConnectionType.INJECTED }),
    }))
    jest.doMock('@cowprotocol/common-const', () => ({ ARC_ENABLED_CHAIN_IDS: enabled ? [5042] : [] }))
    const { isChainAllowed } = require('./isChainAllowed') as typeof import('./isChainAllowed')
    const connector = {} as Connector
    expect(isChainAllowed(connector, 5042)).toBe(enabled)
    expect(isChainAllowed(connector, 8453)).toBe(true)
    expect(isChainAllowed(connector, 123456789)).toBe(false)
  })
})
