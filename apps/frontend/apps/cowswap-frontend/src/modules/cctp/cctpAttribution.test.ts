import { appendOphisBaseBuilderCode } from '@cowprotocol/wallet-provider'

import { encodeFunctionData, type Hex } from 'viem'

import { CCTP_ABI, MESSAGE_TRANSMITTER, TOKEN_MESSENGER } from './cctp.const'
import { cctpBurnData, cctpClient, type CctpTransfer } from './cctp.service'
import * as status from './cctpStatus.service'
import { resumeCctpClaim } from './cctpSubmission.service'

jest.mock('./cctp.service', () => ({ ...jest.requireActual('./cctp.service'), cctpClient: jest.fn() }))

const owner = '0x1111111111111111111111111111111111111111'
const hash: Hex = `0x${'ab'.repeat(32)}`
const transfer: CctpTransfer = {
  source: 8453,
  destination: 1,
  amount: '1000000',
  maxFee: '10000',
  owner,
  quotedAt: 0,
  sourceNonce: 7,
  burnHash: hash,
}
const getTransaction = jest.fn()
const client = {
  getTransaction,
  getTransactionReceipt: async () => ({ status: 'reverted', blockNumber: 1n, blockHash: hash }),
  getBlock: async () => ({ number: 2n, hash }),
}
beforeEach(() => {
  jest.mocked(cctpClient).mockReturnValue(client as unknown as ReturnType<typeof cctpClient>)
})
afterEach(() => {
  jest.restoreAllMocks()
})

it('recognizes a Base burn with or without the exact Ophis suffix', async () => {
  const data = cctpBurnData(transfer)
  const tagged = appendOphisBaseBuilderCode(data, 8453)
  for (const input of [data, tagged]) {
    getTransaction.mockResolvedValueOnce({ from: owner, to: TOKEN_MESSENGER, input, value: 0n, nonce: 7 })
    expect((await status.getCctpStatus(transfer)).failed).toBe(true)
  }
  getTransaction.mockResolvedValueOnce({ from: owner, to: TOKEN_MESSENGER, input: tagged + '00', value: 0n, nonce: 7 })
  await expect(status.getCctpStatus(transfer)).rejects.toThrow('does not match')
})

it('recovers the exact attributed claim only on Base', async () => {
  const data = encodeFunctionData({ abi: CCTP_ABI, functionName: 'receiveMessage', args: ['0x12', '0x34'] })
  const input = appendOphisBaseBuilderCode(data, 8453)
  getTransaction.mockResolvedValue({ from: owner, to: MESSAGE_TRANSMITTER, input, value: 0n, nonce: 8 })
  jest.spyOn(status, 'getCctpStatus').mockResolvedValue({
    sourceConfirmed: true,
    completed: false,
    failed: false,
    text: '',
    message: '0x12',
    attestation: '0x34',
  })
  const claim = { ...transfer, claimNonce: 8 }
  await expect(resumeCctpClaim({ ...claim, source: 1, destination: 8453 }, hash)).resolves.toMatchObject({
    mintHash: hash,
  })
  await expect(resumeCctpClaim(claim, hash)).rejects.toThrow('does not match')
})
