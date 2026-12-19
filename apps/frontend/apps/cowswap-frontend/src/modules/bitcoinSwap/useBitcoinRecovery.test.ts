import { act, renderHook, waitFor } from '@testing-library/react'

import { unlock, type HistoryEntry, type Session } from './bitcoinSession.service'
import { useBitcoinRecovery } from './useBitcoinRecovery'

jest.mock('./bitcoinSession.service', () => ({ unlock: jest.fn() }))

it('discards a poll that finishes after a newer action', async () => {
  jest.useFakeTimers()
  const read = jest.fn().mockResolvedValue([])
  const session = { read, close: jest.fn() } as unknown as Session
  jest.mocked(unlock).mockResolvedValue(session)
  const { result, unmount } = renderHook(useBitcoinRecovery, { initialProps: { close: jest.fn() } })
  try {
    act(() => result.current.run(() => result.current.start('test')))
    await waitFor(() => expect(result.current.session).toBe(session))
    let complete: (value: HistoryEntry[]) => void = () => undefined
    read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        }),
    )
    await act(async () => jest.advanceTimersByTimeAsync(15000))
    expect(read).toHaveBeenLastCalledWith(true)
    const updated = [{ id: 'current', unverified: true }]
    read.mockResolvedValueOnce(updated)
    act(() => result.current.run(async () => undefined))
    await waitFor(() => expect(result.current.orders).toEqual(updated))
    await act(async () => complete([{ id: 'old', unverified: true }]))
    expect(result.current.orders).toEqual(updated)
  } finally {
    unmount()
    jest.useRealTimers()
  }
})

it.each(['manual', 'background'])('locks on inactivity even while a %s status request is stalled', async (mode) => {
  jest.useFakeTimers()
  const close = jest.fn()
  const read = jest
    .fn()
    .mockResolvedValueOnce([])
    .mockImplementation(() => new Promise(() => undefined))
  const session = { read, close: jest.fn() } as unknown as Session
  jest.mocked(unlock).mockResolvedValue(session)
  const { result, unmount } = renderHook(useBitcoinRecovery, { initialProps: { close } })
  try {
    act(() => result.current.run(() => result.current.start('test')))
    await waitFor(() => expect(result.current.session).toBe(session))
    if (mode === 'manual') {
      act(() => result.current.refresh())
      expect(read).toHaveBeenLastCalledWith(true)
      expect(result.current.busy).toBe(false)
      expect(result.current.running.current).toBe(false)
    }
    await act(async () => jest.advanceTimersByTimeAsync(14 * 60000))
    expect(close).not.toHaveBeenCalled()
    await act(async () => jest.advanceTimersByTimeAsync(60000))
    expect(close).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledTimes(2)
  } finally {
    unmount()
    jest.useRealTimers()
  }
  expect(session.close).toHaveBeenCalledTimes(1)
})
