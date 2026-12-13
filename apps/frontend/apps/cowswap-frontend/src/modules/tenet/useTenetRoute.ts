import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { useIsBridgingEnabled } from '@cowprotocol/common-hooks'
import { areAddressesEqual } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, type Currency } from '@cowprotocol/currency'
import { useAccountType, useIsSmartContractWallet, useWalletInfo } from '@cowprotocol/wallet'

import { type TenetPair } from 'entities/tenet'
import { getAddress, parseEther, type Hex } from 'viem'

import { bridgeBlockedReason, bridgeWidgetParams, useBridgeWallet, type BridgeSelection } from 'modules/cctp'
import { useQuoteParams, type QuoteParams } from 'modules/tradeQuote'

import { pairFor, canUseTenet } from './tenetRoute.utils'
import { locked, saveJob, type Job } from './tenetState'
import { quoteSwap } from './tenetSwap.service'
import { review, submit, type Review } from './tenetWallet.service'
import { useTenetJournal, type Tracking } from './useTenetJournal'

interface Actions {
  busy: string
  error: string
  quote?: Review
  run(label: string, action: () => Promise<void>): Promise<void>
  assertCurrent(): void
  setResult(value: { key: string; quote: Review }): void
}
export interface TenetRoute extends Pick<Actions, 'busy' | 'error' | 'quote'> {
  active: boolean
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
): TenetRoute['output'] {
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
  const { output } = selection
  const { account, blocked, pair, raw, sell, params, choice, available, keyBase } = useSelection(selection)
  const wallet = useBridgeWallet()
  const { saved, storageError, tracking } = useTenetJournal()
  const [drop, setDrop] = useState('')
  const [declined, setDeclined] = useState('')
  const active = !!pair && !blocked && declined !== choice
  const key = JSON.stringify([keyBase, active, drop, saved])
  useEffect(() => {
    setDeclined('')
    setDrop('')
  }, [choice])

  const { quote, run, assertCurrent, busy, error, setResult } = useActions(key, saved, available)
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
    canResume: !!saved && available && areAddressesEqual(saved.owner, account),
    ready: !!raw && raw !== '0',
    decline: () => setDeclined(choice),
    switchChain: () =>
      run('Switch networks in your wallet…', async () => {
        if (wallet && source) await wallet.switchChain({ id: source })
      }),
    finish: () =>
      run('Closing tracking…', async () => {
        saveJob(null)
      }),
    params: bridgeWidgetParams(active, busy),
    output: displayAmount(quote, output, active, saved),
  }
}

function useActions(key: string, saved: Job | null, available: boolean): Actions {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ key: string; quote: Review }>()
  const current = useRef(key)
  useLayoutEffect(() => {
    current.current = key
    return () => {
      current.current = ''
    }
  }, [key])
  useEffect(() => {
    setResult(undefined)
    setError('')
  }, [key])
  const quote = result?.key === key ? result.quote : undefined
  const assertCurrent = (): void => {
    if (current.current !== key || !available) throw new Error('Review this route again.')
  }
  const run = async (label: string, action: () => Promise<void>): Promise<void> => {
    setBusy(label)
    setError('')
    setResult(undefined)
    try {
      await locked(saved, action)
    } catch (e) {
      setError(
        e instanceof Error ? e.message.split('\n')[0].slice(0, 200) : 'Unable to continue. Check wallet activity.',
      )
    } finally {
      setBusy('')
    }
  }

  return { busy, error, run, quote, assertCurrent, setResult }
}
interface Selection {
  account?: string
  blocked: string | null
  pair?: TenetPair
  raw?: string
  sell?: string
  params?: QuoteParams
  choice: string
  available: boolean
  keyBase: string
}
function useSelection(selection: BridgeSelection): Selection {
  const { input, amount, recipient, recipientAddress } = selection
  const { account } = useWalletInfo()
  const smart = useIsSmartContractWallet()
  const accountType = useAccountType()
  const blocked = bridgeBlockedReason(smart, accountType, recipient, recipientAddress, account)
  const enabled = useIsBridgingEnabled()
  const pair = enabled ? pairFor(selection) : undefined
  const raw = amount?.quotient.toString()
  const sell = input?.isToken ? input.address : undefined
  const params = useQuoteParams(pair?.swap ? raw : undefined)

  const choice = JSON.stringify([pair, sell, raw, recipient, recipientAddress])
  const available = canUseTenet(enabled, selection, blocked)
  return {
    account,
    blocked,
    pair,
    raw,
    sell,
    params,
    choice,
    available,
    keyBase: JSON.stringify([
      choice,
      account,
      smart,
      accountType,
      available,
      params?.quoteParams?.swapSlippageBps,
      params?.appData,
    ]),
  }
}
