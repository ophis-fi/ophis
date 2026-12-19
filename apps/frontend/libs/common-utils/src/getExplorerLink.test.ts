import { AdditionalTargetChainId } from '@cowprotocol/cow-sdk'

import { ExplorerDataType, getExplorerLink } from './getExplorerLink'

describe('#getExplorerLink', () => {
  it('correct for tx', () => {
    expect(getExplorerLink(1, 'abc', ExplorerDataType.TRANSACTION)).toEqual('https://explorer.ophis.fi/tx/abc')
  })
  it('correct for token', () => {
    expect(getExplorerLink(1, 'abc', ExplorerDataType.TOKEN)).toEqual('https://explorer.ophis.fi/address/abc')
  })
  it('correct for address', () => {
    expect(getExplorerLink(1, 'abc', ExplorerDataType.ADDRESS)).toEqual('https://explorer.ophis.fi/address/abc')
  })
  it('uses mempool.space for Bitcoin recipients and destination transactions', () => {
    const chain = AdditionalTargetChainId.BITCOIN
    const address = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'
    const tx = '4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b'

    expect(getExplorerLink(chain, address, ExplorerDataType.ADDRESS)).toBe(`https://mempool.space/address/${address}`)
    expect(getExplorerLink(chain, tx, ExplorerDataType.TRANSACTION)).toBe(`https://mempool.space/tx/${tx}`)
  })
  it('unrecognized chain id defaults to mainnet', () => {
    expect(getExplorerLink(2, 'abc', ExplorerDataType.ADDRESS)).toEqual('https://explorer.ophis.fi/address/abc')
  })
})
