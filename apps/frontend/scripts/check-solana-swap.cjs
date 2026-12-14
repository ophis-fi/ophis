// Run against a Solana-enabled frontend with node scripts/check-solana-swap.cjs http://127.0.0.1:3000
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { chromium } = createRequire(require.resolve('../apps/ophis-landing/package.json'))('@playwright/test')

const base = new URL(process.argv[2] || 'http://127.0.0.1:3000')
const token = {
  chainId: 101,
  address: '8'.repeat(43),
  name: 'Long ticker fixture',
  symbol: 'XYZ'.repeat(20),
  decimals: 4,
}

;(async () => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' })
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.href === 'https://tokens.coingecko.com/solana/all.json') {
        return route.fulfill({ json: { tokens: [token] }, headers: { 'Access-Control-Allow-Origin': '*' } })
      }
      return url.origin === base.origin ? route.continue() : route.abort()
    })
    await page.addInitScript(() => localStorage.setItem('ophis_consent', 'denied'))
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 860 })
      await page.goto(new URL('/#/swap?network=solana', base).href, { waitUntil: 'domcontentloaded' })
      const form = page.getByRole('form', { name: 'Solana swap' })
      await form.getByRole('button', { name: /^Sell token:/ }).click()
      await page.getByRole('textbox', { name: 'Search tokens' }).fill(token.name)
      await page.getByTitle(token.address).click()
      const button = form.getByRole('button', { name: 'Sell token: ' + token.symbol })
      await button.waitFor()
      await page.evaluate(() => document.fonts.ready)
      const fits = await button.evaluate((element) => {
        const symbol = element.querySelector('bdi')
        const row = element.parentElement.getBoundingClientRect()
        const bounds = element.getBoundingClientRect()
        const arrow = element.querySelector('svg').getBoundingClientRect()
        return (
          bounds.left >= row.left &&
          bounds.right <= row.right &&
          arrow.width >= 14 &&
          arrow.right <= bounds.right &&
          symbol.clientWidth > 0 &&
          symbol.scrollWidth > symbol.clientWidth &&
          getComputedStyle(symbol).textOverflow === 'ellipsis'
        )
      })
      assert.ok(fits, 'Long ticker must truncate inside the selector and keep the arrow visible at ' + width + 'px')
    }
  } finally {
    await browser.close()
  }
})().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
