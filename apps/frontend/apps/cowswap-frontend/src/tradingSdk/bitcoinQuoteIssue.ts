import { getCurrencyAddress } from '@cowprotocol/common-utils'
import { AdditionalTargetChainId, areAddressesEqual, OrderKind } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, type Currency } from '@cowprotocol/currency'
import { BridgeProviderQuoteError, BridgeQuoteErrors, type QuoteBridgeRequest } from '@cowprotocol/sdk-bridging'

// The SDK must never return a quote with a posting callback for a dry run.
export class BitcoinQuoteIssue extends BridgeProviderQuoteError {
  constructor(
    readonly reason: 'authentication' | 'unavailable' | 'preview',
    readonly sats?: string,
    readonly seconds?: number,
    readonly withdrawal?: string,
  ) {
    super(BridgeQuoteErrors.QUOTE_ERROR)
  }
}

export class BitcoinPreview extends BitcoinQuoteIssue {
  private readonly received = Date.now()
  private readonly source: Pick<QuoteBridgeRequest, 'sellTokenChainId' | 'sellTokenAddress' | 'amount' | 'receiver'>

  constructor(
    sats: string,
    { sellTokenChainId, sellTokenAddress, amount, receiver }: QuoteBridgeRequest,
    seconds?: number,
    withdrawal?: string,
  ) {
    super('preview', sats, seconds, withdrawal)
    this.source = { sellTokenChainId, sellTokenAddress, amount, receiver }
  }

  static details(issue: unknown): { seconds?: number; withdrawal?: string } {
    return issue instanceof BitcoinPreview ? { seconds: issue.seconds, withdrawal: issue.withdrawal } : {}
  }

  static payout(
    issue: unknown,
    amount: CurrencyAmount<Currency> | null | undefined,
    output: Currency | null | undefined,
    recipient: string | null | undefined,
    kind: OrderKind | undefined,
  ): CurrencyAmount<Currency> | null {
    if (
      !(issue instanceof BitcoinPreview) ||
      !amount ||
      !issue.sats ||
      output?.chainId !== AdditionalTargetChainId.BITCOIN
    )
      return null
    const matched = [
      kind === OrderKind.SELL,
      Date.now() - issue.received < 30000,
      amount.currency.chainId === issue.source.sellTokenChainId,
      areAddressesEqual(getCurrencyAddress(amount.currency), issue.source.sellTokenAddress),
      amount.quotient.toString() === issue.source.amount.toString(),
      issue.source.receiver ? !!recipient && areAddressesEqual(issue.source.receiver, recipient) : !recipient,
    ]
    return matched.every(Boolean) ? CurrencyAmount.fromRawAmount(output, issue.sats) : null
  }
}
