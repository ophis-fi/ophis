import { t } from '@lingui/core/macro'

export function circleAddressSource(symbol?: string): { href: string; label: string } | undefined {
  const ticker = symbol?.toLowerCase()
  if (ticker !== 'usdc' && ticker !== 'eurc') return undefined
  return {
    href: `https://developers.circle.com/stablecoins/${ticker}-contract-addresses`,
    label: t`View Circle’s token addresses`,
  }
}
