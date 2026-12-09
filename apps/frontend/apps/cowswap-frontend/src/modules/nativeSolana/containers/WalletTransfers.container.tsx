import { useAtomValue } from 'jotai'
import { ReactNode, useState } from 'react'

import { ButtonSecondary } from '@cowprotocol/ui'
import { Trans } from '@lingui/react/macro'
import { useQuery } from '@tanstack/react-query'
import { queryClientAtom } from 'jotai-tanstack-query'
import { formatUnits } from 'viem'

import * as styledEl from '../pure/NativeSolana.styled'
import { shortMint } from '../services/assets.service'
import { receiptTxLink } from '../services/receipt.service'
import { fetchWalletTransfers, type WalletTransfer } from '../services/walletTransfers.service'

function TransferRow({ transfer }: { transfer: WalletTransfer }): ReactNode {
  const incoming = transfer.direction === 'in'
  const counterparty = incoming ? transfer.from_address : transfer.to_address
  const decimals = transfer.transfer_type === 'native' ? 9 : transfer.token_decimals
  const symbol =
    transfer.transfer_type === 'native' ? 'SOL' : transfer.token_symbol || shortMint(transfer.token_address)
  const tx = receiptTxLink(transfer.transaction_hash)
  return (
    <li>
      <strong>
        {incoming ? <Trans>Incoming</Trans> : <Trans>Outgoing</Trans>}{' '}
        {decimals === null ? (
          <Trans>{transfer.amount_raw} base units</Trans>
        ) : (
          formatUnits(BigInt(transfer.amount_raw), decimals)
        )}{' '}
        <span title={transfer.token_address}>{symbol}</span>
      </strong>
      {counterparty && (
        <div title={counterparty}>
          {incoming ? <Trans>From</Trans> : <Trans>To</Trans>} {shortMint(counterparty)}
        </div>
      )}
      <time dateTime={transfer.block_timestamp}>{new Date(transfer.block_timestamp).toLocaleString()}</time>
      {tx && (
        <>
          {' '}
          ·{' '}
          <a href={tx} target="_blank" rel="noopener noreferrer">
            <Trans>View transaction</Trans>
          </a>
        </>
      )}
    </li>
  )
}

export function WalletTransfers({ address }: { address: string }): ReactNode {
  const [open, setOpen] = useState(false)
  const [cursors, setCursors] = useState<string[]>([])
  const cursor = cursors.at(-1) ?? null
  const query = useQuery(
    {
      queryKey: ['solanaWalletTransfers', address, cursor],
      queryFn: ({ signal }) => fetchWalletTransfers(address, cursor, signal),
      enabled: open,
      staleTime: 60_000,
      retry: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
    useAtomValue(queryClientAtom),
  )
  const next = query.data?.pagination.next_page_token
  return (
    <section>
      <ButtonSecondary type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Trans>Wallet transfers</Trans>
      </ButtonSecondary>
      {open && (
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
                <styledEl.TransferList>
                  {query.data.data.map((row, i) => (
                    <TransferRow key={row.transaction_hash + ':' + i} transfer={row} />
                  ))}
                </styledEl.TransferList>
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
      )}
    </section>
  )
}
