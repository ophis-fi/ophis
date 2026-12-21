import { ReactElement, ReactNode } from 'react'

import { Currency, CurrencyAmount, Fraction } from '@cowprotocol/currency'
import { TokenLogo } from '@cowprotocol/tokens'
import { FiatAmount, TokenAmount as LibTokenAmount, TokenAmountProps as LibTokenAmountProps } from '@cowprotocol/ui'

import * as styledEl from './TokenAmountDisplay.styled'

export interface TokenAmountDisplayProps {
  currencyAmount: CurrencyAmount<Currency> | Fraction | null
  symbol?: string
  displaySymbol?: boolean
  fullPrecision?: boolean
  usdValue?: Fraction | null
  status?: styledEl.StatusColor
  libTokenAmountProps?: Omit<LibTokenAmountProps, 'amount' | 'tokenSymbol' | 'hideTokenSymbol'>
  hideTokenIcon?: boolean
  children?: ReactNode
}

export function TokenAmountDisplay({
  currencyAmount,
  symbol,
  displaySymbol,
  fullPrecision,
  usdValue,
  status,
  libTokenAmountProps,
  children,
  hideTokenIcon = false,
}: TokenAmountDisplayProps): ReactElement | null {
  if (!currencyAmount) {
    return null
  }

  const token = 'currency' in currencyAmount ? currencyAmount.currency : undefined

  return (
    <styledEl.AmountWithTokenIcon colorVariant={status}>
      {children}
      {!hideTokenIcon && token && <TokenLogo token={token} size={18} />}
      <LibTokenAmount
        amount={currencyAmount}
        tokenSymbol={displaySymbol ? (token ?? { symbol }) : undefined}
        hideTokenSymbol={false}
        fullPrecision={fullPrecision}
        {...libTokenAmountProps}
      />
      {usdValue && <FiatAmount amount={usdValue} withParentheses />}
    </styledEl.AmountWithTokenIcon>
  )
}
