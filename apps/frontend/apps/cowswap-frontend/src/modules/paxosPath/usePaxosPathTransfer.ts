import { useAtom } from 'jotai'
import { useCallback, useMemo, useRef, useState } from 'react'

import { useWalletInfo } from '@cowprotocol/wallet'

import { BaseError } from 'viem'

import { useBridgeWallet } from 'modules/cctp'

import { paxosPathTransferAtom, paxosPathTransferSchema } from './paxosPath.atoms'
import { isPaxosPathOwner, type PaxosPathTransfer } from './paxosPath.service'
import { type PaxosPathStatus } from './paxosPathStatus.service'
import {
  claimPaxosPathTransfer,
  finishPaxosPathTransfer,
  isExplicitPaxosPathRejection,
  resumePaxosPathClaim,
  resumePaxosPathTransfer,
  submitPaxosPathBurn,
  updatePaxosPathTransfer,
} from './paxosPathSubmission.service'
import { switchPaxosPathChain } from './paxosPathWallet.service'
import { type RunPaxosPathAction, usePaxosPathQuote } from './usePaxosPathQuote'
import { usePaxosPathStatus } from './usePaxosPathStatus'

function paxosPathErrorMessage(caught: unknown): string {
  // The same test that releases the journal: a wallet error that only sounds like a refusal
  // keeps the transfer saved, and is shown in the wallet's own words.
  if (isExplicitPaxosPathRejection(caught)) return 'Request declined in your wallet.'
  // viem's full message repeats the request and its documentation links.
  if (caught instanceof BaseError) return caught.shortMessage
  return caught instanceof Error ? caught.message : 'Bridge request failed'
}

export type PaxosPathFlow = ReturnType<typeof usePaxosPathQuote> & {
  transfer: PaxosPathTransfer | null
  status: PaxosPathStatus | null
  error: string | null
  recoveryError: string | null
  busy: string
  switchNetwork(chainId: number): Promise<void>
  bridge(): Promise<void>
  claim(): Promise<void>
  resume(hash: string): Promise<void>
  resumeClaim(hash: string): Promise<void>
  finish(): void
}

export function usePaxosPathTransfer(contextKey: string): PaxosPathFlow {
  const { account } = useWalletInfo()
  const wallet = useBridgeWallet()
  const [stored, setStored] = useAtom(paxosPathTransferAtom)
  const parsed = useMemo(() => (stored == null ? null : paxosPathTransferSchema.safeParse(stored)), [stored])
  const transfer = parsed?.success ? parsed.data : null
  const recoveryError =
    parsed && !parsed.success ? 'Saved bridge data is invalid. Keep your source transaction hash for recovery.' : null
  const tracking = usePaxosPathStatus(transfer)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState('')
  const inFlight = useRef(false)
  const run = useCallback<RunPaxosPathAction>(async (label, action) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(label)
    setError(null)
    try {
      await action()
    } catch (caught) {
      setError(paxosPathErrorMessage(caught))
    } finally {
      inFlight.current = false
      setBusy('')
    }
  }, [])
  const quoting = usePaxosPathQuote(account, run, contextKey)
  return useMemo(
    () => ({
      ...quoting,
      transfer,
      status: tracking.status,
      busy,
      recoveryError,
      error: recoveryError || error || tracking.error,
      switchNetwork: (chainId: number) =>
        run('Switch network in your wallet', async () => {
          if (!wallet) throw new Error('Connect your wallet first')
          await switchPaxosPathChain(wallet, chainId)
        }),
      bridge: () =>
        run('Confirm the bridge in your wallet', async () => {
          if (!wallet || !quoting.quote) throw new Error('Refresh the fee for your connected wallet')
          await submitPaxosPathBurn(wallet, quoting.quote, setStored, quoting.assertCurrentQuote)
          quoting.clearQuote()
        }),
      claim: () =>
        run('Confirm the claim in your wallet', async () => {
          if (!wallet || !transfer || !isPaxosPathOwner(transfer.owner, account))
            throw new Error('Connect the wallet that started this bridge')
          await updatePaxosPathTransfer(transfer, () => claimPaxosPathTransfer(wallet, transfer, setStored), setStored)
        }),
      resume: (hash: string) =>
        run('Checking source transaction', async () => {
          if (!transfer) throw new Error('No transfer to resume')
          await updatePaxosPathTransfer(transfer, () => resumePaxosPathTransfer(transfer, hash), setStored)
        }),
      resumeClaim: (hash: string) =>
        run('Checking destination transaction', async () => {
          if (!transfer) throw new Error('No transfer to resume')
          await updatePaxosPathTransfer(transfer, () => resumePaxosPathClaim(transfer, hash), setStored)
        }),
      finish: () => {
        // The status on screen never releases the journal: the service reads everything again.
        if (transfer)
          void run('Checking the transfer once more', () =>
            finishPaxosPathTransfer(
              transfer,
              setStored,
              isPaxosPathOwner(transfer.owner, account),
              tracking.status?.abandonable === 'stale',
            ).catch((caught: unknown) => {
              void tracking.refresh()
              throw caught
            }),
          )
      },
    }),
    [account, busy, error, recoveryError, quoting, run, setStored, tracking, transfer, wallet],
  )
}
