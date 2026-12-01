import type { ReactNode } from 'react'

import { Trans, useLingui } from '@lingui/react/macro'
import { getOtcTokenMeta, OtcTokenSelect } from 'ophis/otc'

import { FilterBar, FilterField } from './Otc.styled'

import type { BrowseFilters } from './otcBrowseFilters.utils'

export function BrowseFilterBar({
  filters,
  onChange,
}: {
  filters: BrowseFilters
  onChange: (filters: BrowseFilters) => void
}): ReactNode {
  const { t } = useLingui()
  return (
    <FilterBar>
      <FilterField>
        <label htmlFor="otc-filter-token">
          <Trans>Filter by token</Trans>
        </label>
        <OtcTokenSelect
          id="otc-filter-token"
          label={t`Filter by token`}
          value={getOtcTokenMeta(filters.token)}
          onSelect={(token) => onChange({ ...filters, token: token.address })}
          onClear={() => onChange({ ...filters, token: '' })}
        />
      </FilterField>
      <FilterField>
        <label htmlFor="otc-filter-maker">
          <Trans>Filter by maker address</Trans>
        </label>
        <input
          id="otc-filter-maker"
          type="text"
          value={filters.maker}
          onChange={(event) => onChange({ ...filters, maker: event.target.value })}
          placeholder="0x…"
          spellCheck={false}
        />
      </FilterField>
      <FilterField>
        <label htmlFor="otc-filter-order-id">
          <Trans>Filter by order id</Trans>
        </label>
        <input
          id="otc-filter-order-id"
          type="text"
          inputMode="numeric"
          value={filters.orderId}
          onChange={(event) => onChange({ ...filters, orderId: event.target.value })}
          placeholder={t`e.g. 42`}
        />
      </FilterField>
    </FilterBar>
  )
}
