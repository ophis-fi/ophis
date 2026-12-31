import { useTradeSpenderAddress } from '@cowprotocol/balances-and-allowances'
import { HYPEREVM_RELAYER, HYPEREVM_USDT0 } from '@cowprotocol/common-const'
import { CurrencyAmount, Token } from '@cowprotocol/currency'
import { useWalletInfo } from '@cowprotocol/wallet'

import { renderHook, waitFor } from '@testing-library/react'

import { useTradeApproveCallback } from 'modules/erc20Approve'
import { callWidgetHook } from 'modules/injectedWidget'
import { useShouldZeroApprove, useZeroApprove } from 'modules/zeroApproval'

import * as readiness from 'common/services/assertHyperEvmReady'

import { useApproveCurrency } from './useApproveCurrency'

import { MAX_APPROVE_AMOUNT } from '../constants'
import { useHandleApprovalError } from '../containers/TradeApproveModal/useHandleApprovalError'

jest.mock('../containers/TradeApproveModal/useHandleApprovalError', () => ({ useHandleApprovalError: jest.fn() }))

jest.mock('@cowprotocol/balances-and-allowances', () => ({
  useTradeSpenderAddress: jest.fn(),
}))

jest.mock('@cowprotocol/wallet', () => ({
  useWalletInfo: jest.fn(),
}))

jest.mock('modules/erc20Approve', () => ({
  useTradeApproveCallback: jest.fn(),
}))

jest.mock('modules/injectedWidget', () => ({
  callWidgetHook: jest.fn(),
}))

jest.mock('modules/zeroApproval', () => ({
  useShouldZeroApprove: jest.fn(),
  useZeroApprove: jest.fn(),
}))

const mockUseTradeSpenderAddress = useTradeSpenderAddress as jest.MockedFunction<typeof useTradeSpenderAddress>
const mockUseWalletInfo = useWalletInfo as jest.MockedFunction<typeof useWalletInfo>
const mockUseTradeApproveCallback = useTradeApproveCallback as jest.MockedFunction<typeof useTradeApproveCallback>
const mockCallWidgetHook = callWidgetHook as jest.MockedFunction<typeof callWidgetHook>
const mockUseShouldZeroApprove = useShouldZeroApprove as jest.MockedFunction<typeof useShouldZeroApprove>
const mockUseZeroApprove = useZeroApprove as jest.MockedFunction<typeof useZeroApprove>

describe('useApproveCurrency', () => {
  const mockToken = new Token(1, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 18, 'TEST', 'Test Token')
  const amountToApprove = CurrencyAmount.fromRawAmount(mockToken, '1000000000000000000')
  const account = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
  const spenderAddress = '0x9008d19f58aabd9ed0d60971565aa8510560ab41'
  const approveAmount = BigInt('123')
  const tradeApproveCallback = jest.fn()
  const shouldZeroApprove = jest.fn()
  const zeroApprove = jest.fn()
  const approvalError = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(useHandleApprovalError).mockReturnValue(approvalError)

    mockUseTradeSpenderAddress.mockReturnValue(spenderAddress)
    mockUseWalletInfo.mockReturnValue({ account } as ReturnType<typeof useWalletInfo>)
    mockUseTradeApproveCallback.mockReturnValue(tradeApproveCallback)
    mockCallWidgetHook.mockResolvedValue(true)
    shouldZeroApprove.mockResolvedValue(false)
    mockUseShouldZeroApprove.mockReturnValue(shouldZeroApprove)
    mockUseZeroApprove.mockReturnValue(zeroApprove)
  })

  it('calls approval widget hook before on-chain approval', async () => {
    const { result } = renderHook(() => useApproveCurrency(amountToApprove, true))

    await result.current(approveAmount)

    await waitFor(() => {
      expect(mockCallWidgetHook).toHaveBeenCalledWith('ON_BEFORE_APPROVAL', {
        chainId: mockToken.chainId,
        sellToken: expect.objectContaining({
          address: mockToken.address,
          chainId: mockToken.chainId,
          decimals: mockToken.decimals,
          name: mockToken.name,
          symbol: mockToken.symbol,
        }),
        sellAmount: approveAmount.toString(),
        walletAddress: account,
        spenderAddress,
      })
      expect(tradeApproveCallback).toHaveBeenCalledWith(approveAmount, {
        useModals: true,
        waitForTxConfirmation: true,
      })
    })
  })

  it('blocks an automatic allowance reset while the HyperEVM orderbook is closed', async () => {
    mockUseTradeSpenderAddress.mockReturnValue(HYPEREVM_RELAYER)
    const token = new Token(999, '0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb', 6, 'USDT0')
    const amount = CurrencyAmount.fromRawAmount(token, '1000000')
    const ready = jest.spyOn(readiness, 'assertHyperEvmReady').mockRejectedValueOnce(new Error('Closed'))
    try {
      shouldZeroApprove.mockResolvedValueOnce(true)
      const review = { deadline: Date.now() + 10000 } as const
      const { result } = renderHook(() => useApproveCurrency(amount, true, review))
      expect(mockUseTradeApproveCallback).toHaveBeenCalledWith(token, review)
      expect(useZeroApprove).toHaveBeenCalledWith(token, review)
      await expect(result.current(1_000_000n)).resolves.toBeNull()
      expect(approvalError).toHaveBeenCalledWith(new Error('Closed'))
      expect(ready).toHaveBeenCalledWith(999)
      expect(zeroApprove).not.toHaveBeenCalled()
      expect(tradeApproveCallback).not.toHaveBeenCalled()
    } finally {
      ready.mockRestore()
    }
  })

  it.each([MAX_APPROVE_AMOUNT, 999_999n])(
    'stops an unlimited or mismatched HyperEVM approval before reset (%s)',
    async (amount) => {
      mockUseTradeSpenderAddress.mockReturnValue(HYPEREVM_RELAYER)
      const requested = amount === MAX_APPROVE_AMOUNT ? amount : 1_000_000n
      const { result } = renderHook(() =>
        useApproveCurrency(CurrencyAmount.fromRawAmount(HYPEREVM_USDT0, requested.toString())),
      )
      await expect(result.current(amount)).resolves.toBeNull()
      expect(approvalError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/exact/i) }))
      expect(shouldZeroApprove).not.toHaveBeenCalled()
      expect(zeroApprove).not.toHaveBeenCalled()
      expect(tradeApproveCallback).not.toHaveBeenCalled()
    },
  )

  it('does not run on-chain approval when widget hook blocks it', async () => {
    mockCallWidgetHook.mockResolvedValue(false)

    const { result } = renderHook(() => useApproveCurrency(amountToApprove, true))

    await result.current(approveAmount)

    await waitFor(() => {
      expect(mockCallWidgetHook).toHaveBeenCalled()
      expect(shouldZeroApprove).not.toHaveBeenCalled()
      expect(zeroApprove).not.toHaveBeenCalled()
      expect(tradeApproveCallback).not.toHaveBeenCalled()
    })
  })
})
