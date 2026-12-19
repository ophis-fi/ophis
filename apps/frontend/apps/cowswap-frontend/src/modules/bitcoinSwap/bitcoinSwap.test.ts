import { decodeFunctionData, encodeFunctionData, erc20Abi, maxUint256, padHex, parseAbi } from 'viem'

import { coin, route, owner, recipient } from './bitcoin.test-utils'
import { bitcoinAction, canAct, depositFor, type BitcoinAction } from './bitcoinActions.service'
import { createBitcoinOrder, matchesOrder } from './bitcoinOrders.service'
import { type BitcoinEstimate, coinId, coins } from './bitcoinRates.service'
import { bitcoinSigner, cappedApproval } from './bitcoinWallet.service'

import type { Instruction, BitcoinVault } from './bitcoinVault.service'
import type { StoredSwap, SwapActions } from '@satora/swap'
import type { WalletClient } from 'viem'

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
  const instructions: Record<string, Instruction> = {}
  return {
    restored: false,
    instructions,
    clearRevertedFunding: jest.fn(async (key: string) => {
      const current = instructions[key]
      if (current) delete current.submitted
    }),
    persist: jest.fn(async (change?: { id: string; terms: Instruction }) => {
      if (change) instructions[change.id] = change.terms
    }),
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
it('caps an unlimited SDK approval and rejects a substituted spender', () => {
  const data = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [owner, maxUint256] })
  expect(decodeFunctionData({ abi: erc20Abi, data: cappedApproval(data, owner, 123n) }).args).toEqual([owner, 123n])
  expect(() => cappedApproval(data, '0x2222222222222222222222222222222222222222', 123n)).toThrow()
})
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
  const [refund] = blocked.actions
  if (!refund) throw Error('Missing refund fixture')
  refund.blockedBy = { kind: 'timelock_not_expired', message: 'wait' }
  const funded = { ...order, response: { ...order.response, status: 'clientfunded' } } as StoredSwap
  expect(canAct('refund_unilateral', funded, terms, blocked)).toBe(false)
  await expect(
    bitcoinAction(vault, id, 'refund_unilateral', () => actions('refund_unilateral'), wallet),
  ).rejects.toThrow('Swap changed')
  expect(vault.client.refundEvmWithSigner).not.toHaveBeenCalled()
  jest.spyOn(vault.client, 'getStoredSwap').mockResolvedValue(funded)
  await bitcoinAction(vault, id, 'refund_unilateral', () => actions('refund_unilateral'), wallet)
  expect(vault.client.refundEvmWithSigner).toHaveBeenCalledWith(id, expect.objectContaining({ address: owner }))
})
it('checks chain, amount and destination for CCTP before requesting a burn', async () => {
  const base = coins.find((c) => c.chain === '8453')
  if (!base || !order.evmFundingTerms) throw Error('Missing CCTP fixture')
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
    onReverted: jest.fn(),
    order: { ...order, evmFundingTerms: { ...order.evmFundingTerms, depositor } },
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

it.each(['immediate', 'delayed'])('clears only a confirmed %s funding revert', async (timing) => {
  const vault = fixture()
  vault.instructions[id] = { ...terms, backupSaved: true }
  const hash = '0x' + '1'.repeat(64)
  const receipt = jest.fn().mockResolvedValue({ status: 'reverted', transactionHash: hash })
  const connected = {
    ...wallet,
    extend: () => ({ waitForTransactionReceipt: receipt, getTransactionReceipt: receipt }),
    sendTransaction: async () => hash,
  } as unknown as WalletClient
  const fund = vault.client.fundSwap as jest.Mock
  fund.mockImplementationOnce(async (_id, signer) => {
    await signer.sendTransaction({ to: owner, data: '0x1234' })
    await signer.waitForReceipt(hash)
    throw Error('reverted')
  })
  const act = (action: BitcoinAction): Promise<void> =>
    bitcoinAction(vault, id, action, () => actions('fund'), connected)
  if (timing === 'immediate') await expect(act('fund')).rejects.toThrow('reverted')
  else {
    receipt
      .mockRejectedValueOnce(Error('timeout'))
      .mockResolvedValueOnce({ status: 'reverted', transactionHash: '0xabcd' })
    await expect(act('fund')).rejects.toThrow('timeout')
    await expect(act('check_funding')).rejects.toThrow('Unexpected receipt')
    expect(vault.instructions[id]?.submitted).toBe(hash)
    await act('check_funding')
  }
  expect(vault.instructions[id]?.submitted).toBeUndefined()
})
