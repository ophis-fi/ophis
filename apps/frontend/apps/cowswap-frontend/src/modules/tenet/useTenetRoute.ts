import { useEffect, useMemo, useState } from 'react'

import { areAddressesEqual } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, type Currency } from '@cowprotocol/currency'

import { type TenetPair } from 'entities/tenet'
import { getAddress, parseEther, type Hex } from 'viem'

import { bridgeWidgetParams, useBridgeWallet, type BridgeSelection } from 'modules/cctp'
import { type QuoteParams } from 'modules/tradeQuote'

import { meshFor } from './tenetRoute.utils'
import { saveJob, type Job } from './tenetState'
import { quoteSwap } from './tenetSwap.service'
import { review, submit, type Review } from './tenetWallet.service'
import { useTenetActions, type Actions } from './useTenetActions'
import { useTenetJournal, type Tracking } from './useTenetJournal'
import { useTenetSelection } from './useTenetSelection'

export interface TenetRoute extends Pick<Actions, 'busy' | 'error' | 'quote'> {
  active: boolean
  mesh?: 1 | 42161
  showMeshRecovery: boolean
  onReceive(amount?: bigint): void
  onBusy(value: boolean): void
  pair?: TenetPair
  account?: string
  blocked: string | null
  source?: number
  saved: Job | null
  storageError: boolean
  drop: string
  tracking: Tracking
  ready: boolean
  canResume: boolean
  setDrop(v: string): void
  decline(): void
  switchChain(): Promise<void>
  finish(): Promise<void>
  load(): Promise<void>
  sign(): Promise<void>
  params: ReturnType<typeof bridgeWidgetParams>
  output: CurrencyAmount<Currency> | null
}

function displayAmount(
  quote: Review | undefined,
  output: BridgeSelection['output'],
  active: boolean,
  saved: Job | null,
  meshAmount?: bigint,
): TenetRoute['output'] {
  if (meshAmount && output) return CurrencyAmount.fromRawAmount(output, meshAmount.toString())
  return quote && output && active && !saved ? CurrencyAmount.fromRawAmount(output, quote.job.amount) : null
}

async function start({
  pair,
  raw,
  sell,
  account,
  drop,
  params,
}: {
  pair?: TenetPair
  raw?: string
  sell?: string
  account: string
  drop: string
  params?: QuoteParams
}): Promise<Review> {
  if (!pair || !raw || !sell) throw new Error('Enter a sell amount.')
  if (drop && !/^(0|[1-9]\d*)(\.\d{1,18})?$/.test(drop))
    throw new Error('Enter a native amount with up to 18 decimals.')
  const { source, destination, asset } = pair
  const job: Job = {
    source,
    destination,
    asset,
    owner: getAddress(account) as Hex,
    amount: raw,
    drop: parseEther(drop || '0').toString(),
  }
  const swap = pair.swap ? await quoteSwap(job, getAddress(sell) as Hex, params) : undefined
  if (swap) job.amount = swap.result.orderToSign.buyAmount
  return review(job, swap)
}

async function resume(saved: Job, tracking: Tracking, account: string): Promise<Review> {
  if (!tracking.status?.amount || !areAddressesEqual(account, saved.owner) || saved.transfer)
    throw new Error('Check the pending route.')
  return review({ ...saved, amount: tracking.status.amount.toString() })
}

export function useTenetRoute(selection: BridgeSelection): TenetRoute {
  const { output, enabled } = selection
  const selected = useTenetSelection(selection)
  const wallet = useBridgeWallet()
  const journal = useTenetJournal()
  const { saved } = journal
  const [drop, setDrop] = useState('')
  const [declined, setDeclined] = useState('')
  const [locked, onBusy] = useState(false)
  const [received, onReceive] = useState<bigint>()
  const eligible = selected.available && !selected.blocked && declined !== selected.choice
  const mesh = eligible ? meshFor(selection) : undefined
  const active = eligible && (!!selected.pair || !!mesh)
  const canResume = !!saved && selected.available && areAddressesEqual(saved.owner, selected.account)
  const key = JSON.stringify([selected.keyBase, active, drop, saved])
  useEffect(() => {
    setDeclined('')
    setDrop('')
  }, [selected.choice])
  const actions = useTenetActions(key, saved, saved ? canResume : active)
  return useMemo(() => {
    const { quote, run, assertCurrent, busy, error, setResult } = actions
    const { account, raw, sell, params, pair, blocked } = selected
    const { tracking, storageError } = journal
    const load = (): Promise<void> =>
      run('Checking the route and simulating the next transaction…', async () => {
        assertCurrent()
        if (!account || !wallet) throw new Error('Connect a wallet.')
        const next = saved
          ? await resume(saved, tracking, account)
          : await start({ pair, raw, sell, account, drop, params })
        assertCurrent()
        setResult({ key, quote: next })
      })
    const sign = (): Promise<void> =>
      run('Check your wallet and confirm the reviewed step…', async () => {
        if (!quote || !wallet) throw new Error('Review this route again.')
        assertCurrent()
        await submit(wallet, quote, saved, assertCurrent)
      })

    const source = saved ? saved.source : pair?.source
    return {
      active,
      mesh,
      showMeshRecovery: enabled && !mesh,
      onReceive,
      onBusy,
      pair,
      account,
      blocked,
      source,
      saved,
      storageError,
      busy,
      error,
      drop,
      setDrop,
      quote,
      tracking,
      load,
      sign,
      canResume,
      ready: !!raw && raw !== '0',
      decline: () => setDeclined(selected.choice),
      switchChain: () =>
        run('Switch networks in your wallet…', async () => {
          if (wallet && source) await wallet.switchChain({ id: source })
        }),
      finish: () =>
        run('Closing tracking…', async () => {
          const status = tracking.status
          const settled = saved?.swap && !saved.transfer && status?.amount
          if (!saved || (!status?.done && !settled)) throw new Error('Wait for a verified transfer or swap outcome.')
          saveJob(null)
        }),
      params: bridgeWidgetParams(active, mesh && locked ? 'Check your wallet…' : busy),
      output: displayAmount(quote, output, active, saved, mesh ? received : undefined),
    }
  }, [actions, selected, active, canResume, drop, key, output, saved, journal, wallet, mesh, received, enabled, locked])
}
