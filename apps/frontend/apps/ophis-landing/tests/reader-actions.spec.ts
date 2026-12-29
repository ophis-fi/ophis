import { expect, test } from '@playwright/test'
import { SOLANA_SWAP_URL } from '../src/data/chains'

test('specific topics take precedence over the network or a general trading tag', async ({ page }) => {
  for (const [slug, action, guide] of [
    ['solana-bridge', 'https://swap.ophis.fi/', '/pricing/#bridge-costs'],
    ['solana-dex-aggregator', SOLANA_SWAP_URL, '/swap/solana/'],
    ['how-to-trade-tokenized-stocks-on-solana', '/tokenized-stocks-rwa/', '/supported-chains/'],
    ['how-to-swap-on-unichain', '/supported-chains/', '/security/'],
    ['solver-aligned-pricing', '/pricing/#example', '/learn/what-is-surplus/'],
  ]) {
    await page.goto('/blog/' + slug)
    await expect(page.locator('.post-cta .cta-primary')).toHaveAttribute('href', action)
    await expect(page.locator('.post-cta .cta-ghost')).toHaveAttribute('href', guide)
  }
})

test('guide clicks use canonical attribution without private query, hash, or Ink trade fields', async ({ page }) => {
  await page.goto('/blog/solver-aligned-pricing?wallet=private#secret')
  const calls = await page.evaluate(() => {
    const calls: unknown[][] = []
    const state = window as unknown as { gtag: (...args: unknown[]) => void }
    state.gtag = (...args) => calls.push(args)
    const link = document.querySelector<HTMLAnchorElement>('.post-cta .cta-primary')
    link?.addEventListener('click', event => event.preventDefault())
    link?.click()
    return calls
  })
  expect(calls).toEqual([['event', 'guide_click', {
    destination: 'pricing', ctaPlacement: 'article', cta_placement: 'article',
    page_location: 'https://ophis.fi/blog/solver-aligned-pricing/',
  }]])
})

test('only the Ink guide links to the matching USDC yield page', async ({ page }) => {
  const link = page.locator('a[href="https://yiield.xyz/earn/usdc/ink"]')
  await page.goto('/swap/ink')
  await expect(link).toBeVisible()
  await page.goto('/swap/ethereum')
  await expect(link).toHaveCount(0)
})

test('the published fee schedule compares both pairs without splitting words on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 })
  await page.goto('/blog/solver-aligned-pricing#the-exact-schedule')
  const table = page.getByRole('table', { name: 'The exact schedule' })
  await expect(table.getByRole('columnheader')).toHaveText(['Fee', 'Volatile', 'Stablecoin'])
  await expect(table.locator('tbody td')).toHaveText(['1 bp', '1 bp', '80%', '50%', '99 bps', '20 bps'])
  await expect(table.locator('tfoot small')).toHaveText(['100 bps', '21 bps'])
  expect(await table.evaluate(el => el.getBoundingClientRect().right <= innerWidth)).toBe(true)
  expect(await table.getByRole('columnheader').last().evaluate(el => el.scrollWidth <= el.clientWidth &&
    el.clientHeight < 2 * parseFloat(getComputedStyle(el).lineHeight) + parseFloat(getComputedStyle(el).paddingTop) * 2)).toBe(true)
})

test('Optimism fee estimates cover the published example, caps, rounding and invalid edits', async ({ page }) => {
  await page.goto('/pricing')
  const table = page.getByRole('table', { name: 'Ophis fee breakdown in US dollars' })
  const totals = table.locator('tfoot span')
  const trade = page.getByLabel('Trade value (USD)')
  const gain = page.getByLabel('Price improvement (USD)')
  await expect(trade).toHaveValue('100,000')
  await expect(totals).toHaveText(['$170.00', '$110.00'])
  await expect(table.locator('tfoot small')).toHaveText(['0.17%', '0.11%'])
  await expect(table.locator('tbody td span')).toHaveText(['$160.00', '$100.00'])
  await trade.fill('10000')
  await expect(totals).toHaveText(['$100.00', '$21.00'])
  await expect(table.locator('tbody td small')).toHaveText(['99 bps cap', '20 bps cap'])
  await gain.fill('40')
  await expect(trade).toHaveValue('10,000')
  await expect(totals).toHaveText(['$33.00', '$21.00'])
  await expect(table.locator('tbody td small')).toHaveText(['80% share', '20 bps cap'])
  await gain.fill('0')
  await expect(totals).toHaveText(['$1.00', '$1.00'])
  await gain.fill('0.01')
  await expect(totals).toHaveText(['$1.01', '$1.01'])
  await gain.fill('0')
  await trade.fill('0.01')
  await expect(totals).toHaveText(['Under $0.01', 'Under $0.01'])
  for (const value of ['', '-1', '0.001', '1000000001', '12,30', 'abc']) {
    await gain.fill(value)
    await expect(page.locator('#fee-estimate [role="alert"]')).toContainText('Enter a price improvement')
    await expect(table).toBeHidden()
  }
  await gain.fill('0')
  await trade.fill('0')
  await expect(trade).toHaveAttribute('aria-invalid', 'true')
  await page.getByRole('button', { name: 'Reset example' }).click()
  await expect(trade).toHaveValue('100,000')
  await expect(totals).toHaveText(['$170.00', '$110.00'])
  await page.setViewportSize({ width: 320, height: 780 })
  await trade.fill('$1,000,000,000')
  await gain.fill('1000000000')
  await expect(totals).toHaveText(['$10,000,000.00', '$2,100,000.00'])
  expect(await table.evaluate(el => el.getBoundingClientRect().right <= innerWidth)).toBe(true)
})

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false })
  test('the pricing example and related links are readable', async ({ page }) => {
    await page.goto('/blog/solver-aligned-pricing')
    await expect(page.locator('.post-cta a[href="/pricing/#example"]')).toBeVisible()
    await page.goto('/pricing')
    await expect(page.locator('#fee-estimate .controls')).toBeHidden()
    await expect(page.locator('#fee-estimate .sample')).toContainText('$100,000')
    await expect(page.locator('#fee-estimate tfoot span')).toHaveText(['$170.00', '$110.00'])
  })
})
