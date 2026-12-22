import { OrderKind } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { TENET_NETWORKS, tenetPairs, tenetBuyTokens, tenetChains } from 'entities/tenet'

import { pairFor } from './tenetRoute.utils'

let mockEnabled = true
let mockEmbedded = false
let mockWidget = false
jest.mock('common/constants/featureFlags', () => ({
  get TENET_ENABLED() {
    return mockEnabled
  },
}))
jest.mock('@cowprotocol/common-utils', () => ({
  ...jest.requireActual('@cowprotocol/common-utils'),
  isIframe: () => mockEmbedded,
  isInjectedWidget: () => mockWidget,
}))
const [arb, , eth] = TENET_NETWORKS
const amount = 1000000n
it('discovers 74 directed routes and distinguishes the asset from other tokens', () => {
  const pairs = TENET_NETWORKS.flatMap((a) => TENET_NETWORKS.flatMap((b) => tenetPairs(a.chainId, b.chainId)))
  expect(pairs).toHaveLength(74)
  const input = new Token(42161, arb.USDT0.token, 6)
  const [output] = tenetBuyTokens({ sellChainId: 42161, buyChainId: 137, sellTokenAddress: input.address })
  expect(output.logoURI).toBe('/logos/token-usdt0.png')
  expect(tenetBuyTokens({ sellChainId: 42161, buyChainId: 1, sellTokenAddress: input.address })[0].logoURI).toBe(
    '/logos/token-usdt.png',
  )
  const selection = {
    input,
    output,
    enabled: true,
    amount: CurrencyAmount.fromRawAmount(input, amount.toString()),
    recipient: null,
    recipientAddress: null,
    orderKind: OrderKind.SELL,
  }
  expect(pairFor(selection)).toMatchObject({ asset: 'USDT0', swap: false })
  expect(pairFor({ ...selection, input: new Token(42161, arb.XAUT0.token, 6) })).toMatchObject({ swap: true })
  expect(pairFor({ ...selection, orderKind: OrderKind.BUY })).toBeUndefined()
  expect(tenetPairs(10, 137, '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58')).toEqual([])
  expect(tenetPairs(1, 43114, eth.USAT.token)).toContainEqual({
    source: 1,
    destination: 43114,
    asset: 'USAT',
    swap: false,
  })
})

it('offers shared assets in configured widgets and standalone, excluding other frames', () => {
  expect(tenetChains()).toHaveLength(8)
  expect(tenetPairs(1, 1)).toEqual([])
  expect(tenetPairs(1, 999)).toEqual([])
  expect(tenetPairs(10, 56)).toEqual([])
  expect(tenetBuyTokens({ sellChainId: 137, buyChainId: 10 })).toMatchObject([{ symbol: 'USDT0', decimals: 6 }])
  mockEmbedded = true
  expect(tenetPairs(1, 137)).toEqual([])
  mockWidget = true
  expect(tenetPairs(1, 137)).toContainEqual({ source: 1, destination: 137, asset: 'USDT0', swap: false })
  mockWidget = false
  mockEmbedded = false
  mockEnabled = false
  expect(tenetChains()).toEqual([])
  expect(tenetBuyTokens({ sellChainId: 1, buyChainId: 137 })).toEqual([])
  mockEnabled = true
})
