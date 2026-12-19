import { bech32 } from 'bech32'

import { coin, route, owner, recipient } from './bitcoin.test-utils'
import { coinId, coins, destinationValid, estimateBitcoin, pairFor, routeBridge } from './bitcoinRates.service'

const pair = {
  source: coin.chain,
  target: 'Bitcoin' as const,
  min_sats: 10000,
  max_sats: 20000000,
  network_fee_sats: 200,
  fee_percentage: 0.005,
}

it('keeps mainnet addresses, Lightning invoices and EVM recipients distinct', () => {
  expect(destinationValid(route, recipient)).toBe(true)
  expect(destinationValid({ ...route, rail: 'Lightning' }, recipient)).toBe(false)
  expect(destinationValid(route, owner)).toBe(false)
  expect(destinationValid({ ...route, sellBtc: true }, owner)).toBe(true)
  expect(destinationValid({ ...route, sellBtc: true }, '0x0000000000000000000000000000000000000000')).toBe(false)
})
it('maps bridged assets by chain and token and keeps LayerZero payouts one way', () => {
  const base = coins.find((c) => c.chain === '8453' && c.symbol === 'USDC')
  const layerZero = coins.find((c) => c.bridge === 'LayerZero')
  if (!base || !layerZero) throw Error('Missing bridged coins')
  expect(coinId(base)).not.toBe(coinId(coin))
  expect(routeBridge({ ...route, coin: base })).toBe('CCTP')
  expect(pairFor({ ...route, coin: base }, [pair])).toBe(pair)
  expect(pairFor({ ...route, coin: layerZero }, [pair])).toBeUndefined()
})
it('validates net amounts and pair bounds before returning a quote', async () => {
  const q = {
    net_source_amount: '50000000',
    net_target_amount: '99700',
    network_fee: 120,
    protocol_fee: 180,
    gasless_network_fee: 0,
  }
  const getQuote = jest.fn().mockResolvedValue(q)
  const catalog = { client: { getQuote }, pairs: [pair] } as unknown as Parameters<typeof estimateBitcoin>[0]
  expect((await estimateBitcoin(catalog, route, 50000000n)).quote).toBe(q)
  expect(getQuote).toHaveBeenCalledWith(
    expect.objectContaining({ sourceAmount: 50000000n, targetChain: 'Bitcoin', sourceToken: coin.tokenId }),
  )
  for (const invalid of [
    { net_target_amount: '100' },
    { net_source_amount: '50000001' },
    { network_fee: -1 },
    { net_target_amount: 'Infinity' },
  ]) {
    getQuote.mockResolvedValueOnce({ ...q, ...invalid })
    await expect(estimateBitcoin(catalog, route, 50000000n)).rejects.toThrow()
  }
})

it('checks invoice expiration and keeps the on-chain recipient out of the invoice flow', async () => {
  const invoiceRoute = { ...route, rail: 'Lightning' as const }
  const now = Math.floor(Date.now() / 1000)
  const bolt = (timestamp: number): string =>
    bech32.encode(
      'lnbc1m',
      [...Array.from({ length: 7 }, (_, i) => Math.floor(timestamp / 32 ** (6 - i)) % 32), ...Array(104).fill(0)],
      7000,
    )
  expect(destinationValid(invoiceRoute, bolt(now - 4000))).toBe(false)
  expect(destinationValid(invoiceRoute, bolt(now))).toBe(true)
  const getQuote = jest.fn().mockResolvedValue({
    net_source_amount: '50000000',
    net_target_amount: '100000',
    network_fee: 10,
    gasless_network_fee: 0,
    protocol_fee: 30,
  })
  const catalog = { client: { getQuote }, pairs: [{ ...pair, target: 'Lightning' }] } as unknown as Parameters<
    typeof estimateBitcoin
  >[0]
  await expect(estimateBitcoin(catalog, invoiceRoute, 49000000n, bolt(now))).rejects.toThrow()
  expect(getQuote).toHaveBeenCalledWith(expect.objectContaining({ targetAmount: 100000n }))
})
