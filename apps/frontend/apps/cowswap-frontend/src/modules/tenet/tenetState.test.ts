import { locked, readJob, saveJob, type Job } from './tenetState'

const owner = '0x1111111111111111111111111111111111111111'
const swap: NonNullable<Job['swap']> = {
  uid: '0x' + '31'.repeat(56),
  sell: owner,
  sellAmount: '20000000',
  minimum: '1000',
}
const job: Job = { source: 1, destination: 137, asset: 'XAUT0', owner, amount: '1000', drop: '0', swap }
const key = 'ophis.tenet.v1'
const previous = Object.getOwnPropertyDescriptor(navigator, 'locks')

afterEach(() => {
  localStorage.removeItem(key)
  if (previous) Object.defineProperty(navigator, 'locks', previous)
  else Reflect.deleteProperty(navigator, 'locks')
})

function locks(available: boolean): void {
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (_key: string, _options: unknown, run: (lock: unknown) => Promise<void>) => run(available ? {} : null),
    },
  })
}

it('keeps the swap intent on an ambiguous order response until explicit clear', async () => {
  locks(true)
  await expect(
    locked(null, async () => {
      saveJob(job)
      throw new Error('offline')
    }),
  ).rejects.toThrow('offline')
  expect(readJob()).toEqual(job)
  await locked(job, async () => saveJob(null))
  expect(readJob()).toBeNull()
})

it.each(['{', '{}', JSON.stringify({ ...job, destination: 1 })])(
  'preserves unreadable history and blocks new sends',
  async (raw) => {
    locks(true)
    localStorage.setItem(key, raw)
    expect(readJob()).toBeUndefined()
    const action = jest.fn()
    await expect(locked(null, action)).rejects.toThrow()
    expect(action).not.toHaveBeenCalled()
    expect(localStorage.getItem(key)).toBe(raw)
  },
)

it('rejects concurrent and stale submissions', async () => {
  const action = jest.fn()
  locks(false)
  await expect(locked(null, action)).rejects.toThrow()
  locks(true)
  saveJob(job)
  await expect(locked(null, action)).rejects.toThrow()
  expect(action).not.toHaveBeenCalled()
})
