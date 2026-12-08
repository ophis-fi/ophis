import { getDefaultStore } from 'jotai'

import { act, cleanup, renderHook } from '@testing-library/react'
import { queryClientAtom } from 'jotai-tanstack-query'

import { type PaxosPathTransfer } from './paxosPath.service'
import { claimHash, savedTransfer as transfer } from './paxosPath.test-utils'
import { getPaxosPathStatus, type PaxosPathStatus } from './paxosPathStatus.service'
import { usePaxosPathStatus } from './usePaxosPathStatus'

jest.mock('./paxosPathStatus.service', () => ({ getPaxosPathStatus: jest.fn() }))

const pending: PaxosPathStatus = { text: 'pending', sourceConfirmed: true }
const read = jest.mocked(getPaxosPathStatus)
const wait = (ms: number): Promise<void> => act(() => jest.advanceTimersByTimeAsync(ms))
const tracked = (
  initial: PaxosPathTransfer | null = transfer,
): ReturnType<typeof renderHook<ReturnType<typeof usePaxosPathStatus>, { transfer: PaxosPathTransfer | null }>> =>
  renderHook(({ transfer }) => usePaxosPathStatus(transfer), { initialProps: { transfer: initial } })
// What the browser reports when the tab is hidden or the connection drops.
const browser = (event: 'visibilitychange' | 'online' | 'offline', visibility = 'visible'): Promise<void> =>
  act(async () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: visibility })
    window.dispatchEvent(new Event(event))
  })

beforeEach(() => {
  jest.useFakeTimers()
  read.mockReset()
  read.mockResolvedValue(pending)
  getDefaultStore().get(queryClientAtom).clear()
})
afterEach(async () => {
  cleanup()
  await browser('online')
  getDefaultStore().get(queryClientAtom).clear()
  jest.clearAllTimers()
  jest.useRealTimers()
})

it('polls at the pace Paxos asks for: 3 seconds first, backing off to 15', async () => {
  const { result, unmount } = tracked()
  await wait(0)
  expect(read).toHaveBeenCalledTimes(1)
  expect(read).toHaveBeenCalledWith(transfer)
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

it('keeps the last status on screen while hidden, offline or failing, and stops at a final outcome', async () => {
  const { result } = tracked()
  await wait(0)
  // A hidden tab keeps reading, so an authorization Paxos signs meanwhile is kept at once.
  await browser('visibilitychange', 'hidden')
  await wait(3_000)
  expect(read).toHaveBeenCalledTimes(2)
  expect(result.current).toMatchObject({ status: pending, error: null })
  await browser('visibilitychange')

  // Offline, the reads pause and the last status stays on screen.
  await browser('offline')
  const reads = read.mock.calls.length
  await wait(60_000)
  expect(read).toHaveBeenCalledTimes(reads)
  expect(result.current.status).toBe(pending)
  await browser('online')
  await wait(0)
  expect(read).toHaveBeenCalledTimes(reads + 1)

  // A failed read shows its error beside the last status, and the polling goes on.
  read.mockRejectedValueOnce(new Error('Paxos is busy. Try again shortly.'))
  await wait(16_000)
  expect(result.current).toMatchObject({ status: pending, error: 'Paxos is busy. Try again shortly.' })
  // So does a read that got no usable answer from Paxos: it never replaces what is on screen.
  read.mockResolvedValueOnce({ ...pending, text: 'unavailable', paxosUnavailable: true })
  await wait(16_000)
  expect(result.current).toMatchObject({ status: pending, error: expect.stringContaining('no usable answer') })
  const completed: PaxosPathStatus = { ...pending, outcome: 'completed' }
  read.mockResolvedValue(completed)
  await wait(15_000)
  expect(result.current).toMatchObject({ status: completed, error: null })
  const calls = read.mock.calls.length
  await wait(60_000)
  expect(read).toHaveBeenCalledTimes(calls)
  // Asked for, as after a refused dismissal, it reads again whatever the pace.
  await act(async () => void (await result.current.refresh()))
  expect(read).toHaveBeenCalledTimes(calls + 1)
})

it('shows a first read without Paxos, so the receipt is on screen during an outage', async () => {
  const unavailable: PaxosPathStatus = { ...pending, paxosUnavailable: true }
  read.mockResolvedValue(unavailable)
  const { result } = tracked()
  await wait(0)
  expect(result.current).toMatchObject({ status: unavailable, error: null })
})

it('keeps reading a transfer with no hash, and never shows an answer to an earlier question', async () => {
  // The account's transaction counts decide whether it can be dismissed, and they move on.
  const lost: PaxosPathTransfer = { ...transfer, burnHash: undefined }
  const { result, rerender } = tracked(lost)
  await wait(60_000)
  expect(read).toHaveBeenCalledTimes(6)
  // Every saved field is part of the question: an answer still on its way for the transfer as
  // it was is not shown for the transfer as it is now.
  let answer: (status: PaxosPathStatus) => void = () => undefined
  read.mockImplementationOnce(() => new Promise((done) => (answer = done)))
  rerender({ transfer })
  await wait(0)
  expect(result.current.status).toBeNull()
  read.mockResolvedValue({ ...pending, text: 'claim sent' })
  rerender({ transfer: { ...transfer, mintHash: claimHash } })
  await wait(0)
  await act(async () => answer({ ...pending, outcome: 'completed' }))
  await wait(0)
  expect(result.current.status).toEqual({ ...pending, text: 'claim sent' })

  rerender({ transfer: null })
  await wait(60_000)
  expect(result.current).toMatchObject({ status: null, error: null })
})
