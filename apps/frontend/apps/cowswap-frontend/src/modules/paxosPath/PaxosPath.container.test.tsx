import { useWalletInfo } from '@cowprotocol/wallet'
import { useWalletChainId } from '@cowprotocol/wallet-provider'

import { fireEvent, render, screen } from '@testing-library/react'
import { type Hex } from 'viem'

import { useUsdAmount } from 'modules/usdAmount'

import live from './fixtures/usdg-arbitrum-robinhood.json'
import { PaxosPathSwapDetails, PaxosPathSwapRecovery } from './PaxosPath.container'
import { type PaxosPathQuote } from './paxosPath.service'
import { burnHash, claimHash, owner, savedClaim, savedTransfer } from './paxosPath.test-utils'
import { type PaxosPathStatus } from './paxosPathStatus.service'
import { type PaxosPathSwapRoute } from './usePaxosPathSwapRoute'
import { type PaxosPathFlow } from './usePaxosPathTransfer'

const mockConnect = jest.fn()
jest.mock('legacy/state/application/hooks', () => ({ useToggleWalletModal: () => mockConnect }))
jest.mock('@cowprotocol/wallet', () => ({ useWalletInfo: jest.fn() }))
jest.mock('@cowprotocol/wallet-provider', () => ({ useWalletChainId: jest.fn() }))
// The Circle module's public entry loads the whole trade widget. Only its card and hash field are reused here.
jest.mock('modules/trade', () => ({ parameterizeTradeRoute: jest.fn() }))
jest.mock('modules/cctp', () => ({
  BridgeCard: jest.requireActual('modules/cctp/Cctp.styled').Card,
  BridgeHashRecovery: jest.requireActual('modules/cctp/CctpTransfer.pure').CctpHashRecovery,
}))
// The amounts are the app's own display component, with the price lookup and the logo left out.
jest.mock('@cowprotocol/common-hooks', () => ({
  ...jest.requireActual('@cowprotocol/common-hooks'),
  useMediaQuery: () => false,
}))
jest.mock('modules/usdAmount', () => ({ useUsdAmount: jest.fn() }))
jest.mock('modules/bridge', () => ({
  TokenAmountDisplay: jest.requireActual('../bridge/pure/TokenAmountDisplay').TokenAmountDisplay,
}))
jest.mock('@cowprotocol/tokens', () => ({ TokenLogo: () => null }))

const ARBITRUM = 42161
const ROBINHOOD = 4663
const flow: PaxosPathFlow = {
  quote: null,
  transfer: null,
  status: null,
  error: null,
  recoveryError: null,
  busy: '',
  loadQuote: jest.fn(),
  clearQuote: jest.fn(),
  assertCurrentQuote: jest.fn(),
  switchNetwork: jest.fn(),
  bridge: jest.fn(),
  claim: jest.fn(),
  resume: jest.fn(),
  resumeClaim: jest.fn(),
  finish: jest.fn(),
}
const decline = jest.fn()
const routeWith = (
  changes: Partial<PaxosPathFlow> = {},
  route: Partial<PaxosPathSwapRoute> = {},
): PaxosPathSwapRoute => ({
  params: {},
  active: true,
  asset: 'USDG',
  blocked: null,
  output: null,
  flow: { ...flow, ...changes },
  decline,
  ...route,
})
const quote: PaxosPathQuote = savedTransfer
const signed: PaxosPathStatus = {
  text: 'Paxos signed the transfer and is delivering your tokens.',
  sourceConfirmed: true,
  receipt: live.receipt as Hex,
  claim: savedClaim,
}
const connect = (account: string | undefined, chainId?: number): void => {
  jest.mocked(useWalletInfo).mockReturnValue({ account } as ReturnType<typeof useWalletInfo>)
  jest.mocked(useWalletChainId).mockReturnValue(chainId)
}
const button = (name: string): HTMLButtonElement => screen.getByRole('button', { name, hidden: true })
const pending = (status: PaxosPathStatus, transfer = savedTransfer): PaxosPathSwapRoute =>
  routeWith({ transfer, status }, { active: false, asset: undefined })

beforeEach(() => {
  jest.clearAllMocks()
  connect(owner, ARBITRUM)
  jest.mocked(useUsdAmount).mockReturnValue({ value: null, isLoading: false })
})

it('asks for the Paxos fee first, then bridges only from the source network', () => {
  const details = (route: PaxosPathSwapRoute, amount?: bigint): JSX.Element => (
    <PaxosPathSwapDetails route={route} source={ARBITRUM} destination={ROBINHOOD} amount={amount} />
  )
  connect(undefined)
  const { rerender } = render(details(routeWith(), 3_980_000n))
  fireEvent.click(button('Connect wallet'))
  expect(mockConnect).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('button', { name: 'Review delivery fee' })).toBeNull()

  connect(owner, ARBITRUM)
  rerender(details(routeWith()))
  expect(button('Review delivery fee').disabled).toBe(true)
  rerender(details(routeWith(), 3_980_000n))
  fireEvent.click(button('Review delivery fee'))
  expect(flow.loadQuote).toHaveBeenCalledWith(ARBITRUM, ROBINHOOD, 3_980_000n, 'USDG')
  expect(screen.queryByRole('button', { name: 'Bridge USDG' })).toBeNull()

  // The wallet itself is on another network, whatever network the app shows.
  connect(owner, 1)
  rerender(details(routeWith({ quote }), 3_980_000n))
  // What Paxos keeps and what arrives, priced as the same asset on Ethereum.
  expect(document.querySelector('dl')?.textContent).toMatch(
    /^Paxos delivery fee\s*0\.02\s*USDG\s*You receive about\s*3\.96\s*USDG$/,
  )
  const priced = jest.mocked(useUsdAmount).mock.calls.map(([amount]) => [amount?.currency.chainId, amount?.toExact()])
  expect(priced).toEqual([
    [1, '0.02'],
    [1, '3.96'],
  ])
  expect(screen.queryByRole('button', { name: 'Bridge USDG' })).toBeNull()
  fireEvent.click(button('Switch to Arbitrum One'))
  expect(flow.switchNetwork).toHaveBeenCalledWith(ARBITRUM)
  expect(flow.bridge).not.toHaveBeenCalled()

  connect(owner, ARBITRUM)
  rerender(details(routeWith({ quote }), 3_980_000n))
  fireEvent.click(button('Bridge USDG'))
  expect(flow.bridge).toHaveBeenCalledTimes(1)
  expect(button('Refresh delivery fee').disabled).toBe(false)

  rerender(
    details(
      routeWith({ quote, busy: 'Confirm the bridge in your wallet', error: 'Insufficient token balance' }),
      3_980_000n,
    ),
  )
  expect(button('Bridge USDG').disabled).toBe(true)
  expect(button('Refresh delivery fee').disabled).toBe(true)
  expect(screen.getByRole('status').textContent).toBe('Confirm the bridge in your wallet')
  expect(screen.getByRole('alert').textContent).toBe('Insufficient token balance')
  // Other providers may serve the pair too, for instance while Paxos pauses it: never mid-step.
  expect(button('Use another route').disabled).toBe(true)
  rerender(details(routeWith({ error: 'Paxos has paused transfers from Arbitrum One' }), 3_980_000n))
  fireEvent.click(button('Use another route'))
  expect(decline).toHaveBeenCalledTimes(1)
  // A transfer pending on this pair does not hold it: the other routes stay one click away.
  rerender(details(routeWith({ transfer: savedTransfer, status: signed }), 3_980_000n))
  fireEvent.click(button('Use another route'))
  expect(decline).toHaveBeenCalledTimes(2)
})

it('tracks a transfer beside any pair and keeps the manual claim behind Paxos delivery', () => {
  const { rerender } = render(<PaxosPathSwapRecovery route={pending(signed)} />)
  expect(screen.getByText('Arbitrum One → Robinhood Chain')).toBeTruthy()
  // Beside another pair, there is no route of this pair to hand back.
  expect(screen.queryByRole('button', { name: 'Use another route', hidden: true })).toBeNull()
  // The burned amount.
  expect(screen.getByLabelText('Bridge details').textContent).toMatch(
    /Robinhood Chain\s*Amount\s*3\.98\s*USDG\s*Recipient/,
  )
  expect(jest.mocked(useUsdAmount).mock.calls[0]?.[0]?.toExact()).toBe('3.98')
  expect(screen.getByText(signed.text)).toBeTruthy()
  expect(screen.getByText(`Paxos receipt: ${live.receipt}`)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Source transaction' }).getAttribute('href')).toBe(
    `https://arbiscan.io/tx/${burnHash}`,
  )
  expect(screen.getByRole('link', { name: 'Paxos status' }).getAttribute('href')).toBe('https://status.paxos.com')
  expect(screen.queryByLabelText('Source transaction hash')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Start another transfer' })).toBeNull()

  // Paxos is delivering: the claim stays folded away, and it needs the wallet on the destination network.
  expect(document.querySelector('details')?.open).toBe(false)
  fireEvent.click(button('Switch to Robinhood Chain'))
  expect(flow.switchNetwork).toHaveBeenCalledWith(ROBINHOOD)
  expect(flow.claim).not.toHaveBeenCalled()

  connect(owner, ROBINHOOD)
  rerender(<PaxosPathSwapRecovery route={pending({ ...signed, claimUrgent: true })} />)
  expect(document.querySelector('details')?.open).toBe(true)
  expect(document.querySelector('details')?.textContent).toContain('Claim now on Robinhood Chain')
  fireEvent.click(button('Claim on Robinhood Chain'))
  expect(flow.claim).toHaveBeenCalledTimes(1)
  expect(screen.queryByText(/speed it up there/)).toBeNull()

  // Only the wallet that receives the tokens is offered the claim.
  connect('0x0000000000000000000000000000000000000002', ROBINHOOD)
  rerender(<PaxosPathSwapRecovery route={pending(signed)} />)
  expect(button('Claim on Robinhood Chain').disabled).toBe(true)
  expect(screen.getByText('Connect the recipient wallet on Robinhood Chain to claim.')).toBeTruthy()
  connect(undefined)
  rerender(<PaxosPathSwapRecovery route={pending(signed)} />)
  fireEvent.click(button('Connect wallet'))
  expect(mockConnect).toHaveBeenCalledTimes(1)

  // An earlier attempt never locks the claim: a mint is safe to retry, and Paxos does not
  // reissue its authorization. The hash of a claim sent elsewhere can still be attached.
  connect(owner, ROBINHOOD)
  const claiming = { ...signed, claimPending: true, mintHash: claimHash }
  rerender(<PaxosPathSwapRecovery route={pending(claiming, { ...savedTransfer, mintHash: claimHash })} />)
  expect(document.querySelector('details')?.open).toBe(true)
  expect(button('Claim on Robinhood Chain').disabled).toBe(false)
  // The wallet allocates the nonce, so an earlier claim still pending there has to be sped up, not doubled.
  expect(screen.getByText(/speed it up there: a new claim would wait behind it/)).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Destination transaction hash'), { target: { value: ` ${claimHash} ` } })
  fireEvent.click(button('Resume transfer'))
  expect(flow.resumeClaim).toHaveBeenCalledWith(claimHash)
  expect(flow.claim).toHaveBeenCalledTimes(1)
  rerender(<PaxosPathSwapRecovery route={pending(claiming, savedTransfer)} />)
  expect(button('Claim on Robinhood Chain').disabled).toBe(false)
  // One wallet request at a time.
  rerender(
    <PaxosPathSwapRecovery
      route={routeWith({ transfer: savedTransfer, status: claiming, busy: 'x' }, { active: false })}
    />,
  )
  expect(button('Claim on Robinhood Chain').disabled).toBe(true)
})

it('stays out of the way of other pairs, and never hides unreadable saved data', () => {
  const { container, rerender } = render(<PaxosPathSwapRecovery route={routeWith({ transfer: savedTransfer })} />)
  expect(container.innerHTML).toBe('')
  rerender(<PaxosPathSwapRecovery route={routeWith({}, { active: false, asset: undefined })} />)
  expect(container.innerHTML).toBe('')

  const blocked = 'This bridge delivers to your connected wallet. Clear the custom recipient to continue.'
  rerender(<PaxosPathSwapRecovery route={routeWith({}, { active: false, blocked })} />)
  expect(screen.getByRole('status').textContent).toBe(blocked)
  expect(screen.queryByRole('button')).toBeNull()

  const recoveryError = 'Saved bridge data is invalid. Keep your source transaction hash for recovery.'
  const unreadable = routeWith({ recoveryError, error: recoveryError }, { active: false, asset: undefined })
  rerender(<PaxosPathSwapRecovery route={unreadable} />)
  expect(screen.getByRole('alert').textContent).toBe(recoveryError)
  rerender(<PaxosPathSwapDetails route={{ ...unreadable, active: true }} source={1} destination={2} amount={1n} />)
  expect(screen.getByRole('alert').textContent).toBe(recoveryError)
  // No bridge from an unreadable journal, but the other routes stay one click away.
  expect(screen.getAllByRole('button', { hidden: true }).map((x) => x.textContent)).toEqual(['Use another route'])
  fireEvent.click(button('Use another route'))
  expect(decline).toHaveBeenCalledTimes(1)
})
