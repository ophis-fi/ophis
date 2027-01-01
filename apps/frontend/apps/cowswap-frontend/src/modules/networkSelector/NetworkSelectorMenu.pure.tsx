import { ReactNode, RefObject, useState } from 'react'

import { getChainInfo } from '@cowprotocol/common-const'
import { AdditionalTargetChainId, TargetChainId } from '@cowprotocol/cow-sdk'

import { Trans, useLingui } from '@lingui/react/macro'

import { NetworksList } from 'common/pure/NetworksList/NetworksList.pure'
import * as listEl from 'common/pure/NetworksList/NetworksList.styled'
import { networkDescription } from 'common/pure/NetworksList/NetworksList.utils'

import * as styledEl from './NetworkSelector.styled'

interface NetworkSelectorMenuProps {
  menuRef: RefObject<HTMLDivElement | null>
  currentChainId: TargetChainId | null
  availableChains: TargetChainId[]
  isDarkMode: boolean
  onSelectChain(chainId: TargetChainId): void
  onSelectNativeSolana?(): void
  onClose(): void
}

export function NetworkSelectorMenu({
  menuRef,
  currentChainId,
  availableChains,
  isDarkMode,
  onSelectChain,
  onClose,
  onSelectNativeSolana,
}: NetworkSelectorMenuProps): ReactNode {
  const { t } = useLingui()
  const [query, setQuery] = useState('')
  const normalizedQuery = query.trim().toLowerCase()
  const chains = onSelectNativeSolana
    ? [...new Set([...availableChains, AdditionalTargetChainId.SOLANA])]
    : availableChains
  const filteredChains = chains.filter(
    (id) =>
      getChainInfo(id).label.toLowerCase().includes(normalizedQuery) ||
      networkDescription(id).toLowerCase().includes(normalizedQuery) ||
      String(id).includes(normalizedQuery),
  )

  return (
    <styledEl.FlyoutMenu>
      <styledEl.FlyoutMenuContents
        ref={menuRef}
        aria-label={t`Select a network`}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          onClose()
        }}
      >
        <styledEl.FlyoutHeader>
          <styledEl.FlyoutHeaderTitle>
            <Trans>Select a network</Trans>
          </styledEl.FlyoutHeaderTitle>
          <styledEl.CloseButton type="button" aria-label={t`Close`} onClick={onClose}>
            <styledEl.CloseIcon aria-hidden="true" />
          </styledEl.CloseButton>
        </styledEl.FlyoutHeader>
        <listEl.NetworkSearch>
          <listEl.NetworkSearchInput
            autoFocus
            aria-label={t`Search network`}
            placeholder={t`Search network`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </listEl.NetworkSearch>
        <styledEl.FlyoutMenuScrollable>
          <listEl.NetworkGrid>
            <NetworksList
              currentChainId={currentChainId}
              isDarkMode={isDarkMode}
              onSelectChain={(id) => {
                if (id === AdditionalTargetChainId.SOLANA && onSelectNativeSolana) {
                  onClose()
                  onSelectNativeSolana()
                } else {
                  onSelectChain(id)
                }
              }}
              availableChains={filteredChains}
            />
            {filteredChains.length === 0 && (
              <p role="status">
                <Trans>No networks found.</Trans>
              </p>
            )}
          </listEl.NetworkGrid>
        </styledEl.FlyoutMenuScrollable>
      </styledEl.FlyoutMenuContents>
    </styledEl.FlyoutMenu>
  )
}
