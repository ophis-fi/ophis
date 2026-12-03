import {
  type OphisWalletHolding,
  getOphisNativeSellFeeCap,
  formatOphisSolanaAmount,
  solanaAddress,
} from '@ophis/solana-sdk'

import { minimumSolanaBuyAmount, type NativeSolanaReview } from './trade.service'

function spendableAfterReserve(balance?: bigint, reserve?: bigint): bigint | undefined {
  if (balance === undefined || reserve === undefined) return undefined
  return balance > reserve ? balance - reserve : 0n
}

function remainingFee(cap: bigint, credited: bigint): bigint {
  return cap > credited ? cap - credited : 0n
}

function maxNativeSell(available: bigint, buy: ReturnType<typeof solanaAddress>, returnedBeforeFee: bigint): bigint {
  // The cap scales with the amount sold. Deposits that return before collection can pay it.
  let lower = 0n
  let upper = available
  while (lower < upper) {
    const amount = (lower + upper + 1n) / 2n
    if (amount + remainingFee(getOphisNativeSellFeeCap(amount, buy), returnedBeforeFee) <= available) lower = amount
    else upper = amount - 1n
  }
  return lower
}

export function holdingBalance(
  holding: OphisWalletHolding | undefined,
  known: boolean,
  native: boolean,
): {
  balance: string
  precision?: number
  atoms?: bigint
} {
  return {
    balance: holding ? formatOphisSolanaAmount(holding.atoms, holding.decimals) : '0',
    precision: holding?.decimals ?? (native ? 9 : undefined),
    atoms: known ? (holding?.atoms ?? 0n) : undefined,
  }
}

function extraSolNeeded(required?: bigint, balance?: bigint): bigint | undefined {
  return required !== undefined && balance !== undefined && required > balance ? required - balance : undefined
}

export function quotedNativeFees(
  review: NativeSolanaReview | null,
  returnedBeforeFee: bigint,
): { cap?: bigint; upfront: bigint } {
  const terms = review?.quote.quote.nativeProtocolFee
  if (!review || !terms) return { upfront: 0n }
  const cap = BigInt(terms.maxLamports)
  // SOL proceeds arrive before Ophis collects its fee. Wrapped SOL stays in the token account.
  const proceeds = review.form.buyMint === 'SOL' ? minimumSolanaBuyAmount(review) : 0n
  return { cap, upfront: remainingFee(cap, proceeds + returnedBeforeFee) }
}

interface SellBudget {
  spendable?: bigint
  maximumForEnteredAmount?: bigint
  reserve?: bigint
  solShortfall?: bigint
}

export function nativeSellBudget(
  balance: bigint | undefined,
  fixed: bigint | undefined,
  buyWithNativeFee: string | undefined,
  quotedCap: bigint | undefined,
  returnedBeforeFee: bigint,
): SellBudget {
  if (fixed === undefined || balance === undefined)
    return { reserve: fixed, maximumForEnteredAmount: spendableAfterReserve(balance, 1n) }
  const available = balance > fixed ? balance - fixed : 0n
  const spendable = buyWithNativeFee
    ? maxNativeSell(available, solanaAddress(buyWithNativeFee), returnedBeforeFee)
    : available
  const reserve = fixed + (quotedCap === undefined ? available - spendable : remainingFee(quotedCap, returnedBeforeFee))
  return { reserve, spendable, maximumForEnteredAmount: spendableAfterReserve(balance, reserve) }
}

export function tokenSellBudget(
  tokenBalance: bigint | undefined,
  nativeBalance: bigint | undefined,
  fixed: bigint | undefined,
  upfrontFee: bigint,
): SellBudget {
  const required = fixed === undefined ? undefined : fixed + upfrontFee
  return {
    spendable: tokenBalance,
    maximumForEnteredAmount: tokenBalance,
    solShortfall: extraSolNeeded(required, nativeBalance),
  }
}
