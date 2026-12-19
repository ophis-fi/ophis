import { decodeFunctionData, erc20Abi, keccak256, TransactionReceiptNotFoundError } from 'viem'

import { coin, owner } from './bitcoin.test-utils'
import { checkRefund, inspectRefund, rebroadcastRefund, sendRefund } from './bitcoinRefund.service'

import type { BitcoinVault, Instruction } from './bitcoinVault.service'

const mockDepositor = '0x2222222222222222222222222222222222222222'
const mockSign = jest.fn().mockResolvedValue('0x1234')
const mockSend = jest.fn()
const mockReceipt = jest.fn()
const mockEstimate = jest.fn().mockResolvedValue(80000n)
jest.mock('./bitcoinOrders.service', () => ({ verifiedOrder: jest.fn() }))
jest.mock('viem/accounts', () => ({
  privateKeyToAccount: () => ({ address: mockDepositor, signTransaction: mockSign }),
}))
jest.mock('viem', () => ({
  ...jest.requireActual('viem'),
  createPublicClient: () => ({
    getChainId: async () => 42161,
    getTransactionReceipt: mockReceipt,
    estimateContractGas: mockEstimate,
    getGasPrice: async () => 10n,
    readContract: async ({ functionName }: { functionName: string }) => (functionName === 'symbol' ? 'USDC' : 6),
    getTransactionCount: async () => 3,
    sendRawTransaction: mockSend,
  }),
}))

function fixture(holder: string = mockDepositor): BitcoinVault {
  const instructions: Record<string, Instruction> = { paid: { owner, depositor: mockDepositor } as Instruction }
  return {
    instructions,
    persist: jest.fn(async ({ id, terms }: { id: string; terms: Instruction }) => {
      instructions[id] = terms
    }),
    client: {
      getSwapDepositorKey: async () => ({ privateKey: '0x1234' }),
      getRefundedEvmSwapContinuation: async () => ({
        eligible: true,
        smartAccountAddress: holder,
        token: { chain: '42161', address: coin.tokenId },
        amount: '1000000',
      }),
    },
  } as unknown as BitcoinVault
}
beforeEach(() => {
  jest.clearAllMocks()
})

it('refuses a funded account different from the signer before estimating or sending', async () => {
  await expect(inspectRefund(fixture(owner), 'paid')).rejects.toThrow('Unexpected refund account')
  expect(mockEstimate).not.toHaveBeenCalled()
  expect(mockSign).not.toHaveBeenCalled()
})

it('never broadcasts an unrecorded transaction if encrypted storage fails', async () => {
  const vault = fixture()
  const review = await inspectRefund(vault, 'paid')
  jest.mocked(vault.persist).mockRejectedValueOnce(Error('quota'))
  await expect(sendRefund(vault, review)).rejects.toThrow('quota')
  expect(mockSend).not.toHaveBeenCalled()
  expect(vault.instructions.paid?.refundHash).toBeUndefined()
})

it('tracks an uncertain broadcast by its locally computed hash and can only replay identical bytes', async () => {
  const vault = fixture()
  const review = await inspectRefund(vault, 'paid')
  expect(mockEstimate).toHaveBeenCalledWith(expect.objectContaining({ account: mockDepositor }))
  const hash = keccak256('0x1234')
  mockSend.mockImplementationOnce(async () => {
    expect(vault.instructions.paid).toMatchObject({ refundHash: hash, signedRefund: '0x1234' })
    throw Error('timeout')
  })
  await expect(sendRefund(vault, review)).rejects.toThrow('timeout')
  const tx = mockSign.mock.calls[0][0]
  expect(tx).toMatchObject({ to: coin.tokenId, nonce: 3, gas: 80000n, gasPrice: 10n, chainId: 42161 })
  expect(decodeFunctionData({ abi: erc20Abi, data: tx.data })).toMatchObject({
    functionName: 'transfer',
    args: [owner, 1000000n],
  })
  mockReceipt.mockRejectedValueOnce(new TransactionReceiptNotFoundError({ hash }))
  await checkRefund(vault, 'paid')
  await expect(sendRefund(vault, review)).rejects.toThrow('already submitted')
  expect(mockSend).toHaveBeenCalledTimes(1)
  await rebroadcastRefund(vault, 'paid')
  expect(mockSend).toHaveBeenLastCalledWith({ serializedTransaction: '0x1234' })
  expect(mockSign).toHaveBeenCalledTimes(1)
  mockReceipt.mockResolvedValueOnce({ transactionHash: hash, status: 'success' })
  await checkRefund(vault, 'paid')
  expect(vault.instructions.paid?.signedRefund).toBeUndefined()
  await expect(rebroadcastRefund(vault, 'paid')).rejects.toThrow()
})
