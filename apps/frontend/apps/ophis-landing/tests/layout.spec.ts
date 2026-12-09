import { test, expect } from '@playwright/test'

test('Base layout renders Ophis meta + redirect script', async ({ page }) => {
  await page.goto('/')
  expect(await page.title()).toContain('Ophis')
  const ogTitle = await page.locator('meta[property="og:title"]').getAttribute('content')
  expect(ogTitle).toContain('Ophis')
  // redirect script must check localStorage + use the literal swap subdomain
  const html = await page.content()
  expect(html).toContain('ophis_wallet_connected')
  expect(html).toContain("'https://swap.ophis.fi/'")
})

test('body and hero use the self-hosted Geist family', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('body')).toHaveCSS('font-family', /^Geist,/)
  await expect(page.locator('#heroTitle')).toHaveCSS('font-family', /^Geist,/)
  await page.evaluate(() => document.fonts.ready)
  expect(await page.evaluate(() => document.fonts.check('500 16px Geist'))).toBe(true)
})
