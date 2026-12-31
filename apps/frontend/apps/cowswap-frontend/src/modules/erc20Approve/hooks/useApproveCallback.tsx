import { useCallback } from 'react'

import { isHyperEvmCurrency } from '@cowprotocol/common-const'
import { calculateGasMargin, getIsNativeToken } from '@cowprotocol/common-utils'
import { Erc20 } from '@cowprotocol/cowswap-abis'
import { Currency, CurrencyAmount } from '@cowprotocol/currency'
import { useWalletProvider } from '@cowprotocol/wallet-provider'
import { BigNumber } from '@ethersproject/bignumber'
import { TransactionResponse } from '@ethersproject/providers'

import { useLingui } from '@lingui/react/macro'

import { useTransactionAdder } from 'legacy/state/enhancedTransactions/hooks'

import { GAS_LIMIT_DEFAULT } from 'common/constants/common'
import { useTokenContract } from 'common/hooks/useContract'
import { assertHyperEvmDeadline, assertHyperEvmReady } from 'common/services/assertHyperEvmReady'

import { assertHyperEvmApproval } from '../utils/assertHyperEvmApproval'

export async function estimateApprove(
  tokenContract: Erc20,
  spender: string,
  amountToApprove: bigint,
): Promise<{
  approveAmount: BigNumber | string
  gasLimit: BigNumber
}> {
  const approveAmount = amountToApprove.toString()

  try {
    return {
      approveAmount,
      gasLimit: await tokenContract.estimateGas.approve(spender, approveAmount),
    }
  } catch (error) {
    console.error(
      '[useApproveCallbackMod] Error estimating gas for approval. Using default gas limit ' +
        GAS_LIMIT_DEFAULT.toString(),
      error,
    )

    return {
      approveAmount,
      gasLimit: GAS_LIMIT_DEFAULT,
    }
  }
}

export interface ApprovalReview {
  readonly deadline: number | undefined
}

function checkApprovalDeadline(token: Currency, amount: bigint, review: ApprovalReview | undefined): void {
  if (!isHyperEvmCurrency(token)) return
  // A standalone revocation has no quote. An automatic reset is part of the reviewed swap.
  if (amount === 0n && !review) return
  assertHyperEvmDeadline(review?.deadline)
}

export function useApproveCallback(
  currency: Currency | undefined,
  spender?: string,
  review?: ApprovalReview,
): (amountToApprove: CurrencyAmount<Currency> | bigint, summary?: string) => Promise<TransactionResponse | undefined> {
  const token = currency && !getIsNativeToken(currency) ? currency : undefined
  const { contract: tokenContract, chainId: tokenChainId } = useTokenContract(token?.address)
  const provider = useWalletProvider()
  const addTransaction = useTransactionAdder()
  const { t } = useLingui()

  return useCallback(
    async (amount: CurrencyAmount<Currency> | bigint) => {
      const amountToApprove = amount instanceof CurrencyAmount ? BigInt(amount.quotient.toString()) : amount
      const tokenSymbol = token?.symbol

      const summary = amountToApprove > 0n ? t`Approve ${tokenSymbol}` : t`Revoke ${tokenSymbol} approval`
      const amountToApproveStr = '0x' + amountToApprove.toString(16)

      if (!tokenChainId || !token || token.chainId !== tokenChainId || !tokenContract || !spender || !provider) {
        console.error('Wrong input for approve: ', { tokenChainId, token, tokenContract, amountToApproveStr, spender })
        return
      }

      if (amount instanceof CurrencyAmount && !amount.currency.equals(token)) {
        throw new Error(t`Approval token does not match the selected token`)
      }

      assertHyperEvmApproval(token, spender, amountToApprove)
      checkApprovalDeadline(token, amountToApprove, review)
      const estimation = await estimateApprove(tokenContract, spender, amountToApprove)
      const transaction = await tokenContract.populateTransaction.approve(spender, estimation.approveAmount, {
        gasLimit: calculateGasMargin(estimation.gasLimit),
      })
      if (amountToApprove > 0n) await assertHyperEvmReady(token.chainId)
      // getChainId() can return ethers' fixed network after the wallet switches.
      if (Number(await provider.send('eth_chainId', [])) !== token.chainId) {
        throw new Error(t`Wallet network changed. Please retry.`)
      }
      checkApprovalDeadline(token, amountToApprove, review)
      return tokenContract.signer
        .sendTransaction({ ...transaction, chainId: token.chainId })
        .then((response: TransactionResponse) => {
          addTransaction({
            hash: response.hash,
            summary,
            approval: { tokenAddress: token.address, spender, amount: amountToApproveStr },
          })
          return response
        })
    },
    [token, t, tokenChainId, tokenContract, spender, provider, addTransaction, review],
  )
}
