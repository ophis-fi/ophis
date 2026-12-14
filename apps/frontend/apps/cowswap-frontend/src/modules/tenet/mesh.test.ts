import { type MeshTransfer, meshTerms } from '@ophis/solana-sdk'
import { decodeFunctionData } from 'viem'

import { checkReview, meshCall } from './mesh.service'
import { MESH_KEY, readMesh, saveMesh } from './meshHistory'
import { TENET_ABI } from './tenet.const'

const transfer: MeshTransfer = {
  chain: 42161,
  fromSolana: false,
  amount: 1000000000n,
  solana: 'Bmgmw1u58sjif5vHZvURGAw3rh2PFQ2LohZL1bHWDDUF',
  evm: '0x1111111111111111111111111111111111111111',
}
it('pins the exact Solana owner, minimum, refund wallet and fee', () => {
  const call = meshCall(transfer, 10n)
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
  for (const patch of [{ fee: 9n }, { time: 0 }, { approval: 0n }, { call: meshCall({ ...transfer, chain: 1 }, 10n) }])
    expect(() => checkReview({ ...quote, ...patch }, quote)).toThrow()
})
it('restores uncertain sends and prevents history overwrites', () => {
  const pending = { ...transfer, fee: '10', amount: String(transfer.amount), nonce: 0 }
  saveMesh(null, pending)
  expect(readMesh()).toEqual(pending)
  expect(() => saveMesh(null, pending)).toThrow()
  saveMesh(pending, null)
  localStorage.setItem(MESH_KEY, '{}')
  expect(readMesh()).toBeUndefined()
  expect(() => saveMesh(null, pending)).toThrow()
  localStorage.removeItem(MESH_KEY)
})
