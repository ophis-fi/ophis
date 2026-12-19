import { coin, owner, recipient } from './bitcoin.test-utils'
import { coinId } from './bitcoinRates.service'
import { checkRefund, inspectRefund } from './bitcoinRefund.service'
import { createBitcoinSession } from './bitcoinSession.service'

import type { BitcoinVault, Instruction } from './bitcoinVault.service'

const mockReceipt = jest.fn()
jest.mock('viem', () => ({
  ...jest.requireActual('viem'),
  createPublicClient: () => ({ getChainId: async () => 42161, getTransactionReceipt: mockReceipt }),
}))

function fixture(): { vault: BitcoinVault; observations: { clientHtlc: string } } {
  const terms: Instruction = {
    coin: coinId(coin),
    sellBtc: true,
    rail: 'Bitcoin',
    debit: '100000',
    credit: '50000000',
    recipient: owner,
    backupSaved: true,
  }
  const instructions: Record<string, Instruction> = { good: terms, broken: { ...terms, credit: '1' } }
  const observations = { clientHtlc: 'absent' }
  const vault = {
    instructions,
    persist: jest.fn(async (change?: { id: string; terms: Instruction }) => {
      if (change) instructions[change.id] = change.terms
    }),
    client: {
      subscribeToActions: (update: (id: string, value: unknown) => void) => {
        update('good', { actions: [{ id: 'fund' }], observations })
        return jest.fn()
      },
      getSwap: jest.fn(),
      getStoredSwap: async (id: string) => ({
        swapId: id,
        targetAddress: owner,
        response: {
          id,
          direction: 'bitcoin_to_evm',
          network: 'bitcoin',
          evm_chain_id: 42161,
          status: 'pending',
          source_amount: terms.debit,
          target_amount: terms.credit,
          source_token: { chain: 'Bitcoin', token_id: 'btc', decimals: 8 },
          target_token: { chain: '42161', token_id: coin.tokenId, decimals: 6 },
          target_evm_address: owner,
          btc_htlc_address: recipient,
          btc_refund_locktime: Date.now() / 1000 + 86400,
        },
      }),
    },
    close: jest.fn(),
  } as unknown as BitcoinVault
  return { vault, observations }
}

it('isolates a mismatched order and only resumes when the deposit is still absent', async () => {
  const { vault, observations } = fixture()
  const session = createBitcoinSession(vault, jest.fn())
  expect(await session.read(true)).toMatchObject([
    { id: 'broken', unverified: true },
    { id: 'good', deposit: recipient },
  ])
  await session.mark('good', true)
  expect((await session.read())[1]).toMatchObject({ deposit: undefined, canResumePayment: true })
  observations.clientHtlc = 'mempool'
  await expect(session.resumePayment('good')).rejects.toThrow()
  expect((await session.read())[1]).toMatchObject({ deposit: undefined, canResumePayment: false })
  observations.clientHtlc = 'absent'
  await session.resumePayment('good')
  expect((await session.read())[1]).toMatchObject({ deposit: recipient })
  session.close()
})

it('preserves the sent marker in memory when the payment acknowledgement cannot be saved', async () => {
  const { vault } = fixture()
  const session = createBitcoinSession(vault, jest.fn())
  jest.mocked(vault.persist).mockRejectedValueOnce(Error('quota'))
  await expect(session.mark('good', true)).rejects.toThrow('quota')
  expect((await session.read())[1]).toMatchObject({ deposit: undefined, terms: { submitted: 'sent' } })
  session.close()
})

it('retains the refund hash on timeout and success, and allows retries only on a matching revert', async () => {
  const { vault } = fixture()
  const terms = vault.instructions.good
  if (!terms) throw Error('Missing fixture')
  terms.refundHash = '0x1234'
  mockReceipt
    .mockRejectedValueOnce(Error('timeout'))
    .mockResolvedValueOnce({ transactionHash: '0xabcd', status: 'reverted' })
    .mockResolvedValueOnce({ transactionHash: '0x1234', status: 'success' })
  await expect(checkRefund(vault, 'good')).rejects.toThrow('timeout')
  await expect(inspectRefund(vault, 'good')).rejects.toThrow('already submitted')
  await expect(checkRefund(vault, 'good')).rejects.toThrow('Unexpected receipt')
  await checkRefund(vault, 'good')
  expect(vault.instructions.good).toMatchObject({ refundHash: '0x1234', refundConfirmed: true })
  await expect(inspectRefund(vault, 'good')).rejects.toThrow('already submitted')
  vault.instructions.good = { ...terms }
  mockReceipt.mockResolvedValueOnce({ transactionHash: '0x1234', status: 'reverted' })
  await checkRefund(vault, 'good')
  expect(vault.instructions.good?.refundHash).toBeUndefined()
})
