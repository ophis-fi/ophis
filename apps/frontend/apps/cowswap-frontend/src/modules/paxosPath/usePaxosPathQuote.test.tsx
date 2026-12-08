import { act, renderHook } from '@testing-library/react'

import { owner } from './paxosPath.test-utils'
import { quotePaxosPath } from './paxosPathRoute.service'
import { usePaxosPathQuote } from './usePaxosPathQuote'

jest.mock('./paxosPathRoute.service', () => ({ quotePaxosPath: jest.fn() }))

it('drops a fee failure that arrives after the selection changed, as it drops a late fee', async () => {
  const errors: string[] = []
  const run = (_label: string, action: () => Promise<void>): Promise<void> =>
    action().catch((error: Error) => {
      errors.push(error.message)
    })
  let fail: (error: Error) => void = () => undefined
  jest.mocked(quotePaxosPath).mockReturnValueOnce(
    new Promise((_, reject) => {
      fail = reject
    }),
  )
  const { result, rerender } = renderHook(({ key }) => usePaxosPathQuote(owner, run, key), {
    initialProps: { key: 'USDG 10' },
  })
  let loading: Promise<void> = Promise.resolve()
  act(() => {
    loading = result.current.loadQuote(42161, 4663, 10_000_000n, 'USDG')
  })
  rerender({ key: 'USDG 11' })
  await act(async () => {
    fail(new Error('Paxos PATH is paused on this route'))
    await loading
  })
  expect(errors).toEqual([])
  // For the selection on screen, the same failure is shown.
  jest.mocked(quotePaxosPath).mockRejectedValueOnce(new Error('Paxos PATH is paused on this route'))
  await act(() => result.current.loadQuote(42161, 4663, 11_000_000n, 'USDG'))
  expect(errors).toEqual(['Paxos PATH is paused on this route'])
})
