import { useIsOnline, useIsWindowVisible } from '@cowprotocol/common-hooks'

import { act, renderHook } from '@testing-library/react'

import { type PaxosPathTransfer } from './paxosPath.service'
import { savedTransfer as transfer } from './paxosPath.test-utils'
import { getPaxosPathStatus, type PaxosPathStatus } from './paxosPathStatus.service'
import { usePaxosPathStatus } from './usePaxosPathStatus'

jest.mock('@cowprotocol/common-hooks', () => ({ useIsOnline: jest.fn(), useIsWindowVisible: jest.fn() }))
jest.mock('./paxosPathStatus.service', () => ({ getPaxosPathStatus: jest.fn() }))

const pending: PaxosPathStatus = { text: 'pending', sourceConfirmed: true }
const read = jest.mocked(getPaxosPathStatus)
const wait = (ms: number): Promise<void> => act(async () => void jest.advanceTimersByTime(ms))

beforeEach(() => {
  jest.useFakeTimers()
  read.mockReset()
  read.mockResolvedValue(pending)
  jest.mocked(useIsOnline).mockReturnValue(true)
  jest.mocked(useIsWindowVisible).mockReturnValue(true)
})
afterEach(() => jest.useRealTimers())

it('polls at the pace Paxos asks for: 3 seconds first, backing off to 15', async () => {
  const { result, unmount } = renderHook(() => usePaxosPathStatus(transfer))
  await wait(0)
  expect(read).toHaveBeenCalledTimes(1)
  expect(result.current.status).toBe(pending)
  const steps: [number, number][] = [
    [2_999, 1],
    [1, 2],
    [5_000, 3],
    [10_000, 4],
    [14_999, 4],
    [1, 5],
    [15_000, 6],
  ]
  for (const [ms, calls] of steps) {
    await wait(ms)
    expect(read).toHaveBeenCalledTimes(calls)
  }
  unmount()
  await wait(60_000)
  expect(read).toHaveBeenCalledTimes(6)
})

it('pauses while hidden or offline, keeps polling through an error and stops at a final outcome', async () => {
  const { result, rerender } = renderHook(({ transfer }) => usePaxosPathStatus(transfer), {
    initialProps: { transfer },
  })
  await wait(0)
  for (const hook of [useIsWindowVisible, useIsOnline]) {
    jest.mocked(hook).mockReturnValue(false)
    rerender({ transfer })
    await wait(60_000)
    expect(read).toHaveBeenCalledTimes(1)
    expect(result.current.status).toBeNull()
    jest.mocked(hook).mockReturnValue(true)
  }
  read.mockRejectedValueOnce(new Error('Paxos is busy. Try again shortly.'))
  rerender({ transfer })
  await wait(0)
  expect(result.current.error).toBe('Paxos is busy. Try again shortly.')
  read.mockResolvedValue({ ...pending, outcome: 'completed' })
  await wait(3_000)
  expect(result.current).toEqual({ status: { ...pending, outcome: 'completed' }, error: null })
  const calls = read.mock.calls.length
  await wait(60_000)
  expect(read).toHaveBeenCalledTimes(calls)
})

it('reads once and waits for a pasted hash when the wallet returned none', async () => {
  const lost: PaxosPathTransfer = { ...transfer, burnHash: undefined }
  const { result, rerender } = renderHook(({ transfer }) => usePaxosPathStatus(transfer), {
    initialProps: { transfer: lost },
  })
  await wait(60_000)
  expect(read).toHaveBeenCalledTimes(1)
  // A result that arrives for a transfer that has since changed is never shown.
  let resolve: (status: PaxosPathStatus) => void = () => undefined
  read.mockImplementationOnce(() => new Promise((done) => (resolve = done)))
  rerender({ transfer })
  rerender({ transfer: lost })
  await act(async () => resolve({ ...pending, outcome: 'completed' }))
  expect(result.current.status?.outcome).toBeUndefined()
})
