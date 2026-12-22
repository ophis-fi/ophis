import { useSetAtom } from 'jotai'
import { ReactNode, useEffect, useState } from 'react'

import { SupportedChainId } from '@cowprotocol/cow-sdk'
import { ButtonPrimary, ButtonSecondary } from '@cowprotocol/ui'

import { AddressInputPanel } from 'common/pure/AddressInputPanel'

import { nearTransfersAtom } from './nearDirect.atoms'
import { DIRECT_NEAR_CHAINS } from './nearDirect.constants'
import { NearToken, NearTransfer } from './nearDirect.schemas'
import { getNearFundingDeadline, nearErrorMessage, requestNearQuote } from './nearDirect.service'
import { Stack } from './nearDirect.styled'
import { NearQuote } from './NearQuote.pure'
import { StarknetWalletConnect } from './StarknetWalletConnect.container'

interface NearSwapDetailsProps {
  source: NearToken | undefined
  destination: NearToken | undefined
  slippage: number | null
  amount: string
  recipient: string
  refundTo: string
  refundInput?: string
  setRefundTo(value: string): void
  compared?: NearTransfer
  preview: NearTransfer | undefined
  setPreview(value: NearTransfer | undefined): void
  busy: boolean
  setBusy(value: boolean): void
  isPending: boolean
  tokenError: boolean
  refetch(): unknown
}

export function NearSwapDetails(props: NearSwapDetailsProps): ReactNode {
  const {
    source,
    destination,
    slippage,
    amount,
    recipient,
    refundTo,
    setRefundTo,
    preview,
    setPreview,
    busy,
    setBusy,
    isPending,
    tokenError,
    refetch,
  } = props
  const ready = [source, destination, amount, recipient, refundTo].every(Boolean)
  const setTransfers = useSetAtom(nearTransfersAtom)
  const [error, setError] = useState('')
  useEffect(() => {
    setError('')
  }, [source?.assetId, destination?.assetId, amount, recipient, refundTo, slippage])
  const review = async (): Promise<void> => {
    if (busy || !ready || !source || !destination) return
    setBusy(true)
    setError('')
    try {
      if (slippage === null) throw new Error('The configured slippage range must include a whole basis point.')
      const transfer =
        props.compared ?? (await requestNearQuote(source, destination, amount, recipient, refundTo, slippage))
      if (getNearFundingDeadline(transfer.response) <= Date.now() + 60_000)
        throw new Error('Quote expired. Request a new quote.')
      setPreview(transfer)
    } catch (failure) {
      setError(nearErrorMessage(failure))
    } finally {
      setBusy(false)
    }
  }
  const confirm = async (): Promise<void> => {
    if (!preview || busy) return
    setBusy(true)
    try {
      if (preview.response.quoteRequest.slippageTolerance !== slippage)
        throw new Error('Slippage settings changed. Go back and review a new quote.')
      if (getNearFundingDeadline(preview.response) <= Date.now() + 60_000)
        throw new Error('Quote expired. Go back and review a new quote.')
      await setTransfers((current) =>
        current.some((item) => item.response.signature === preview.response.signature)
          ? current
          : [...current, preview],
      )
      setPreview(undefined)
      setError('')
    } catch (failure) {
      setError(nearErrorMessage(failure))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Stack>
      {preview ? (
        <>
          <NearQuote transfer={preview} />
          <ButtonPrimary disabled={busy} onClick={confirm}>
            Confirm swap
          </ButtonPrimary>
          <ButtonSecondary
            disabled={busy}
            onClick={() => {
              setPreview(undefined)
              setError('')
            }}
          >
            Back
          </ButtonSecondary>
        </>
      ) : (
        <>
          <SourceWallet source={source} busy={busy} onConnect={setRefundTo} />
          <RefundAddress {...props} refundTo={props.refundInput ?? refundTo} />
          {(source?.blockchain === 'zec' || destination?.blockchain === 'zec') && (
            <small>
              Use a Zcash mainnet transparent t1/t3 address. Shielded and unified addresses are not supported.
            </small>
          )}
          {(source?.blockchain === 'hypercore' || destination?.blockchain === 'hypercore') && (
            <small>Use your Hypercore spot balance. HyperEVM is a separate network.</small>
          )}
          <QuoteButton busy={busy} isPending={isPending} ready={ready} error={error} onClick={review} />
        </>
      )}
      {(error || tokenError) && <p role="alert">{error || 'Unable to load assets. Please try again.'}</p>}
      {tokenError && <ButtonSecondary onClick={() => refetch()}>Retry loading assets</ButtonSecondary>}
    </Stack>
  )
}

function QuoteButton({
  busy,
  isPending,
  ready,
  error,
  onClick,
}: {
  busy: boolean
  isPending: boolean
  ready: boolean
  error: string
  onClick(): Promise<void>
}): ReactNode {
  return (
    <ButtonPrimary disabled={busy || isPending || !ready} onClick={onClick}>
      {busy ? 'Getting quote…' : isPending ? 'Loading assets…' : error ? 'Retry quote' : 'Review swap'}
    </ButtonPrimary>
  )
}

function SourceWallet({
  source,
  busy,
  onConnect,
}: {
  source: NearToken | undefined
  busy: boolean
  onConnect(address: string): void
}): ReactNode {
  return source?.blockchain === 'starknet' ? <StarknetWalletConnect disabled={busy} onConnect={onConnect} /> : null
}

export function RefundAddress({
  source,
  refundTo,
  setRefundTo,
  busy,
}: Pick<NearSwapDetailsProps, 'source' | 'refundTo' | 'setRefundTo' | 'busy'>): ReactNode {
  return (
    <AddressInputPanel
      id="refund-address"
      label="Refund address on the sending network"
      value={refundTo}
      onChange={(value) => {
        if (!busy) setRefundTo(value)
      }}
      targetChainId={source ? (DIRECT_NEAR_CHAINS[source.blockchain]?.id as SupportedChainId) : undefined}
    />
  )
}
