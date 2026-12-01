import type { ReactNode } from 'react'

import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { useLingui } from '@lingui/react/macro'
import { Menu, MenuItem, MenuItems } from '@reach/menu-button'
import { Check, ChevronDown, Layers } from 'react-feather'

import { OTC_CURATED_TOKENS, type OtcTokenMeta } from './otcTokenMeta'
import * as styledEl from './OtcTokenSelect.styled'

interface OtcTokenSelectProps {
  id?: string
  label: string
  value: OtcTokenMeta | null
  disabledAddress?: string
  onSelect(token: OtcTokenMeta): void
  onClear?(): void
}

export function OtcTokenSelect({
  id,
  label,
  value,
  disabledAddress,
  onSelect,
  onClear,
}: OtcTokenSelectProps): ReactNode {
  const { t } = useLingui()
  const allTokens = t`All tokens`
  return (
    <Menu>
      <styledEl.Trigger type="button" id={id} aria-label={`${label}, ${value?.symbol ?? allTokens}`}>
        {value ? <img src={value.logoURI} alt="" /> : <Layers size={20} aria-hidden="true" />}
        <strong>{value?.symbol ?? allTokens}</strong>
        <ChevronDown size={16} aria-hidden="true" />
      </styledEl.Trigger>
      <styledEl.Popup>
        <MenuItems
          onKeyUp={(event) => {
            const activeId = event.currentTarget.getAttribute('aria-activedescendant')
            if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' })
          }}
        >
          {onClear && (
            <MenuItem role="menuitemradio" aria-checked={!value} onSelect={onClear}>
              <Layers size={22} aria-hidden="true" />
              <strong>{allTokens}</strong>
              {!value && <Check size={16} aria-hidden="true" />}
            </MenuItem>
          )}
          {OTC_CURATED_TOKENS.map((token) => {
            const selected = !!value && areAddressesEqual(value.address, token.address)
            return (
              <MenuItem
                key={token.address}
                role="menuitemradio"
                aria-checked={selected}
                disabled={!!disabledAddress && areAddressesEqual(disabledAddress, token.address)}
                valueText={token.symbol}
                onSelect={() => onSelect(token)}
              >
                <img src={token.logoURI} alt="" width={26} height={26} />
                <span>
                  <strong>{token.symbol}</strong>
                  {token.name !== token.symbol && <small>{token.name}</small>}
                </span>
                {selected && <Check size={16} aria-hidden="true" />}
              </MenuItem>
            )
          })}
        </MenuItems>
      </styledEl.Popup>
    </Menu>
  )
}
