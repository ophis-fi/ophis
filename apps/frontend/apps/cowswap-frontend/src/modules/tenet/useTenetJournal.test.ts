import { act, renderHook, waitFor } from '@testing-library/react'

import { saveJob, type Job } from './tenetState'
import { progress } from './tenetStatus.service'
import { useTenetJournal } from './useTenetJournal'

jest.mock('./tenetStatus.service', () => ({ progress: jest.fn() }))

const owner = '0x1111111111111111111111111111111111111111'
const saved: Job = {
  owner,
  source: 1,
  destination: 43114,
  amount: '1000',
  asset: 'USAT',
  drop: '0',
  transfer: { fee: '7', nonce: 1 },
}

afterEach(() => saveJob(null))

it('preserves the source message on invalid destination input only for the current job', async () => {
  const guid = '0x42'
  jest
    .mocked(progress)
    .mockResolvedValueOnce({ text: 'Source confirmed', guid })
    .mockRejectedValueOnce(new Error('Invalid receipt'))
    .mockResolvedValue({ text: 'Pending' })
  saveJob(saved)
  const { result } = renderHook(() => useTenetJournal())
  await waitFor(() => expect(result.current.tracking.status?.guid).toBe(guid))
  act(() => result.current.tracking.setDestination('invalid'))
  await waitFor(() => expect(result.current.tracking.status?.text).toMatch(/Waiting for verified receipts/))
  expect(result.current.tracking.status?.guid).toBe(guid)
  expect(result.current.tracking.status?.done).toBeFalsy()
  act(() => result.current.tracking.setDestination(''))
  await waitFor(() => expect(progress).toHaveBeenLastCalledWith(saved, '', ''))
  act(() => saveJob({ ...saved, transfer: { fee: '7', nonce: 2 } }))
  await waitFor(() => expect(result.current.tracking.status?.text).toBe('Pending'))
  expect(result.current.tracking.status?.guid).toBeUndefined()
})
