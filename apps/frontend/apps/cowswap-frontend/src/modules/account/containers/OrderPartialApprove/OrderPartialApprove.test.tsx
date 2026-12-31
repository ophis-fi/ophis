import { HYPEREVM_USDT0 } from '@cowprotocol/common-const'
import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { render } from '@testing-library/react'

import {
  MAX_APPROVE_AMOUNT,
  PartialApproveAmountModal,
  TradeApproveButton,
  TradeApproveToggle,
  useIsPartialApproveSelectedByUser,
  usePartialApproveAmountModalState,
} from 'modules/erc20Approve'

import { OrderPartialApprove } from './OrderPartialApprove'

jest.mock('modules/erc20Approve', () => ({
  MAX_APPROVE_AMOUNT: (1n << 256n) - 1n,
  ActiveOrdersWithAffectedPermit: () => null,
  PartialApproveAmountModal: jest.fn(() => null),
  TradeApproveButton: jest.fn(() => null),
  TradeApproveToggle: jest.fn(() => null),
  useIsPartialApprovalModeSelected: () => true,
  useIsPartialApproveSelectedByUser: jest.fn(),
  usePartialApproveAmountModalState: jest.fn(() => ({ isModalOpen: false })),
  useUpdatePartialApproveAmountModalState: () => jest.fn(),
}))

it('submits the selected finite or unlimited allowance while retaining the finite toggle amount', () => {
  const token = new Token(1, '0x1234567890123456789012345678901234567890', 6, 'USDC')
  const amount = CurrencyAmount.fromRawAmount(token, '10000000')
  const selected = jest.mocked(useIsPartialApproveSelectedByUser)
  selected.mockReturnValue(true)
  const { rerender } = render(<OrderPartialApprove amountToApprove={amount} isPartialApproveEnabledBySettings />)

  expect(jest.mocked(TradeApproveButton).mock.lastCall?.[0].amountToApprove.quotient.toString()).toBe('10000000')
  selected.mockReturnValue(false)
  rerender(<OrderPartialApprove amountToApprove={amount} isPartialApproveEnabledBySettings />)

  expect(jest.mocked(TradeApproveButton).mock.lastCall?.[0].amountToApprove.quotient.toString()).toBe(
    MAX_APPROVE_AMOUNT.toString(),
  )
  expect(jest.mocked(TradeApproveToggle).mock.lastCall?.[0].amountToApprove).toBe(amount)
})

it.each([true, false])('keeps the original HyperEVM amount with partial approval set to %s', (selected) => {
  jest.clearAllMocks()
  const amount = CurrencyAmount.fromRawAmount(HYPEREVM_USDT0, '1303360')
  const amountSetByUser = CurrencyAmount.fromRawAmount(HYPEREVM_USDT0, '2000000')
  jest.mocked(useIsPartialApproveSelectedByUser).mockReturnValue(selected)
  jest.mocked(usePartialApproveAmountModalState).mockReturnValueOnce({ isModalOpen: selected, amountSetByUser })
  render(<OrderPartialApprove amountToApprove={amount} isPartialApproveEnabledBySettings />)

  expect(PartialApproveAmountModal).not.toHaveBeenCalled()
  expect(TradeApproveToggle).not.toHaveBeenCalled()
  expect(jest.mocked(TradeApproveButton).mock.lastCall?.[0].amountToApprove).toBe(amount)
})
