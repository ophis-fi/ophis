import { sendSolanaMesh } from '@ophis/solana-sdk'
import { type SolanaConnection } from 'entities/solana'
import { numberToHex, type WalletClient } from 'viem'

import { checkReview, reviewMesh, verifyEvm, type MeshQuote } from './mesh.service'
import { MESH_KEY, readMesh, saveMesh } from './meshHistory'
import { assertWallet, client } from './tenetClient.service'
import { txHash } from './tenetState'
import { rejected } from './tenetWallet.service'

export async function confirmMesh(
  prior: MeshQuote,
  wallet: WalletClient,
  sol: SolanaConnection,
  current: () => void,
): Promise<void> {
  if (!navigator.locks) throw Error('Use a browser with Web Locks to protect this transfer.')
  await navigator.locks.request(MESH_KEY, { ifAvailable: true }, async (lock) => {
    if (!lock || readMesh() !== null) throw Error('Check your pending transfer before continuing.')
    const { transfer: t, fee } = prior
    const identity = { owner: t.evm, source: t.chain }
    const check = (): void => {
      current()
      checkReview(prior, prior)
      if (sol.account.address !== t.solana || !sol.wallet.accounts.some((a) => a.address === t.solana))
        throw Error('Reconnect the reviewed Solana wallet.')
    }
    check()
    const job = { ...t, amount: String(t.amount), fee: String(fee) }
    if (t.fromSolana) {
      await verifyEvm(t)
      await assertWallet(wallet, identity)
      return sendSolanaMesh(t, fee, sol, check, (hash) => saveMesh(null, { ...job, hash }))
    }
    const quote = await reviewMesh(t)
    const { call, approval } = quote
    checkReview(prior, quote)
    if (!call) throw Error('Missing transaction.')
    const rpc = client(t.chain)
    const nonce = await rpc.getTransactionCount({ address: t.evm, blockTag: 'pending' })
    await assertWallet(wallet, identity)
    check()
    const pending = { ...job, nonce }
    if (approval === undefined) saveMesh(null, pending)
    const hash = txHash.parse(
      await wallet
        .request(
          {
            method: 'eth_sendTransaction',
            params: [
              {
                from: t.evm,
                to: call.to,
                data: call.data,
                value: numberToHex(call.value),
                nonce: numberToHex(nonce),
                chainId: numberToHex(t.chain),
              },
            ],
          },
          { retryCount: 0 },
        )
        .catch((error: unknown) => {
          if (approval === undefined && rejected(error)) saveMesh(pending, null)
          throw error
        }),
    )
    if (approval === undefined) return saveMesh(pending, { ...pending, hash })
    const receipt = await rpc.waitForTransactionReceipt({ hash, timeout: 120000 })
    if (receipt.status !== 'success') throw Error('Approval reverted.')
  })
}
