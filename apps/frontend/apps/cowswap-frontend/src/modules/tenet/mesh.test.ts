import { type MeshTransfer, meshTerms } from '@ophis/solana-sdk'
import { type SolanaConnection } from 'entities/solana'
import { decodeFunctionData, type WalletClient } from 'viem'

import * as mesh from './mesh.service'
import { MESH_KEY, meshStatus, readMesh, saveMesh } from './meshHistory'
import { confirmMesh } from './meshWallet.service'
import { TENET_ABI } from './tenet.const'
import * as client from './tenetClient.service'

const transfer: MeshTransfer = {
  chain: 42161,
  fromSolana: false,
  amount: 1000000000n,
  solana: 'Bmgmw1u58sjif5vHZvURGAw3rh2PFQ2LohZL1bHWDDUF',
  evm: '0x1111111111111111111111111111111111111111',
}
it('pins the exact Solana owner, minimum, refund wallet and fee', () => {
  const call = mesh.meshCall(transfer, 10n)
  const { pool, recipient } = meshTerms(transfer)
  expect(call.to).toBe(pool)
  expect(decodeFunctionData({ abi: TENET_ABI, data: call.data })).toMatchObject({
    functionName: 'send',
    args: [
      { dstEid: 30168, to: recipient, minAmountLD: 999700000n, amountLD: transfer.amount, composeMsg: '0x' },
      { nativeFee: 10n, lzTokenFee: 0n },
      transfer.evm,
    ],
  })
  const quote = { transfer, time: Date.now(), call, fee: 10n }
  mesh.checkReview(quote, { ...quote, call: { ...call, to: call.to.toLowerCase() as typeof call.to } })
  const callOnEthereum = mesh.meshCall({ ...transfer, chain: 1 }, 10n)
  for (const patch of [{ fee: 9n }, { time: 0 }, { approval: 0n }, { call: callOnEthereum }])
    expect(() => mesh.checkReview({ ...quote, ...patch }, quote)).toThrow()
})
it('restores uncertain sends and prevents history overwrites', () => {
  const pending = { ...transfer, fee: '10', amount: String(transfer.amount), nonce: 0 }
  saveMesh(null, pending)
  expect(() => saveMesh(pending, { ...pending, hash: 'invalid' })).toThrow()
  expect(readMesh()).toEqual(pending)
  expect(() => saveMesh(null, pending)).toThrow()
  saveMesh(pending, null)
  localStorage.setItem(MESH_KEY, '{}')
  expect(readMesh()).toBeUndefined()
  expect(() => saveMesh(null, pending)).toThrow()
  localStorage.removeItem(MESH_KEY)
})

it('persists before the wallet, clears rejection, retains ambiguous outcomes and records success', async () => {
  const locks = Object.getOwnPropertyDescriptor(navigator, 'locks')
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: (_key: string, _options: unknown, run: (lock: object) => Promise<void>) => run({}) },
  })
  const account = { address: transfer.solana }
  const sol = { account, wallet: { accounts: [account] } } as unknown as SolanaConnection
  const hash = '0x' + 'aa'.repeat(32)
  const quote = { transfer, fee: 10n, time: Date.now(), call: mesh.meshCall(transfer, 10n) }
  jest.spyOn(mesh, 'reviewMesh').mockResolvedValue(quote)
  const receipt = { transactionHash: hash, status: 'success', logs: [] }
  const rpc = { getTransactionCount: async () => 7, getTransactionReceipt: async () => receipt }
  jest.spyOn(client, 'client').mockReturnValue(rpc as unknown as ReturnType<typeof client.client>)
  jest.spyOn(client, 'finalized').mockResolvedValue(true)
  jest.spyOn(client, 'assertWallet').mockResolvedValue()
  const wallet = { request: jest.fn() }
  const send = (): Promise<void> => confirmMesh(quote, wallet as unknown as WalletClient, sol, jest.fn())
  try {
    wallet.request
      .mockImplementationOnce(async () => {
        expect(readMesh()?.nonce).toBe(7)
        throw { code: 4001 }
      })
      .mockRejectedValueOnce(Error('Connection lost'))
      .mockResolvedValueOnce(hash)
    await expect(send()).rejects.toMatchObject({ code: 4001 })
    expect(readMesh()).toBeNull()
    await expect(send()).rejects.toThrow('Connection lost')
    expect(readMesh()?.nonce).toBe(7)
    await expect(send()).rejects.toThrow(/pending/)
    saveMesh(readMesh()!, null)
    await send()
    expect(readMesh()?.hash).toBe(hash)
    expect(wallet.request).toHaveBeenCalledTimes(3)
    const verify = (hex: string): ReturnType<typeof meshStatus> =>
      meshStatus({ ...readMesh()!, hash: '0x' + hex.repeat(32) })
    await expect(verify('AA')).rejects.toThrow(/Missing matching transfer event/)
    await expect(verify('AB')).rejects.toThrow(/Check transaction success/)
  } finally {
    localStorage.removeItem(MESH_KEY)
    jest.restoreAllMocks()
    if (locks) Object.defineProperty(navigator, 'locks', locks)
    else Reflect.deleteProperty(navigator, 'locks')
  }
})
