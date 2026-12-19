import { bech32 } from 'bech32'
import { decodeFunctionData, encodeFunctionData, erc20Abi, maxUint256, padHex, parseAbi } from 'viem'

import {
  bitcoinAction,
  canAct,
  createBitcoinOrder,
  depositFor,
  matchesOrder,
  type BitcoinAction,
} from './bitcoinOrders.service'
import {
  type BitcoinEstimate,
  coinId,
  coins,
  destinationValid,
  estimateBitcoin,
  pairFor,
  routeBridge,
  type BitcoinRoute,
} from './bitcoinRates.service'
import { bitcoinSigner, cappedApproval } from './bitcoinWallet.service'

import type { Instruction, BitcoinVault } from './bitcoinVault.service'
import type { StoredSwap, SwapActions } from '@satora/swap'
import type { WalletClient } from 'viem'

const coin = coins[0]!
const route: BitcoinRoute = { coin, sellBtc: false, rail: 'Bitcoin' }
const recipient = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'
const owner = '0x1111111111111111111111111111111111111111'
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
  const base = coins.find((c) => c.chain === '8453' && c.symbol === 'USDC')!
  expect(coinId(base)).not.toBe(coinId(coin))
  expect(routeBridge({ ...route, coin: base })).toBe('CCTP')
  expect(pairFor({ ...route, coin: base }, [pair])).toBe(pair)
  expect(pairFor({ ...route, coin: coins.find((c) => c.bridge === 'LayerZero')! }, [pair])).toBeUndefined()
})
it('caps an unlimited SDK approval and rejects a substituted spender', () => {
  const data = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [owner, maxUint256] })
  expect(decodeFunctionData({ abi: erc20Abi, data: cappedApproval(data, owner, 123n) }).args).toEqual([owner, 123n])
  expect(() => cappedApproval(data, '0x2222222222222222222222222222222222222222', 123n)).toThrow()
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

jest.mock('@satora/swap', () => ({
  TOKEN_MESSENGER_V2: '0x9999999999999999999999999999999999999999',
  PERMIT2_ADDRESS: '0x1111111111111111111111111111111111111111',
  Asset: {
    USDC_ARBITRUM: { tokenId: '0x3333333333333333333333333333333333333333' },
    USDT_ARBITRUM: { tokenId: '0x4444444444444444444444444444444444444444' },
    USDC_ETHEREUM: { tokenId: '0x5555555555555555555555555555555555555555' },
    USDT_ETHEREUM: { tokenId: '0x6666666666666666666666666666666666666666' },
    BTC_ONCHAIN: { chain: 'Bitcoin', tokenId: 'btc' },
    BTC_LIGHTNING: { chain: 'Lightning', tokenId: 'btc' },
  },
  getCctpBridgeTokens: () => [
    { chain: '8453', symbol: 'USDC', decimals: 6, token_id: '0x7777777777777777777777777777777777777777' },
  ],
  getUsdt0BridgeTokens: () => [
    { chain: '10', symbol: 'USDT', decimals: 6, token_id: '0x8888888888888888888888888888888888888888' },
  ],
  isBridgedTarget: (chain: string) => chain !== '42161',
  invoiceAmountMsat: () => 100000000n,
  invoicePaymentHash: () => 'mock',
}))

const id = '550e8400-e29b-41d4-a716-446655440000'
const terms: Instruction = {
  coin: coinId(coin),
  rail: 'Bitcoin',
  sellBtc: false,
  recipient,
  owner,
  debit: '50000000',
  credit: '100000',
}
const stable = { chain: '42161', token_id: coin.tokenId, decimals: 6 }
const btc = { chain: 'Bitcoin', token_id: 'btc', decimals: 8 }
const order = {
  swapId: id,
  targetAddress: recipient,
  evmFundingTerms: { depositor: owner, coordinator: owner, htlcAddress: owner },
  response: {
    id,
    direction: 'evm_to_bitcoin',
    target_btc_address: recipient,
    network: 'bitcoin',
    evm_chain_id: 42161,
    status: 'pending',
    source_amount: terms.debit,
    target_amount: terms.credit,
    source_token: stable,
    target_token: btc,
  },
} as unknown as StoredSwap
const estimate = {
  route,
  budget: 50000000n,
  at: 0,
  quote: { net_source_amount: terms.debit, net_target_amount: terms.credit },
} as BitcoinEstimate
const wallet = {
  getChainId: async () => 42161,
  getAddresses: async () => [owner],
  extend: () => ({}),
} as unknown as WalletClient
function actions(action: BitcoinAction, confirmed = false): SwapActions {
  return { actions: [{ id: action }], observations: { serverHtlc: confirmed ? 'confirmed' : 'mempool' } } as SwapActions
}
function fixture(): BitcoinVault {
  return {
    restored: false,
    instructions: {},
    persist: jest.fn().mockResolvedValue(undefined),
    client: {
      getSwap: jest.fn(),
      getStoredSwap: async () => order,
      createSwap: jest.fn().mockResolvedValue({ response: order.response }),
      claim: jest.fn().mockResolvedValue({ success: true }),
      fundSwap: jest.fn().mockResolvedValue({ txHash: 'submitted' }),
      refundEvmWithSigner: jest.fn(),
    },
  } as unknown as BitcoinVault
}
it('pins the full swap after creation and refuses changed amounts, chains and recipients', async () => {
  const vault = fixture()
  await createBitcoinOrder(vault, { ...estimate, at: Date.now() }, recipient, owner, wallet)
  expect(vault.instructions[id]).toEqual(terms)
  expect(matchesOrder(order, terms)).toBe(true)
  for (const change of [
    { source_amount: '50000001' },
    { target_amount: '1' },
    { network: 'testnet' },
    { evm_chain_id: 1 },
    { target_btc_address: owner },
    { source_token: { ...stable, token_id: owner } },
  ]) {
    expect(matchesOrder({ ...order, response: { ...order.response, ...change } } as StoredSwap, terms)).toBe(false)
  }
})
it('prevents stale quotes, storage errors, wallet changes and restored keys from creating orders', async () => {
  const vault = fixture()
  await expect(createBitcoinOrder(vault, estimate, recipient, owner, wallet)).rejects.toThrow()
  const fresh = { ...estimate, at: Date.now() }
  await expect(createBitcoinOrder(vault, fresh, recipient, coin.tokenId, wallet)).rejects.toThrow()
  await expect(createBitcoinOrder({ ...vault, restored: true }, fresh, recipient, owner, wallet)).rejects.toThrow()
  await expect(
    createBitcoinOrder(
      {
        ...vault,
        persist: async () => {
          throw Error('Storage full')
        },
      },
      fresh,
      recipient,
      owner,
      wallet,
    ),
  ).rejects.toThrow()
  expect(vault.client.createSwap).not.toHaveBeenCalled()
})
it('gates funding on backup, refuses duplicate funding and enforces a confirmed claim', async () => {
  const vault = fixture()
  vault.instructions[id] = { ...terms }
  expect(canAct('fund', order, terms, actions('fund'))).toBe(false)
  expect(canAct('fund', order, { ...terms, backupSaved: true }, actions('fund'))).toBe(true)
  expect(canAct('fund', order, { ...terms, submitted: 'hash', backupSaved: true }, actions('fund'))).toBe(false)
  await expect(bitcoinAction(vault, id, 'claim', () => actions('claim'))).rejects.toThrow()
  expect(vault.client.claim).not.toHaveBeenCalled()
  await bitcoinAction(vault, id, 'claim', () => actions('claim', true))
  expect(vault.client.claim).toHaveBeenCalledWith(id, { destinationAddress: recipient })
})
it('hides BTC deposit instructions until backup, and after submission or expiry', () => {
  const incoming = { ...terms, recipient: owner, sellBtc: true, debit: terms.credit, credit: terms.debit }
  const response = {
    ...order.response,
    direction: 'bitcoin_to_evm',
    source_token: btc,
    target_token: stable,
    target_evm_address: owner,
    source_amount: incoming.debit,
    target_amount: incoming.credit,
    btc_htlc_address: recipient,
    btc_refund_locktime: Date.now() / 1000 + 86400,
  }
  const deposit = { ...order, targetAddress: owner, response } as StoredSwap
  const ready = { ...incoming, backupSaved: true }
  expect(depositFor(deposit, incoming, actions('fund'))).toBeUndefined()
  expect(depositFor(deposit, ready, actions('fund'))).toBe(recipient)
  expect(depositFor(deposit, { ...ready, submitted: 'sent' }, actions('fund'))).toBeUndefined()
  response.btc_refund_locktime = 0
  expect(depositFor(deposit, ready, actions('fund'))).toBeUndefined()
})
it('refuses blocked refunds and invokes the broadcast path when eligible', async () => {
  const vault = fixture()
  vault.instructions[id] = { ...terms }
  const blocked = actions('refund_unilateral')
  blocked.actions[0]!.blockedBy = { kind: 'timelock_not_expired', message: 'wait' }
  expect(canAct('refund_unilateral', order, terms, blocked)).toBe(false)
  await bitcoinAction(vault, id, 'refund_unilateral', () => actions('refund_unilateral'), wallet)
  expect(vault.client.refundEvmWithSigner).toHaveBeenCalledWith(id, expect.objectContaining({ address: owner }))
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
  const getQuote = jest
    .fn()
    .mockResolvedValue({ ...estimate.quote, network_fee: 10, gasless_network_fee: 0, protocol_fee: 30 })
  const catalog = { client: { getQuote }, pairs: [{ ...pair, target: 'Lightning' }] } as unknown as Parameters<
    typeof estimateBitcoin
  >[0]
  await expect(estimateBitcoin(catalog, invoiceRoute, 49000000n, bolt(now))).rejects.toThrow()
  expect(getQuote).toHaveBeenCalledWith(expect.objectContaining({ targetAmount: 100000n }))
})

it('checks chain, amount and destination for CCTP before requesting a burn', async () => {
  const base = coins.find((c) => c.chain === '8453')!
  const depositor = '0x2222222222222222222222222222222222222222'
  const messenger = '0x9999999999999999999999999999999999999999'
  const sendTransaction = jest.fn().mockResolvedValue('0x1234')
  const onSent = jest.fn()
  const getChainId = jest.fn().mockResolvedValue(8453)
  const signer = bitcoinSigner({ ...wallet, getChainId, sendTransaction } as WalletClient, {
    coin: base,
    amount: 50000000n,
    owner,
    refund: false,
    onSent,
    order: { ...order, evmFundingTerms: { ...order.evmFundingTerms!, depositor } },
  })
  const burn = (amount: bigint, domain = 3): { to: string; data: string } => ({
    to: messenger,
    data: encodeFunctionData({
      abi: parseAbi(['function depositForBurn(uint256,uint32,bytes32,address,bytes32,uint256,uint32)']),
      functionName: 'depositForBurn',
      args: [amount, domain, padHex(depositor), base.tokenId as `0x${string}`, padHex(depositor), 500n, 1000],
    }),
  })
  await expect(signer.sendTransaction(burn(50000001n))).rejects.toThrow()
  await expect(signer.sendTransaction(burn(50000000n, 7))).rejects.toThrow()
  getChainId.mockResolvedValueOnce(1)
  await expect(signer.sendTransaction(burn(50000000n))).rejects.toThrow()
  expect(sendTransaction).not.toHaveBeenCalled()
  await signer.sendTransaction(burn(50000000n))
  expect(sendTransaction).toHaveBeenCalledTimes(1)
  expect(onSent).toHaveBeenCalledWith('0x1234')
})

it('rejects source amount drift and records successful funding before a second request', async () => {
  const vault = fixture()
  vault.instructions[id] = { ...terms, backupSaved: true }
  const request = (): Promise<void> => bitcoinAction(vault, id, 'fund', () => actions('fund'), wallet)
  const fund = vault.client.fundSwap as jest.Mock
  fund.mockImplementationOnce(async (_id, _signer, opts) =>
    opts.onQuote({ sourceAmount: 50000001n, sourceTokenAddress: coin.tokenId }),
  )
  await expect(request()).rejects.toThrow('Funding amount changed')
  await request()
  await expect(request()).rejects.toThrow('Swap changed')
  expect(fund).toHaveBeenCalledTimes(2)
  expect(vault.instructions[id]?.submitted).toBe('submitted')
})
