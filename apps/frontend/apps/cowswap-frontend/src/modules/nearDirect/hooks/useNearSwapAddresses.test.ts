import { renderHook } from '@testing-library/react'

import { useNearSwapAddresses } from './useNearSwapAddresses'

import fixture from '../fixtures/monadDeposit.json'

let mockLoading = false
let mockIntegrityError = false
const mockAddress = fixture.response.quoteRequest.recipient
jest.mock('common/hooks/useOphisNameResolution', () => ({
  useOphisNameResolution: (value: string, chainId: number) => ({
    address: value === 'owner.eth' && chainId === 1 ? mockAddress : value,
    loading: mockLoading,
    integrityError: mockIntegrityError,
  }),
}))

it('uses the resolved address and blocks unresolved or invalid recipients', () => {
  const { result, rerender } = renderHook(
    ({ recipient }) =>
      useNearSwapAddresses(fixture.source, fixture.destination, fixture.response.quoteRequest.refundTo, recipient),
    { initialProps: { recipient: 'owner.eth' } },
  )
  expect(result.current.recipient).toBe(mockAddress)
  expect(result.current.refundTo).toBe(fixture.response.quoteRequest.refundTo)
  mockLoading = true
  rerender({ recipient: 'owner.eth' })
  expect(result.current.recipient).toBe('')
  mockLoading = false
  mockIntegrityError = true
  rerender({ recipient: 'owner.eth' })
  expect(result.current.recipient).toBe('')
  mockIntegrityError = false
  rerender({ recipient: 'invalid-address' })
  expect(result.current.recipient).toBe('')
})

it('resolves a mainnet payout without the NEAR catalogue and never falls back to an unresolved name', () => {
  const { result, rerender } = renderHook(
    ({ recipient, chain }) => useNearSwapAddresses(undefined, undefined, '', recipient, chain),
    { initialProps: { recipient: 'owner.eth', chain: 1 } },
  )
  expect(result.current.recipient).toBe(mockAddress)
  rerender({ recipient: 'owner.eth', chain: 42161 })
  expect(result.current.recipient).toBe('')
  rerender({ recipient: mockAddress, chain: 42161 })
  expect(result.current.recipient).toBe(mockAddress)
})
