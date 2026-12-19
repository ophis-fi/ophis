import type { ReactNode } from 'react'

import type { TokenWithLogo } from '@cowprotocol/common-const'
import { areAddressesEqual } from '@cowprotocol/cow-sdk'
import { TokenLogo } from '@cowprotocol/tokens'

import { Check, Zap } from 'react-feather'

import { isNativeBitcoin, type BitcoinNetwork } from 'common/state/bitcoinNetwork'

import { Asset } from './BitcoinAssets.styled'

import { useCloseTokenSelectWidget } from '../../hooks/useCloseTokenSelectWidget'
import { useSelectTokenWidgetState } from '../../hooks/useSelectTokenWidgetState'
import { RouteNotAvailable } from '../SelectTokenModal/styled'

const assets = [
  { name: 'Bitcoin', label: 'Bitcoin · On-chain' },
  { name: 'Lightning', label: 'Bitcoin Lightning' },
] as const

interface Props {
  token: TokenWithLogo
  network: readonly [BitcoinNetwork, (value: BitcoinNetwork) => void]
  search: string
}

export function BitcoinAssets({ token, network: [current, setNetwork], search }: Props): ReactNode {
  const { selectedToken, onSelectToken } = useSelectTokenWidgetState()
  const close = useCloseTokenSelectWidget()
  const selected = isNativeBitcoin(selectedToken)
  const term = search.trim().toLowerCase()
  const matches = assets.filter(
    ({ label }) => ('btc ' + label.toLowerCase()).includes(term) || areAddressesEqual(token.address, search),
  )
  if (!matches.length) return <RouteNotAvailable>No tokens found</RouteNotAvailable>
  return (
    <div>
      {matches.map(({ name, label }) => (
        <Asset
          key={name}
          type="button"
          aria-label={'BTC on ' + name}
          aria-pressed={selected && current === name}
          onClick={() => {
            setNetwork(name)
            if (selected) close({ overrideForceLock: true })
            else onSelectToken?.(token)
          }}
        >
          <TokenLogo token={token} size={36} hideNetworkBadge />
          <span>
            <strong>BTC {name === 'Lightning' && <Zap aria-hidden size={15} fill="currentColor" />}</strong>
            <small>{label}</small>
          </span>
          {selected && current === name && <Check size={18} aria-hidden />}
        </Asset>
      ))}
    </div>
  )
}
