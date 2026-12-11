import { ReactNode } from 'react'

import type { CircleTokenIdentity } from '@cowprotocol/common-const'
import { AdditionalTargetChainId } from '@cowprotocol/cow-sdk'
import { AssetBadgeTooltip, circleAddressSource } from '@cowprotocol/ui'

import { t } from '@lingui/core/macro'

import { STOCK_LABELS, isStockIssuer, publishedStablecoin, type Verification } from './verifiedAsset'

export function SunriseListingBadge({ mint, symbol }: { mint: string; symbol: string }): ReactNode {
  return (
    <AssetBadgeTooltip
      badgeLabel="Sunrise"
      label={t`Listed on Sunrise`}
      description={t`Backpack Securities issued this tokenized stock. Sunrise lists this Solana address for ${symbol}.`}
      source={{ href: `https://app.sunrise.xyz/tokens/${encodeURIComponent(mint)}`, label: t`View listing on Sunrise` }}
    />
  )
}

interface VerifiedAssetBadgeProps {
  verified: Verification | undefined
  token: CircleTokenIdentity
}

export function VerifiedAssetBadge({ verified, token }: VerifiedAssetBadgeProps): ReactNode {
  if (!verified || verified === 'circleSymbol' || verified === 'mismatch') return null
  if (isStockIssuer(verified)) {
    const provider = STOCK_LABELS[verified]
    const description =
      verified === 'wrappedXStocks'
        ? t`This address identifies a wrapped xStocks token on this network.`
        : verified === 'bridgedOndo'
          ? t`This address identifies a bridged Ondo token on this network.`
          : t`Token address verified against the ${provider} stock catalog.`
    return <AssetBadgeTooltip badgeLabel={provider} label={provider} description={description} />
  }
  if (verified === 'native') {
    return <AssetBadgeTooltip label={t`Native currency`} description={t`This currency is used to pay network fees.`} />
  }
  const symbol = publishedStablecoin(token)?.[2]
  const solanaSymbol = token.chainId === AdditionalTargetChainId.SOLANA ? symbol : undefined
  const source =
    verified === 'Circle'
      ? circleAddressSource(symbol)
      : verified === 'Tether'
        ? { href: 'https://tether.to/en/supported-protocols/', label: t`View Tether’s token addresses` }
        : undefined
  return (
    <AssetBadgeTooltip
      label={verified === 'Circle' ? t`Official Circle token` : t`Official ${verified} token`}
      description={
        solanaSymbol
          ? t`${verified} lists this address for ${solanaSymbol} on Solana.`
          : t`Address verified against the token list published by ${verified}.`
      }
      source={source}
    />
  )
}
