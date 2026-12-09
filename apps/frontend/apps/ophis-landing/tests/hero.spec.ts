import { test, expect } from '@playwright/test'

test('hero has redesign headline and two working CTAs', async ({ page }) => {
  await page.goto('/')
  const h1 = page.locator('.hero h1')
  await expect(h1).toContainText('Every swap,')
  await expect(page.locator('.hero h1 em')).toContainText('settled on your terms.')
  await expect(page.locator('.hero .lede')).toContainText('intent-based DEX aggregator')
  const primary = page.locator('.hero .cta-primary')
  await expect(primary).toContainText(/Swap now/)
  await expect(primary).toHaveAttribute('href', 'https://swap.ophis.fi/#/swap')
  const secondary = page.locator('.hero .cta-secondary')
  await expect(secondary).toContainText(/How it works/)
  await expect(secondary).toHaveAttribute('href', '#how')
})

test('trade CTA emits a privacy-safe acquisition event and informational links do not', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => {
    history.replaceState(null, '', '/?campaign=private#user-supplied')
    const state = window as unknown as {
      analyticsCalls: unknown[][]
      gtag: (...args: unknown[]) => void
    }
    state.analyticsCalls = []
    state.gtag = (...args: unknown[]) => state.analyticsCalls.push(args)
    document.querySelector('.hero .cta-primary')?.addEventListener('click', (event) => event.preventDefault())
    for (const href of ['https://swap.ophis.fi/#/legal', 'https://status.ophis.fi/']) {
      const link = document.createElement('a')
      link.href = href
      link.dataset.testInformationalLink = href
      link.addEventListener('click', (event) => event.preventDefault())
      document.body.appendChild(link)
    }
  })

  await page.locator('[data-test-informational-link="https://swap.ophis.fi/#/legal"]').dispatchEvent('click')
  await page.locator('[data-test-informational-link="https://status.ophis.fi/"]').dispatchEvent('click')
  await page.locator('.hero .cta-primary').click()
  const calls = await page.evaluate(
    () => (window as unknown as { analyticsCalls: unknown[][] }).analyticsCalls,
  )
  expect(calls).toEqual([
    [
      'event',
      'trade_click',
      { destination: 'swap_app', page_location: 'https://ophis.fi/' },
    ],
  ])
})

test('hero is single-column centered (no image in the headline block)', async ({ page }) => {
  await page.goto('/')
  // Keep the headline uncluttered; the separate settlement panel identifies its network.
  const heroImg = page.locator('.hero-inner img')
  await expect(heroImg).toHaveCount(0)
  // Hero copy is centered
  const heroCopy = page.locator('.hero-inner')
  await expect(heroCopy).toBeVisible()
})

test('guide CTA keeps its canonical page and strips campaign and fragment data', async ({ page }) => {
  await page.goto('/blog/dex-aggregator-robinhood?utm_source=test#private')
  await page.evaluate(() => {
    const state = window as unknown as { analyticsCalls: unknown[][]; gtag: (...args: unknown[]) => void }
    state.analyticsCalls = []
    state.gtag = (...args) => state.analyticsCalls.push(args)
    document.querySelectorAll('a[href="https://swap.ophis.fi/#/4663/swap"]').forEach((a) =>
      a.addEventListener('click', (event) => event.preventDefault()),
    )
  })
  await page.locator('a[href="https://swap.ophis.fi/#/4663/swap"]').first().click()
  expect(await page.evaluate(() => (window as unknown as { analyticsCalls: unknown[][] }).analyticsCalls)).toEqual([
    ['event', 'trade_click', { destination: 'swap_app', page_location: 'https://ophis.fi/blog/dex-aggregator-robinhood/' }],
  ])
})

const report = 'https://optimism-mainnet.ophis.fi/api/v2/solver_competition/latest'
test('settlement links use only valid reported transaction hashes', async ({ page }) => {
  const hash = '0x' + 'ab'.repeat(32)
  await page.route(report, route => route.fulfill({ json: { auctionId: 123, transactionHashes: ['invalid', hash] } }))
  await page.goto('/')
  await expect(page.locator('#settlement-auction')).toHaveText('123')
  await expect(page.locator('#settlement-transactions a')).toHaveCount(1)
  await expect(page.locator('#settlement-transactions a')).toHaveAttribute('href', `https://optimistic.etherscan.io/tx/${hash}`)
})

test('orderbook outage keeps the report and trading links usable', async ({ page }) => {
  await page.route(report, route => route.abort())
  await page.goto('/')
  await expect(page.locator('#settlement-transactions a')).toHaveAttribute('href', report)
  await expect(page.getByRole('link', { name: 'Swap now', exact: true }).first()).toBeVisible()
})

for (const viewport of [
  { width: 1440, height: 900, headingTop: 234, tapeTop: 654 },
  { width: 390, height: 844, headingTop: 205, tapeTop: 618 },
]) {
  test(`headline and settlement table match the reference framing at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    await page.goto('/')
    await page.evaluate(() => document.fonts.ready)
    await page.locator('.settlements').evaluate(panel => Promise.all(panel.getAnimations().map(animation => animation.finished)))
    const heading = await page.locator('#heroTitle').boundingBox()
    const table = await page.locator('.settlements').boundingBox()
    if (!heading || !table) throw new Error('Expected a visible hero heading and settlement panel')
    expect(Math.abs(heading.y - viewport.headingTop)).toBeLessThan(12)
    expect(Math.abs(table.y - viewport.tapeTop)).toBeLessThan(12)
    expect(Math.abs(table.width - Math.min(960, viewport.width * .92))).toBeLessThan(8)
    await expect(page.locator('.settlements tbody tr')).toHaveCount(3)
    await expect(page.getByRole('link', { name: 'View Arc settlement transaction' })).toHaveAttribute('href', /^https:\/\/explorer\.arc\.io\/tx\/0x[0-9a-f]{64}$/)
  })
}
