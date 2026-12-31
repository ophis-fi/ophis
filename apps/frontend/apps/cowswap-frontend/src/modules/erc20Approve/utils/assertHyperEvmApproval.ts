import { HYPEREVM_RELAYER, HYPEREVM_USDT0, isHyperEvmCurrency } from '@cowprotocol/common-const'
import { areAddressesEqual } from '@cowprotocol/cow-sdk'
import type { Currency } from '@cowprotocol/currency'

import { MAX_APPROVE_AMOUNT } from '../constants'

// Order history can request an unlimited allowance without going through the swap form.
export function assertHyperEvmApproval(token: Currency, spender: string, amount: bigint, expected?: bigint): void {
  if (!isHyperEvmCurrency(token) || amount === 0n) return
  if (
    !HYPEREVM_USDT0.equals(token) ||
    !areAddressesEqual(spender, HYPEREVM_RELAYER) ||
    amount < 0n ||
    amount >= MAX_APPROVE_AMOUNT ||
    (expected !== undefined && amount !== expected)
  ) {
    throw new Error('Return to Swap to approve the exact USDT0 amount on HyperEVM.')
  }
}
