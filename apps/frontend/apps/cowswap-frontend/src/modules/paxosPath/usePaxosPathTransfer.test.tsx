import { createStore, Provider } from 'jotai'
import { type ReactNode } from 'react'

import { useWalletInfo } from '@cowprotocol/wallet'

import { act, renderHook } from '@testing-library/react'
import { BaseError, type WalletClient } from 'viem'

import { useBridgeWallet } from 'modules/cctp'

import { paxosPathTransferAtom } from './paxosPath.atoms'
import { type PaxosPathQuote } from './paxosPath.service'
import { burnHash, claimHash, owner, savedTransfer } from './paxosPath.test-utils'
import { quotePaxosPath } from './paxosPathRoute.service'
import {
  claimPaxosPathTransfer,
  finishPaxosPathTransfer,
  resumePaxosPathClaim,
  resumePaxosPathTransfer,
  submitPaxosPathBurn,
  updatePaxosPathTransfer,
} from './paxosPathSubmission.service'
import { switchPaxosPathChain } from './paxosPathWallet.service'
import { usePaxosPathStatus } from './usePaxosPathStatus'
import { type PaxosPathFlow, usePaxosPathTransfer } from './usePaxosPathTransfer'

jest.mock('@cowprotocol/wallet', () => ({ useWalletInfo: jest.fn() }))
jest.mock('modules/cctp', () => ({ useBridgeWallet: jest.fn() }))
jest.mock('./usePaxosPathStatus', () => ({ usePaxosPathStatus: jest.fn() }))
jest.mock('./paxosPathRoute.service', () => ({ quotePaxosPath: jest.fn() }))
jest.mock('./paxosPathWallet.service', () => ({ switchPaxosPathChain: jest.fn() }))
jest.mock('./paxosPathSubmission.service', () => ({
  isExplicitPaxosPathRejection: jest.requireActual('./paxosPathSubmission.service').isExplicitPaxosPathRejection,
  finishPaxosPathTransfer: jest.fn(),
  submitPaxosPathBurn: jest.fn(),
  updatePaxosPathTransfer: jest.fn(),
  claimPaxosPathTransfer: jest.fn(),
  resumePaxosPathTransfer: jest.fn(),
  resumePaxosPathClaim: jest.fn(),
}))

const wallet = {} as WalletClient
const other = '0x0000000000000000000000000000000000000002'
const quote: PaxosPathQuote = {
  asset: 'USDG',
  source: 42161,
  destination: 4663,
  owner,
  amount: savedTransfer.amount,
  fee: '20000',
  quotedAt: 1,
}
const submit = jest.mocked(submitPaxosPathBurn)
const update = jest.mocked(updatePaxosPathTransfer)
const finish = jest.mocked(finishPaxosPathTransfer)
const refresh = jest.fn()
const idle = (error: string | null = null): ReturnType<typeof usePaxosPathStatus> => ({ status: null, error, refresh })
const connect = (account: string | undefined): void => {
  jest.mocked(useWalletInfo).mockReturnValue({ account } as ReturnType<typeof useWalletInfo>)
}

function setup(saved: unknown = null): {
  flow(): PaxosPathFlow
  rerender(key?: string): void
  run(action: (flow: PaxosPathFlow) => Promise<void> | void): Promise<void>
} {
  const store = createStore()
  store.set(paxosPathTransferAtom, saved)
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => <Provider store={store}>{children}</Provider>
  const hook = renderHook(({ key }) => usePaxosPathTransfer(key), { wrapper, initialProps: { key: 'pair' } })
  return {
    flow: () => hook.result.current,
    rerender: (key = 'pair') => hook.rerender({ key }),
    run: (action) => act(async () => void (await action(hook.result.current))),
  }
}
const withQuote = async (): Promise<ReturnType<typeof setup>> => {
  const hook = setup()
  await hook.run((flow) => flow.loadQuote(42161, 4663, 3_980_000n, 'USDG'))
  return hook
}

beforeEach(() => {
  jest.resetAllMocks()
  localStorage.clear()
  connect(owner)
  jest.mocked(useBridgeWallet).mockReturnValue(wallet)
  jest.mocked(usePaxosPathStatus).mockReturnValue(idle())
  jest.mocked(quotePaxosPath).mockResolvedValue(quote)
  // The journal update runs what it is given, as the lock holder would.
  update.mockImplementation(async (_expected, change) => void (await change()))
  finish.mockResolvedValue(undefined)
})

it.each([{ ...savedTransfer, burnHash: 'invalid' }, { ...savedTransfer, destination: 42161 }, false, '{"asset":'])(
  'keeps unreadable saved data untouched and blocks a new bridge on top of it: %p',
  async (saved) => {
    const hook = setup(saved)
    expect(hook.flow().transfer).toBeNull()
    expect(hook.flow().recoveryError).toContain('Saved bridge data is invalid')
    expect(hook.flow().error).toBe(hook.flow().recoveryError)
    await hook.run((flow) => flow.finish())
    expect(update).not.toHaveBeenCalled()
    expect(finish).not.toHaveBeenCalled()
  },
)

it('reviews a fee for one wallet and one selection, and drops it when either changes', async () => {
  const hook = await withQuote()
  expect(quotePaxosPath).toHaveBeenCalledWith(42161, 4663, owner, 3_980_000n, 'USDG')
  expect(hook.flow().quote).toBe(quote)
  expect(() => hook.flow().assertCurrentQuote()).not.toThrow()

  // Dropped, not hidden: coming back to the first selection needs a new review.
  hook.rerender('other pair')
  expect(hook.flow().quote).toBeNull()
  hook.rerender()
  expect(hook.flow().quote).toBeNull()
  expect(() => hook.flow().assertCurrentQuote()).toThrow('Bridge details changed')

  await hook.run((flow) => flow.loadQuote(42161, 4663, 3_980_000n, 'USDG'))
  connect(other)
  hook.rerender()
  expect(hook.flow().quote).toBeNull()
  connect(owner)
  hook.rerender()
  expect(hook.flow().quote).toBeNull()

  // A fee that arrives after the selection changed is never shown.
  let arrive: (value: PaxosPathQuote) => void = () => undefined
  jest.mocked(quotePaxosPath).mockImplementationOnce(() => new Promise((done) => (arrive = done)))
  let loading: Promise<void> = Promise.resolve()
  act(() => void (loading = hook.flow().loadQuote(42161, 4663, 3_980_000n, 'USDG')))
  expect(hook.flow().busy).toBe('Getting the Paxos delivery fee')
  hook.rerender('other pair')
  await act(async () => {
    arrive(quote)
    await loading
  })
  hook.rerender()
  expect(hook.flow().quote).toBeNull()

  connect(undefined)
  hook.rerender()
  await hook.run((flow) => flow.loadQuote(42161, 4663, 3_980_000n, 'USDG'))
  expect(hook.flow().error).toBe('Connect your wallet first')
  jest.mocked(quotePaxosPath).mockRejectedValueOnce(new Error('Paxos is busy. Try again shortly.'))
  connect(owner)
  hook.rerender()
  await hook.run((flow) => flow.loadQuote(42161, 4663, 3_980_000n, 'USDG'))
  expect(hook.flow()).toMatchObject({ quote: null, error: 'Paxos is busy. Try again shortly.', busy: '' })
})

it('signs only the fee on screen, one wallet request at a time', async () => {
  const empty = setup()
  await empty.run((flow) => flow.bridge())
  expect(empty.flow().error).toBe('Refresh the fee for your connected wallet')
  expect(submit).not.toHaveBeenCalled()

  const hook = await withQuote()
  let release: () => void = () => undefined
  submit.mockImplementationOnce(() => new Promise((done) => (release = done)))
  let bridging: Promise<void> = Promise.resolve()
  act(() => void (bridging = hook.flow().bridge()))
  expect(submit).toHaveBeenCalledWith(wallet, quote, expect.any(Function), expect.any(Function))
  expect(hook.flow().busy).toBe('Confirm the bridge in your wallet')
  // A second request while the wallet is open is ignored.
  await hook.run((flow) => flow.bridge())
  await hook.run((flow) => flow.switchNetwork(1))
  expect(submit).toHaveBeenCalledTimes(1)
  expect(switchPaxosPathChain).not.toHaveBeenCalled()
  // The guard handed to the burn fails as soon as the selection on screen changes.
  const assertCurrent = submit.mock.calls[0]?.[3]
  expect(() => assertCurrent?.()).not.toThrow()
  hook.rerender('other pair')
  expect(() => assertCurrent?.()).toThrow('Bridge details changed')
  await act(async () => {
    release()
    await bridging
  })
  expect(hook.flow()).toMatchObject({ quote: null, busy: '', error: null })

  jest.mocked(useBridgeWallet).mockReturnValue(undefined)
  const disconnected = await withQuote()
  await disconnected.run((flow) => flow.bridge())
  expect(disconnected.flow().error).toBe('Refresh the fee for your connected wallet')
  await disconnected.run((flow) => flow.switchNetwork(1))
  expect(disconnected.flow().error).toBe('Connect your wallet first')
  expect(submit).toHaveBeenCalledTimes(1)
})

it('reports wallet and network errors in plain words and keeps the reviewed fee', async () => {
  const hook = await withQuote()
  const cases: [unknown, string][] = [
    [{ code: 4001 }, 'Request declined in your wallet.'],
    // Wording alone proves no refusal and keeps the transfer saved: shown in the wallet's own words.
    [new Error('Ledger device: Condition of use not satisfied (denied by the user?)'), 'Ledger device'],
    [new BaseError('Insufficient funds for gas', { details: 'eth_estimateGas { ... }' }), 'Insufficient funds for gas'],
    [new Error('A bridge is already pending. Resume it before starting another.'), 'A bridge is already pending'],
    ['unexpected', 'Bridge request failed'],
  ]
  for (const [thrown, message] of cases) {
    submit.mockRejectedValueOnce(thrown)
    await hook.run((flow) => flow.bridge())
    expect(hook.flow().error).toContain(message)
    expect(hook.flow().error).not.toContain('eth_estimateGas')
    expect(hook.flow()).toMatchObject({ quote, busy: '' })
  }
  jest.mocked(usePaxosPathStatus).mockReturnValue(idle('Paxos is temporarily unavailable'))
  await hook.run((flow) => flow.switchNetwork(4663))
  expect(switchPaxosPathChain).toHaveBeenCalledWith(wallet, 4663)
  expect(hook.flow().error).toBe('Paxos is temporarily unavailable')
})

it('claims, resumes and finishes only through the journal', async () => {
  const hook = setup(savedTransfer)
  expect(hook.flow().transfer).toEqual(savedTransfer)
  expect(hook.flow().recoveryError).toBeNull()
  expect(usePaxosPathStatus).toHaveBeenLastCalledWith(hook.flow().transfer)

  jest.mocked(claimPaxosPathTransfer).mockResolvedValue({ ...savedTransfer, mintHash: claimHash })
  await hook.run((flow) => flow.claim())
  expect(claimPaxosPathTransfer).toHaveBeenCalledWith(wallet, hook.flow().transfer, expect.any(Function))
  await hook.run((flow) => flow.resume(burnHash))
  expect(resumePaxosPathTransfer).toHaveBeenCalledWith(hook.flow().transfer, burnHash)
  await hook.run((flow) => flow.resumeClaim(claimHash))
  expect(resumePaxosPathClaim).toHaveBeenCalledWith(hook.flow().transfer, claimHash)
  expect(update).toHaveBeenCalledTimes(3)
  for (const [expected] of update.mock.calls) expect(expected).toBe(hook.flow().transfer)

  // The status on screen never releases the journal: the service reads again, and a refusal refreshes the card.
  finish.mockRejectedValueOnce(new Error('This transfer cannot be dismissed yet. Waiting for the source transaction'))
  await hook.run((flow) => flow.finish())
  expect(finish).toHaveBeenCalledWith(hook.flow().transfer, expect.any(Function), true, false)
  expect(hook.flow().error).toContain('cannot be dismissed yet')
  expect(refresh).toHaveBeenCalledTimes(1)
  await hook.run((flow) => flow.finish())
  expect(hook.flow().error).toBeNull()
  expect(refresh).toHaveBeenCalledTimes(1)

  // Only the wallet that receives the tokens may claim them.
  connect(other)
  hook.rerender()
  await hook.run((flow) => flow.claim())
  expect(hook.flow().error).toBe('Connect the wallet that started this bridge')
  expect(claimPaxosPathTransfer).toHaveBeenCalledTimes(1)
  update.mockRejectedValueOnce(new Error('Another tab is updating this bridge. Wait and try again.'))
  await hook.run((flow) => flow.resume(burnHash))
  expect(hook.flow().error).toContain('Another tab is updating this bridge')
})
