import { BigNumber } from '@ethersproject/bignumber'

import { renderHook } from '@testing-library/react'

import { useIsAnySwapAffectedUser } from './useIsAnySwapAffectedUser'

const mockWallet = { chainId: 1, account: '0x0000000000000000000000000000000000000001' }
const mockMulticall = jest.fn()

jest.mock('@cowprotocol/wallet', () => ({ useWalletInfo: () => mockWallet }))
jest.mock('@cowprotocol/multicall', () => ({
  useMultipleContractSingleData: (...args: unknown[]) => mockMulticall(...args),
}))

it('checks AnySwap allowances only on Ethereum and ignores stale allowances after switching networks', () => {
  mockMulticall.mockReturnValue({ data: { results: [[BigNumber.from(1)]] } })
  const { result, rerender } = renderHook(() => useIsAnySwapAffectedUser())
  expect(result.current).toBe(true)
  expect(mockMulticall.mock.lastCall[4]).toEqual([mockWallet.account, '0x6b7a87899490EcE95443e979cA9485CBE7E71522'])

  mockWallet.chainId = 999
  rerender()
  expect(result.current).toBe(false)
  expect(mockMulticall.mock.lastCall[4]).toBeUndefined()
})
