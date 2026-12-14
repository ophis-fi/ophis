import { AdditionalTargetChainId } from '@cowprotocol/cow-sdk'
import { Token } from '@cowprotocol/currency'

import { fireEvent, render, screen } from '@testing-library/react'

import { SOLANA_USDT_MINT } from 'common/constants/solanaUsdt.const'

import { SolanaUsdtBridge } from './SolanaUsdtBridge.container'
import { TENET_NETWORKS } from './tenet.const'

let mockEnabled = true
let mockEmbedded = false
let mockInjected = false
let mockBridging = true
jest.mock('common/constants/featureFlags', () => ({
  get TENET_ENABLED() {
    return mockEnabled
  },
}))
jest.mock('@cowprotocol/common-hooks', () => ({ useIsBridgingEnabled: () => mockBridging }))
jest.mock('@cowprotocol/common-utils', () => ({
  ...jest.requireActual('@cowprotocol/common-utils'),
  isIframe: () => mockEmbedded,
  isInjectedWidget: () => mockInjected,
}))

const solana = new Token(AdditionalTargetChainId.SOLANA, SOLANA_USDT_MINT, 6, 'USDT')
const [arb] = TENET_NETWORKS
const usdt0 = new Token(arb.chainId, arb.USDT0.token, 6, 'USDT0')
const routes = [
  [42161, 'arbitrum'],
  [1, 'ethereum'],
  [137, 'polygon'],
  [10, 'optimism'],
  [57073, 'ink'],
  [9745, 'plasma'],
] as const

function checkLink(source: string, destination: string): void {
  const link = screen.getByRole('link', { name: /Open TENET/ })
  expect(link.getAttribute('href')).toBe(
    'https://tenet.network/transfer?source=' + source + '&destination=' + destination + '&token=usdt0',
  )
  expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  expect(link.getAttribute('referrerpolicy')).toBe('no-referrer')
  expect(link.getAttribute('target')).toBe('_blank')
}

it.each(routes)('uses the pinned tokens and direction on chain %i', (chainId, slug) => {
  const network = TENET_NETWORKS.find((item) => item.chainId === chainId)
  if (!network || !('USDT0' in network)) throw Error('Missing USDT0 deployment')
  const token = new Token(chainId, network.USDT0.token, 6)
  const { rerender } = render(<SolanaUsdtBridge input={solana} output={token} />)
  fireEvent.click(screen.getByText('Bridge USDT with TENET'))
  checkLink('solana', slug)
  rerender(<SolanaUsdtBridge input={token} output={solana} />)
  checkLink(slug, 'solana')
})

it('only sends the allowlisted route to the external hub', () => {
  render(<SolanaUsdtBridge picker />)
  fireEvent.click(screen.getByText('Bridge USDT with TENET'))
  checkLink('solana', 'arbitrum')
  for (const [, slug] of routes) {
    fireEvent.change(screen.getByLabelText('Other network'), { target: { value: slug } })
    fireEvent.change(screen.getByLabelText('Direction'), { target: { value: 'to' } })
    checkLink(slug, 'solana')
    fireEvent.change(screen.getByLabelText('Direction'), { target: { value: 'from' } })
    checkLink('solana', slug)
  }
})

it('does not redirect lookalikes, inexact asset identities or unrelated swaps', () => {
  const { container, rerender } = render(<SolanaUsdtBridge input={solana} output={null} />)
  expect(container.firstChild).toBeNull()
  for (const input of [
    new Token(solana.chainId, SOLANA_USDT_MINT.replace('Es9', 'es9'), 6, 'USDT'),
    new Token(solana.chainId, SOLANA_USDT_MINT, 9, 'USDT'),
    new Token(arb.chainId, arb.XAUT0.token, 6, 'USDT'),
    usdt0,
  ]) {
    rerender(<SolanaUsdtBridge input={input} output={usdt0} />)
    expect(container.firstChild).toBeNull()
  }
  rerender(<SolanaUsdtBridge input={solana} output={new Token(arb.chainId, arb.XAUT0.token, 6, 'USDT0')} />)
  expect(container.firstChild).toBeNull()
  rerender(<SolanaUsdtBridge input={solana} output={solana} />)
  expect(container.firstChild).toBeNull()
})

it('allows the standalone Solana picker without EVM providers and excludes embedded apps', () => {
  const { container, rerender } = render(<SolanaUsdtBridge picker />)
  for (const [enabled, bridging, embedded, injected] of [
    [false, true, false, false],
    [true, false, false, false],
    [true, true, true, false],
    [true, true, false, true],
  ]) {
    mockEnabled = enabled
    mockBridging = bridging
    mockEmbedded = embedded
    mockInjected = injected
    rerender(<SolanaUsdtBridge picker />)
    if (enabled && !embedded && !injected) expect(screen.getByText('Bridge USDT with TENET')).toBeTruthy()
    else expect(container.firstChild).toBeNull()
    rerender(<SolanaUsdtBridge input={usdt0} output={solana} />)
    expect(container.firstChild).toBeNull()
  }
})
