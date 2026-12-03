import './placeOrder.mocks'

import { createStore } from 'jotai'

import {
  fetchOphisSolanaChainContext,
  prepareOphisWalletAtomicSwap,
  sendOphisSolanaWalletTransaction,
} from '@ophis/solana-sdk'
import { OPHIS_SOLANA_CONFIG, solanaConnectionAtom, type SolanaConnection } from 'entities/solana'
import { queryClientAtom } from 'jotai-tanstack-query'

import { updateSavedSolanaOrderAtom } from './orderStorage.atoms'
import { createNativeSolanaOrderAtom } from './placeOrder.atoms'
import { uid, signature, savedOrder, ordersAfterReload } from './placeOrder.test-utils'
import {
  jitoPreferenceAtom,
  nativeSolanaContextQuery,
  nativeSolanaErrorAtom,
  nativeSolanaFormAtom,
  nativeSolanaReviewAtom,
  nativeSolanaQuoteErrorAtom,
  requestNativeSolanaQuoteAtom,
} from './trade.atoms'

const send = jest.mocked(sendOphisSolanaWalletTransaction)

it('uses a fresh protected quote when the cached rollout flag was off', async () => {
  jest.replaceProperty(OPHIS_SOLANA_CONFIG!, 'chain', 'solana:mainnet')
  const store = createStore()
  store.set(solanaConnectionAtom, { wallet: { name: 'Fixture' }, account: { address: 'owner' } } as SolanaConnection)
  store.set(nativeSolanaFormAtom, {
    sellMint: 'SOL',
    buyMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    amount: '1',
    slippageBps: 50,
  })
  const context = { ...(await fetchOphisSolanaChainContext('https://example.org')), walletAtomic: true } as const
  store.get(queryClientAtom).setQueryData(nativeSolanaContextQuery.queryKey, context)
  jest.mocked(fetchOphisSolanaChainContext).mockResolvedValueOnce({ ...context, jitoProtection: true })
  await store.set(requestNativeSolanaQuoteAtom)
  expect(jest.mocked(prepareOphisWalletAtomicSwap).mock.lastCall?.[0].quote.jitoTip?.lamports).toBe('10000')
})

it('requires an explicit opt-out when the advertised protection becomes unavailable', async () => {
  jest.replaceProperty(OPHIS_SOLANA_CONFIG!, 'chain', 'solana:mainnet')
  const store = createStore()
  store.set(solanaConnectionAtom, { wallet: { name: 'Fixture' }, account: { address: 'owner' } } as SolanaConnection)
  store.set(nativeSolanaFormAtom, {
    sellMint: 'SOL',
    buyMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    amount: '1',
    slippageBps: 50,
  })
  const context = { ...(await fetchOphisSolanaChainContext('https://example.org')), walletAtomic: true } as const
  store.get(queryClientAtom).setQueryData(nativeSolanaContextQuery.queryKey, { ...context, jitoProtection: true })
  jest.mocked(fetchOphisSolanaChainContext).mockResolvedValueOnce(context).mockResolvedValueOnce(context)
  await store.set(requestNativeSolanaQuoteAtom)
  expect(store.get(nativeSolanaReviewAtom)).toBeNull()
  expect(store.get(nativeSolanaQuoteErrorAtom)).toMatch(/protection is unavailable/)
  expect(prepareOphisWalletAtomicSwap).not.toHaveBeenCalled()
  store.set(jitoPreferenceAtom, false)
  await store.set(requestNativeSolanaQuoteAtom)
  expect(store.get(nativeSolanaReviewAtom)?.quote).toBeDefined()
  expect(store.get(nativeSolanaReviewAtom)?.quote.jitoTip).toBeUndefined()
  expect(send).not.toHaveBeenCalled()
})

it.each([true, false])(
  'requires durable signature storage before protected submission (storage available %s)',
  async (available) => {
    jest.replaceProperty(OPHIS_SOLANA_CONFIG!, 'chain', 'solana:mainnet')
    const store = createStore()
    store.set(solanaConnectionAtom, { wallet: { name: 'Fixture' }, account: { address: 'owner' } } as SolanaConnection)
    store.set(nativeSolanaFormAtom, {
      sellMint: 'SOL',
      buyMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      amount: '1',
      slippageBps: 50,
    })
    const context = {
      ...(await fetchOphisSolanaChainContext('https://example.org')),
      walletAtomic: true,
      jitoProtection: true,
    } as const
    store.get(queryClientAtom).setQueryData(nativeSolanaContextQuery.queryKey, context)
    jest.mocked(fetchOphisSolanaChainContext).mockResolvedValueOnce(context).mockResolvedValueOnce(context)
    const submit = jest.fn(() => {
      throw Error('relay timeout')
    })
    type Atomic = Awaited<ReturnType<typeof prepareOphisWalletAtomicSwap>>
    const signed: Atomic['send'] = async (wallet) => {
      await wallet.onBeforeBroadcast?.(signature)
      expect(ordersAfterReload()[uid]?.signature).toBe(signature)
      return submit()
    }
    jest.mocked(prepareOphisWalletAtomicSwap).mockResolvedValueOnce({
      order: { uid, orderPda: 'pda', payer: 'owner', intent: { sellTokenAccount: 'sell-account' } },
      costs: { networkFee: 10000n, orderRent: 0n, nativeWrapRent: 0n, solverInputRent: 0n },
      blockhash: '1'.repeat(32),
      lastValidBlockHeight: 135n,
      send: signed,
    } as Atomic)
    await store.set(requestNativeSolanaQuoteAtom)
    const blocked = available
      ? undefined
      : jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
          throw Error('quota')
        })
    try {
      await store.set(createNativeSolanaOrderAtom)
      expect(submit).toHaveBeenCalledTimes(available ? 1 : 0)
      expect(store.get(nativeSolanaErrorAtom)).toMatch(available ? /unconfirmed/ : /storage/)
      if (available) expect(ordersAfterReload()[uid]?.walletCosts?.jitoTipLamports).toBe('10000')
      expect(send).not.toHaveBeenCalled()
    } finally {
      blocked?.mockRestore()
    }
  },
)

it('keeps both durable signatures when two wallet tabs save receipts concurrently', async () => {
  const a = createStore()
  const b = createStore()
  const other = { ...savedOrder, uid: '0x' + '99'.repeat(32), signature: '3'.repeat(88) }
  const first = { ...savedOrder, signature }
  await Promise.all([
    a.set(updateSavedSolanaOrderAtom, first.uid, () => first, true),
    b.set(updateSavedSolanaOrderAtom, other.uid, () => other, true),
  ])
  expect(ordersAfterReload()).toEqual({ [first.uid]: first, [other.uid]: other })
})
