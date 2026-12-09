import { useAtomValue } from 'jotai'
import { ReactNode, useMemo, useState } from 'react'

import { FractionUtils } from '@cowprotocol/common-utils'
import { Fraction } from '@cowprotocol/currency'
import { ButtonSecondary } from '@cowprotocol/ui'
import { Trans } from '@lingui/react/macro'
import { TokenAmountDisplay } from 'common/pure/TokenAmountDisplay'

import * as styledEl from '../pure/NativeSolana.styled'
import { shortMint } from '../services/assets.service'
import { receiptTxLink } from '../services/receipt.service'
import { transferKey, type WalletTransfer } from '../services/walletTransfers.service'
import { walletTransfersQueryAtom } from '../state/walletTransfers.atoms'

const transferAmountProps = { noTitle: true }

function TransferRow({ transfer }: { transfer: WalletTransfer }): ReactNode {
  const incoming = transfer.direction === 'in'
  const counterparty = incoming ? transfer.from_address : transfer.to_address
  const decimals = transfer.transfer_type === 'native' ? 9 : transfer.token_decimals
  const symbol =
    transfer.transfer_type === 'native' ? 'SOL' : transfer.token_symbol || shortMint(transfer.token_address)
  const tx = receiptTxLink(transfer.transaction_hash)
  const amount = new Fraction(transfer.amount_raw, (10n ** BigInt(decimals ?? 0)).toString())
  const exactAmount = FractionUtils.fractionLikeToExactString(amount, decimals ?? 0)
  return (
    <div role="listitem">
      <styledEl.Row
        title={decimals === null ? transfer.token_address : `${exactAmount} ${symbol} · ${transfer.token_address}`}
      >
        <strong>{incoming ? <Trans>Incoming</Trans> : <Trans>Outgoing</Trans>}</strong>
        <TokenAmountDisplay
          currencyAmount={amount}
          symbol={symbol}
          displaySymbol={decimals !== null}
          libTokenAmountProps={transferAmountProps}
          usdValue={transfer.amount_usd === null ? null : FractionUtils.fromNumber(transfer.amount_usd)}
        />
        {decimals === null && (
          <small>
            <Trans>base units</Trans> {symbol}
          </small>
        )}
      </styledEl.Row>
      {counterparty && (
        <div title={counterparty}>
          {incoming ? <Trans>From</Trans> : <Trans>To</Trans>} {shortMint(counterparty)}
        </div>
      )}
      <styledEl.Row>
        <time dateTime={transfer.block_timestamp}>{new Date(transfer.block_timestamp).toLocaleString()}</time>
        {tx && (
          <a href={tx} target="_blank" rel="noopener noreferrer">
            <Trans>View transaction</Trans>
          </a>
        )}
      </styledEl.Row>
    </div>
  )
}

function TransferHistory({ address }: { address: string }): ReactNode {
  const [cursors, setCursors] = useState<string[]>([])
  const cursor = cursors.at(-1) ?? null
  const query = useAtomValue(useMemo(() => walletTransfersQueryAtom(address, cursor), [address, cursor]))
  const next = query.data?.pagination.next_page_token
  return (
    <styledEl.Stack>
      {query.isLoading && (
        <p role="status">
          <Trans>Loading transfers…</Trans>
        </p>
      )}
      {query.isError && (
        <p role="alert">
          <Trans>Could not load transfers.</Trans>{' '}
          <button type="button" disabled={query.isFetching} onClick={() => void query.refetch()}>
            <Trans>Try again</Trans>
          </button>
        </p>
      )}
      {query.data &&
        (query.data.data.length ? (
          <>
            <styledEl.Stack role="list">
              {query.data.data.map((row, i) => (
                <TransferRow key={transferKey(row, i)} transfer={row} />
              ))}
            </styledEl.Stack>
            <small>
              <Trans>Amounts are before token transfer fees.</Trans>
            </small>
          </>
        ) : (
          <p>{cursor || next ? <Trans>No transfers on this page.</Trans> : <Trans>No transfers found.</Trans>}</p>
        ))}
      <styledEl.Row>
        {cursor && (
          <ButtonSecondary type="button" onClick={() => setCursors(cursors.slice(0, -1))}>
            <Trans>Newer transfers</Trans>
          </ButtonSecondary>
        )}
        {next && !cursors.includes(next) && (
          <ButtonSecondary type="button" onClick={() => setCursors([...cursors, next])}>
            <Trans>Older transfers</Trans>
          </ButtonSecondary>
        )}
      </styledEl.Row>
      <a href={'https://explorer.solana.com/address/' + address} target="_blank" rel="noopener noreferrer">
        <Trans>View wallet on Solana Explorer</Trans>
      </a>
    </styledEl.Stack>
  )
}

export function WalletTransfers({ address }: { address: string }): ReactNode {
  const [open, setOpen] = useState(false)
  return (
    <section>
      <ButtonSecondary type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Trans>Wallet transfers</Trans>
      </ButtonSecondary>
      {open && <TransferHistory address={address} />}
    </section>
  )
}
