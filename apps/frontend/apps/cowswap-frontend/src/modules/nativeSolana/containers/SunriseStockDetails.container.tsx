import { type ReactNode, useState } from 'react'

import { Trans } from '@lingui/react/macro'
import { useQuery } from '@tanstack/react-query'

import { Values } from '../pure/NativeSolana.styled'
import { fetchSunriseStock } from '../services/sunrise.service'

export function SunriseStockDetails({ mint, symbol }: { mint: string; symbol?: string }): ReactNode {
  const [open, setOpen] = useState(false)
  const details = useQuery({
    queryKey: ['sunrise-stock', mint],
    queryFn: ({ signal }) => fetchSunriseStock(mint, signal),
    enabled: open,
    staleTime: 60_000,
    retry: false,
  })
  const info = details.data
  const format = (n: number): string => n.toLocaleString(undefined, { maximumFractionDigits: 8 })
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <Trans>Stock details</Trans>
        {symbol && ` · ${symbol}`}
      </summary>
      {open && details.isPending && (
        <p role="status">
          <Trans>Checking Sunrise…</Trans>
        </p>
      )}
      {open && details.error && (
        <p role="status">
          <Trans>Stock details are unavailable.</Trans>
        </p>
      )}
      {info && (
        <Values>
          <dt>
            <Trans>Ticker</Trans>
          </dt>
          <dd>{info.ticker}</dd>
          {info.exchange && (
            <>
              <dt>
                <Trans>Exchange</Trans>
              </dt>
              <dd>{info.exchange}</dd>
            </>
          )}
          {info.marketCap !== null && (
            <>
              <dt>
                <Trans>Market cap at previous close</Trans>
              </dt>
              <dd>
                {format(info.marketCap)} {info.currency}
              </dd>
            </>
          )}
          {info.earnings && (
            <>
              <dt>
                <Trans>Last reported earnings per share</Trans>
              </dt>
              <dd>
                {format(info.earnings.value)} {info.currency} · {info.earnings.date}
              </dd>
            </>
          )}
          {info.shares && (
            <>
              <dt>
                <Trans>Basic shares outstanding</Trans>
              </dt>
              <dd>
                {format(info.shares.value)} · {info.shares.date}
              </dd>
            </>
          )}
          {info.dividend && (
            <>
              <dt>
                <Trans>Latest dividend per share and ex-dividend date</Trans>
              </dt>
              <dd>
                {format(info.dividend.value)} {info.currency} · {info.dividend.date}
              </dd>
            </>
          )}
        </Values>
      )}
    </details>
  )
}
