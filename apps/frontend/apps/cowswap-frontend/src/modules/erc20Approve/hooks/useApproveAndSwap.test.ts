import { useTradeSpenderAddress } from '@cowprotocol/balances-and-allowances'
import { COW_PROTOCOL_SETTLEMENT_CONTRACT_ADDRESS } from '@cowprotocol/common-utils'
import { SupportedChainId } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, Token } from '@cowprotocol/currency'
import { useWalletInfo } from '@cowprotocol/wallet'
import { TransactionReceipt } from '@ethersproject/abstract-provider'

import { renderHook, waitFor } from '@testing-library/react'

import { useApproveAndSwap } from './useApproveAndSwap'
import { useApproveCurrency } from './useApproveCurrency'
import { useGeneratePermitInAdvanceToTrade } from './useGeneratePermitInAdvanceToTrade'

import { LinguiWrapper } from '../../../../LinguiJestProvider'
import { useTokenSupportsPermit } from '../../permit'
import { MAX_APPROVE_AMOUNT } from '../constants'
import { TradeApproveResult } from '../containers'
import { useUpdateApproveProgressModalState } from '../state'

jest.mock('@cowprotocol/balances-and-allowances', () => ({
  useTradeSpenderAddress: jest.fn(),
}))

jest.mock('@cowprotocol/wallet', () => ({
  useWalletInfo: jest.fn(),
}))

jest.mock('./useApproveCurrency')
jest.mock('./useGeneratePermitInAdvanceToTrade')
jest.mock('../../permit')
jest.mock('../state')

const mockUseTradeSpenderAddress = useTradeSpenderAddress as jest.MockedFunction<typeof useTradeSpenderAddress>
const mockUseWalletInfo = useWalletInfo as jest.MockedFunction<typeof useWalletInfo>
const mockUseApproveCurrency = useApproveCurrency as jest.MockedFunction<typeof useApproveCurrency>
const mockUseGeneratePermitInAdvanceToTrade = useGeneratePermitInAdvanceToTrade as jest.MockedFunction<
  typeof useGeneratePermitInAdvanceToTrade
>
const mockUseTokenSupportsPermit = useTokenSupportsPermit as jest.MockedFunction<typeof useTokenSupportsPermit>
const mockUseUpdateTradeApproveState = useUpdateApproveProgressModalState as jest.MockedFunction<
  typeof useUpdateApproveProgressModalState
>
type WalletInfo = ReturnType<typeof useWalletInfo>

// eslint-disable-next-line max-lines-per-function
describe('useApproveAndSwap', () => {
  const mockToken = new Token(1, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 18, 'TEST', 'Test Token')
  const mockAmount = BigInt('1000000000000000000')
  const mockAccount = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
  const mockSpenderAddress = COW_PROTOCOL_SETTLEMENT_CONTRACT_ADDRESS[SupportedChainId.MAINNET]
  const mockAmountToApprove = CurrencyAmount.fromRawAmount(mockToken, mockAmount.toString())

  const mockOnApproveConfirm = jest.fn()
  const mockHandleApprove = jest.fn()
  const mockGeneratePermitToTrade = jest.fn()
  const mockUpdateTradeApproveState = jest.fn()

  const createMockTransactionReceipt = (): TransactionReceipt => {
    return {
      to: COW_PROTOCOL_SETTLEMENT_CONTRACT_ADDRESS[SupportedChainId.MAINNET],
      from: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
      contractAddress: mockToken.address,
      transactionIndex: 1,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      gasUsed: { toString: () => '21000' } as any,
      logsBloom: '0x',
      blockHash: '0xblockhash',
      transactionHash: '0xtxhash',
      logs: [],
      blockNumber: 123456,
      confirmations: 1,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      cumulativeGasUsed: { toString: () => '21000' } as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      effectiveGasPrice: { toString: () => '1000000000' } as any,
      byzantium: true,
      type: 2,
      status: 1,
    }
  }

  beforeEach(() => {
    jest.clearAllMocks()

    mockUseTradeSpenderAddress.mockReturnValue(mockSpenderAddress)
    mockUseWalletInfo.mockReturnValue({ account: mockAccount } as WalletInfo)
    mockUseApproveCurrency.mockReturnValue(mockHandleApprove)
    mockUseGeneratePermitInAdvanceToTrade.mockReturnValue(mockGeneratePermitToTrade)
    mockUseTokenSupportsPermit.mockReturnValue(false)
    mockUseUpdateTradeApproveState.mockReturnValue(mockUpdateTradeApproveState)
  })

  describe('permit flow', () => {
    it('should handle successful permit signing and call onApproveConfirm', async () => {
      mockUseTokenSupportsPermit.mockReturnValue(true)
      mockGeneratePermitToTrade.mockResolvedValue(true)

      const { result } = renderHook(
        () =>
          useApproveAndSwap({
            amountToApprove: mockAmountToApprove,
            onApproveConfirm: mockOnApproveConfirm,
            ignorePermit: false,
            useModals: true,
          }),
        { wrapper: LinguiWrapper },
      )

      await result.current()

      await waitFor(() => {
        expect(mockGeneratePermitToTrade).toHaveBeenCalled()
        expect(mockOnApproveConfirm).toHaveBeenCalled()
        expect(mockHandleApprove).not.toHaveBeenCalled()
      })
    })

    it('should fall through to on-chain approve when permit signing fails (no silent no-op)', async () => {
      mockUseTokenSupportsPermit.mockReturnValue(true)
      // generatePermitToTrade resolves false on any non-throwing permit failure
      // (swallowed rpc/token error, or the user rejecting the signature).
      mockGeneratePermitToTrade.mockResolvedValue(false)

      const { result } = renderHook(
        () =>
          useApproveAndSwap({
            amountToApprove: mockAmountToApprove,
            onApproveConfirm: mockOnApproveConfirm,
            ignorePermit: false,
            useModals: true,
          }),
        { wrapper: LinguiWrapper },
      )

      await result.current()

      await waitFor(() => {
        expect(mockGeneratePermitToTrade).toHaveBeenCalled()
        // Regression guard: a failed permit must fall through to the on-chain
        // approve, not leave the "Approve and Swap" CTA a silent no-op.
        expect(mockHandleApprove).toHaveBeenCalledWith(mockAmount)
        // handleApprove returns undefined in this test (no tx), so the swap is
        // not confirmed — but the approve path WAS taken.
        expect(mockOnApproveConfirm).not.toHaveBeenCalled()
      })
    })

    it('should not call onApproveConfirm if onApproveConfirm callback is not provided', async () => {
      mockUseTokenSupportsPermit.mockReturnValue(true)
      mockGeneratePermitToTrade.mockResolvedValue(true)

      const { result } = renderHook(
        () =>
          useApproveAndSwap({
            amountToApprove: mockAmountToApprove,
            onApproveConfirm: undefined,
            ignorePermit: false,
            useModals: true,
          }),
        { wrapper: LinguiWrapper },
      )

      await result.current()

      await waitFor(() => {
        expect(mockGeneratePermitToTrade).not.toHaveBeenCalled()
        expect(mockOnApproveConfirm).not.toHaveBeenCalled()
      })
    })

    it('should skip permit flow when ignorePermit is true', async () => {
      mockUseTokenSupportsPermit.mockReturnValue(true)
      const mockTxReceipt = createMockTransactionReceipt()
      const mockResult: TradeApproveResult<TransactionReceipt> = {
        txResponse: mockTxReceipt,
        approvedAmount: BigInt('2000000000000000000'),
      }
      mockHandleApprove.mockResolvedValue(mockResult)

      const { result } = renderHook(
        () =>
          useApproveAndSwap({
            amountToApprove: mockAmountToApprove,
            onApproveConfirm: mockOnApproveConfirm,
            ignorePermit: true,
            useModals: true,
          }),
        { wrapper: LinguiWrapper },
      )

      await result.current()

      await waitFor(() => {
        expect(mockGeneratePermitToTrade).not.toHaveBeenCalled()
        expect(mockHandleApprove).toHaveBeenCalled()
        expect(mockOnApproveConfirm).toHaveBeenCalled()
      })
    })
  })

  describe('approval flow with TradeApproveResult', () => {
    it('should approve and call confirmSwap when approved amount is sufficient', async () => {
      const mockTxReceipt = createMockTransactionReceipt()
      const mockResult: TradeApproveResult<TransactionReceipt> = {
        txResponse: mockTxReceipt,
        approvedAmount: BigInt('2000000000000000000'), // More than required
      }
      mockHandleApprove.mockResolvedValue(mockResult)

      const { result } = renderHook(
        () =>
          useApproveAndSwap({
            amountToApprove: mockAmountToApprove,
            onApproveConfirm: mockOnApproveConfirm,
            ignorePermit: false,
            useModals: true,
          }),
        { wrapper: LinguiWrapper },
      )

      await result.current()

      await waitFor(() => {
        expect(mockHandleApprove).toHaveBeenCalledWith(mockAmount)
        expect(mockOnApproveConfirm).toHaveBeenCalled()
      })
    })

    it('should approve and call confirmSwap when approved amount equals required amount', async () => {
      const mockTxReceipt = createMockTransactionReceipt()
      const mockResult: TradeApproveResult<TransactionReceipt> = {
        txResponse: mockTxReceipt,
        approvedAmount: mockAmount, // Exactly what's required
      }
      mockHandleApprove.mockResolvedValue(mockResult)

      const { result } = renderHook(
        () =>
          useApproveAndSwap({
            amountToApprove: mockAmountToApprove,
            onApproveConfirm: mockOnApproveConfirm,
            ignorePermit: false,
            useModals: true,
          }),
        { wrapper: LinguiWrapper },
      )

      await result.current()

      await waitFor(() => {
        expect(mockHandleApprove).toHaveBeenCalledWith(mockAmount)
        expect(mockOnApproveConfirm).toHaveBeenCalled()
      })
    })

    it('should set error state when approved amount is insufficient', async () => {
      const mockTxReceipt = createMockTransactionReceipt()
      const mockResult: TradeApproveResult<TransactionReceipt> = {
        txResponse: mockTxReceipt,
        approvedAmount: BigInt('500000000000000000'), // Less than required
      }
      mockHandleApprove.mockResolvedValue(mockResult)

      const { result } = renderHook(
        () =>
          useApproveAndSwap({
            amountToApprove: mockAmountToApprove,
            onApproveConfirm: mockOnApproveConfirm,
            ignorePermit: false,
            useModals: true,
          }),
        { wrapper: LinguiWrapper },
      )

      await result.current()

      await waitFor(() => {
        expect(mockHandleApprove).toHaveBeenCalledWith(mockAmount)
        expect(mockUpdateTradeApproveState).toHaveBeenCalledWith({
          error: expect.objectContaining({
            props: expect.objectContaining({
              message: 'Approved amount is not sufficient!',
            }),
          }),
        })
        expect(mockOnApproveConfirm).not.toHaveBeenCalled()
      })
    })

    it('should set error state when approved amount is undefined', async () => {
      const mockTxReceipt = createMockTransactionReceipt()
      const mockResult: TradeApproveResult<TransactionReceipt> = {
        txResponse: mockTxReceipt,
        approvedAmount: undefined,
      }
      mockHandleApprove.mockResolvedValue(mockResult)

      const { result } = renderHook(
        () =>
          useApproveAndSwap({
            amountToApprove: mockAmountToApprove,
            onApproveConfirm: mockOnApproveConfirm,
            ignorePermit: false,
            useModals: true,
          }),
        { wrapper: LinguiWrapper },
      )

      await result.current()

      await waitFor(() => {
        expect(mockHandleApprove).toHaveBeenCalledWith(mockAmount)
        expect(mockUpdateTradeApproveState).toHaveBeenCalledWith({
          error: expect.objectContaining({
            props: expect.objectContaining({
              message: 'Approved amount is not sufficient!',
            }),
          }),
        })
        expect(mockOnApproveConfirm).not.toHaveBeenCalled()
      })
    })

    it('should approve exactly the supplied amount', async () => {
      const mockTxReceipt = createMockTransactionReceipt()
      const mockResult: TradeApproveResult<TransactionReceipt> = {
        txResponse: mockTxReceipt,
        approvedAmount: mockAmount,
      }
      mockHandleApprove.mockResolvedValue(mockResult)

      const { result } = renderHook(
        () =>
          useApproveAndSwap({
            amountToApprove: mockAmountToApprove,
            onApproveConfirm: mockOnApproveConfirm,
            ignorePermit: false,
            useModals: true,
          }),
        { wrapper: LinguiWrapper },
      )

      await result.current()

      await waitFor(() => {
        expect(mockHandleApprove).toHaveBeenCalledWith(mockAmount)
        expect(mockOnApproveConfirm).toHaveBeenCalled()
      })
    })
  })

  describe('no transaction or confirmSwap', () => {
    it('should not call confirmSwap when transaction is null', async () => {
      mockHandleApprove.mockResolvedValue(null)

      const { result } = renderHook(
        () =>
          useApproveAndSwap({
            amountToApprove: mockAmountToApprove,
            onApproveConfirm: mockOnApproveConfirm,
            ignorePermit: false,
            useModals: true,
          }),
        { wrapper: LinguiWrapper },
      )

      await result.current()

      await waitFor(() => {
        expect(mockHandleApprove).toHaveBeenCalledWith(mockAmount)
        expect(mockOnApproveConfirm).not.toHaveBeenCalled()
      })
    })

    it('should not call confirmSwap when transaction is undefined', async () => {
      mockHandleApprove.mockResolvedValue(undefined)

      const { result } = renderHook(
        () =>
          useApproveAndSwap({
            amountToApprove: mockAmountToApprove,
            onApproveConfirm: mockOnApproveConfirm,
            ignorePermit: false,
            useModals: true,
          }),
        { wrapper: LinguiWrapper },
      )

      await result.current()

      await waitFor(() => {
        expect(mockHandleApprove).toHaveBeenCalledWith(mockAmount)
        expect(mockOnApproveConfirm).not.toHaveBeenCalled()
      })
    })

    it('should not call confirmSwap when confirmSwap callback is not provided', async () => {
      const mockTxReceipt = createMockTransactionReceipt()
      const mockResult: TradeApproveResult<TransactionReceipt> = {
        txResponse: mockTxReceipt,
        approvedAmount: mockAmount,
      }
      mockHandleApprove.mockResolvedValue(mockResult)

      const { result } = renderHook(
        () =>
          useApproveAndSwap({
            amountToApprove: mockAmountToApprove,
            onApproveConfirm: undefined,
            ignorePermit: false,
            useModals: true,
          }),
        { wrapper: LinguiWrapper },
      )

      await result.current()

      await waitFor(() => {
        expect(mockHandleApprove).toHaveBeenCalledWith(mockAmount)
        expect(mockOnApproveConfirm).not.toHaveBeenCalled()
      })
    })
  })

  describe('useModals parameter', () => {
    it('forwards the reviewed deadline with useModals=true to useApproveCurrency', () => {
      const review = { deadline: 2000 }
      renderHook(
        () =>
          useApproveAndSwap({
            amountToApprove: mockAmountToApprove,
            onApproveConfirm: mockOnApproveConfirm,
            ignorePermit: false,
            useModals: true,
            review,
          }),
        { wrapper: LinguiWrapper },
      )

      expect(mockUseApproveCurrency).toHaveBeenCalledWith(mockAmountToApprove, true, review)
    })

    it('should pass useModals=false to useApproveCurrency', () => {
      renderHook(
        () =>
          useApproveAndSwap({
            amountToApprove: mockAmountToApprove,
            onApproveConfirm: mockOnApproveConfirm,
            ignorePermit: false,
            useModals: false,
          }),
        { wrapper: LinguiWrapper },
      )

      expect(mockUseApproveCurrency).toHaveBeenCalledWith(mockAmountToApprove, false, undefined)
    })

    it('should pass useModals=undefined to useApproveCurrency when not specified', () => {
      renderHook(
        () =>
          useApproveAndSwap({
            amountToApprove: mockAmountToApprove,
            onApproveConfirm: mockOnApproveConfirm,
            ignorePermit: false,
          }),
        { wrapper: LinguiWrapper },
      )

      expect(mockUseApproveCurrency).toHaveBeenCalledWith(mockAmountToApprove, undefined, undefined)
    })
  })

  it.each([6, 18])('passes an exact 10-token approval to the wallet with %i decimals', async (decimals) => {
    const token = new Token(10, mockToken.address, decimals, 'TEST')
    const amount = CurrencyAmount.fromRawAmount(token, (10n * 10n ** BigInt(decimals)).toString())
    const { result } = renderHook(() => useApproveAndSwap({ amountToApprove: amount }), { wrapper: LinguiWrapper })

    await result.current()

    expect(mockHandleApprove).toHaveBeenCalledWith(10n * 10n ** BigInt(decimals))
  })

  it('preserves an explicitly supplied unlimited approval', async () => {
    const amount = CurrencyAmount.fromRawAmount(mockToken, MAX_APPROVE_AMOUNT.toString())
    const { result } = renderHook(() => useApproveAndSwap({ amountToApprove: amount }), { wrapper: LinguiWrapper })

    await result.current()

    expect(mockHandleApprove).toHaveBeenCalledWith(MAX_APPROVE_AMOUNT)
  })

  it('does not sign or raise the limit when the refreshed quote needs more', async () => {
    mockUseTokenSupportsPermit.mockReturnValue(true)
    const { result } = renderHook(
      () =>
        useApproveAndSwap({
          amountToApprove: mockAmountToApprove,
          minAmountToSignForSwap: CurrencyAmount.fromRawAmount(mockToken, (mockAmount + 1n).toString()),
          onApproveConfirm: mockOnApproveConfirm,
        }),
      { wrapper: LinguiWrapper },
    )

    await result.current()

    expect(mockHandleApprove).not.toHaveBeenCalled()
    expect(mockGeneratePermitToTrade).not.toHaveBeenCalled()
    expect(mockOnApproveConfirm).not.toHaveBeenCalled()
    expect(mockUpdateTradeApproveState).toHaveBeenCalledWith({ error: expect.anything() })
  })

  describe('error handling', () => {
    it('should propagate errors from handleApprove', async () => {
      const mockError = new Error('Approval failed')
      mockHandleApprove.mockRejectedValue(mockError)

      const { result } = renderHook(
        () =>
          useApproveAndSwap({
            amountToApprove: mockAmountToApprove,
            onApproveConfirm: mockOnApproveConfirm,
            ignorePermit: false,
            useModals: true,
          }),
        { wrapper: LinguiWrapper },
      )

      await expect(result.current()).rejects.toThrow('Approval failed')

      expect(mockHandleApprove).toHaveBeenCalledWith(mockAmount)
      expect(mockOnApproveConfirm).not.toHaveBeenCalled()
    })

    it('should display permit errors without requesting an approval', async () => {
      mockUseTokenSupportsPermit.mockReturnValue(true)
      const mockError = new Error('Permit generation failed')
      mockGeneratePermitToTrade.mockRejectedValue(mockError)

      const { result } = renderHook(
        () =>
          useApproveAndSwap({
            amountToApprove: mockAmountToApprove,
            onApproveConfirm: mockOnApproveConfirm,
            ignorePermit: false,
            useModals: true,
          }),
        { wrapper: LinguiWrapper },
      )

      await expect(result.current()).resolves.toBeUndefined()

      expect(mockUpdateTradeApproveState).toHaveBeenCalledWith({ error: 'Permit generation failed' })
      expect(mockGeneratePermitToTrade).toHaveBeenCalled()
      expect(mockHandleApprove).not.toHaveBeenCalled()
      expect(mockOnApproveConfirm).not.toHaveBeenCalled()
    })
  })
})
