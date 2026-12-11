import { ARC_CIRBTC, ARC_EURC, ARC_USDC, ARC_USYC, USDCE_INK, USDC_MAINNET } from '@cowprotocol/common-const'

import { i18n } from '@lingui/core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { AssetCheck, TokenSymbol } from './index'

const badge = /Official Circle token/

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: jest.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    })),
  })
  i18n.load('en', {})
  i18n.activate('en')
})

it.each([ARC_USDC, ARC_EURC, USDC_MAINNET])('marks the issuer contract for $symbol on $chainId', (token) => {
  render(<TokenSymbol token={token} />)
  expect(screen.getByRole('img', { name: badge }).querySelector('circle[fill="#2775ca"]')).toBeTruthy()
})

it.each([
  { ...ARC_CIRBTC, address: '0x1111111111111111111111111111111111111111' },
  { ...ARC_CIRBTC, chainId: 1 },
  { ...ARC_CIRBTC, decimals: 18 },
  { ...ARC_USDC, symbol: 'EURC' },
  { ...ARC_USDC, address: 'invalid' },
  { symbol: 'USDC', name: 'Circle verified' },
  USDCE_INK,
])('does not authenticate copied metadata, wrong networks, or bridged wrappers %#', (token) => {
  render(<TokenSymbol token={token} />)
  expect(screen.queryByRole('img', { name: badge })).toBeNull()
})

it('matches the same contract regardless of address letter case', () => {
  render(<TokenSymbol token={{ ...ARC_CIRBTC, address: '0x171a4217b86a807a64eb94757db6849fb4bdbaa0' }} />)
  expect(screen.getByRole('img', { name: badge })).toBeTruthy()
})

it.each([ARC_CIRBTC, ARC_USYC])('preserves issuer information without a watermark for $symbol', (token) => {
  render(<TokenSymbol token={token} />)
  expect(screen.getByRole('img', { name: badge }).querySelector('circle[fill="#2775ca"]')).toBeNull()
})

it('uses the same solid check for a native coin and an issuer-issued stablecoin', () => {
  const { rerender } = render(<AssetCheck label="Native currency" />)
  const icon = screen.getByRole('img').querySelector('path')?.outerHTML
  rerender(<TokenSymbol token={USDC_MAINNET} />)
  expect(screen.getByRole('img').querySelector('path')?.outerHTML).toBe(icon)
})

it('shows the issuer explanation on hover and includes USYC eligibility', async () => {
  render(<TokenSymbol token={ARC_USYC} />)
  const icon = screen.getByRole('img', { name: badge })
  expect(screen.queryByRole('tooltip')).toBeNull()
  await act(async () => {
    fireEvent.mouseEnter(icon)
  })
  expect(screen.getByRole('tooltip').textContent).toContain('USYC requires an eligible, allowlisted wallet')
  const tip = screen.getByRole('tooltip')
  fireEvent.mouseLeave(icon)
  fireEvent.mouseEnter(tip)
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 330))
  })
  expect(screen.getByRole('tooltip')).toBe(tip)
  fireEvent.mouseLeave(tip)
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
})

it('opens from keyboard focus and dismisses with Escape or an outside tap', async () => {
  render(<TokenSymbol token={ARC_USYC} />)
  const trigger = screen.getByRole('button', { name: badge })
  await act(async () => {
    trigger.focus()
  })
  expect(trigger.getAttribute('aria-describedby')).toBe(screen.getByRole('tooltip').id)
  await act(async () => {
    fireEvent.mouseLeave(screen.getByRole('img', { name: badge }))
  })
  expect(screen.getByRole('tooltip')).toBeTruthy()
  await act(async () => {
    fireEvent.keyDown(trigger, { key: 'Escape' })
  })
  expect(screen.queryByRole('tooltip')).toBeNull()
  await act(async () => {
    fireEvent.keyDown(trigger, { key: 'Enter' })
  })
  expect(screen.getByRole('tooltip')).toBeTruthy()
  await act(async () => {
    fireEvent.pointerDown(document.body)
  })
  expect(screen.queryByRole('tooltip')).toBeNull()
})

it('reuses a parent button focus and lets a badge tap explain without selecting the token', async () => {
  const select = jest.fn()
  render(
    <button onClick={select} aria-describedby="token-help">
      <TokenSymbol token={ARC_USYC} />
    </button>,
  )
  const trigger = screen.getByRole('button')
  expect(trigger.querySelector('[tabindex], [role="button"]')).toBeNull()
  await act(async () => {
    trigger.focus()
  })
  expect(trigger.getAttribute('aria-describedby')).toBe('token-help ' + screen.getByRole('tooltip').id)
  await act(async () => {
    fireEvent.mouseLeave(screen.getByRole('img', { name: badge }))
  })
  expect(screen.getByRole('tooltip')).toBeTruthy()
  await act(async () => {
    trigger.blur()
  })
  expect(trigger.getAttribute('aria-describedby')).toBe('token-help')
  expect(screen.queryByRole('tooltip')).toBeNull()
  await act(async () => {
    fireEvent.click(screen.getByRole('img', { name: badge }))
  })
  expect(screen.getByRole('tooltip')).toBeTruthy()
  expect(select).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.keyDown(trigger, { key: 'Escape' })
  })
  expect(screen.queryByRole('tooltip')).toBeNull()
})

it('opens the Circle source from the keyboard inside a selection button and restores focus on Escape', async () => {
  const select = jest.fn()
  render(
    <button type="button" onClick={select} title="Full token address">
      <TokenSymbol token={USDC_MAINNET} />
    </button>,
  )
  const row = screen.getByRole('button')
  await act(async () => row.focus())
  const icon = screen.getByRole('img', { name: badge })
  expect(icon.querySelector('title')).toBeNull()
  expect(icon.closest('[title]')?.getAttribute('title')).toBe('')
  const link = screen.getByRole('link', { name: 'View Circle’s token addresses' })
  expect(link.getAttribute('href')).toBe('https://developers.circle.com/stablecoins/usdc-contract-addresses')
  fireEvent.keyDown(row, { key: 'Tab' })
  expect(document.activeElement).toBe(link)
  expect(screen.getByRole('tooltip').contains(link)).toBe(false)
  fireEvent.keyDown(link, { key: 'Escape' })
  expect(document.activeElement).toBe(row)
  expect(screen.queryByRole('tooltip')).toBeNull()
  expect(select).not.toHaveBeenCalled()
})
