import { test, expect } from '@playwright/test'

test('Base layout renders Ophis meta + redirect script', async ({ page }) => {
  await page.goto('/')
  expect(await page.title()).toContain('Ophis')
  const ogTitle = await page.locator('meta[property="og:title"]').getAttribute('content')
  expect(ogTitle).toContain('Ophis')
  const image = 'https://ophis.fi/ophis-social-3d-202612.png'
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', image)
  await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute('content', image)
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image')
  await expect(page.locator('meta[property="og:image:width"]')).toHaveAttribute('content', '1280')
  await expect(page.locator('meta[property="og:image:height"]')).toHaveAttribute('content', '640')
  const response = await page.request.get(new URL(image).pathname)
  expect(response.ok()).toBe(true)
  const bytes = await response.body()
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1280, 640])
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

test('fee terms fit inside the build panel on a 320px phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto('/')
  const panel = await page.locator('#build .build').boundingBox()
  const descriptions = page.locator('#build .brow p')
  await expect(descriptions).toHaveCount(3)
  for (const description of await descriptions.all()) {
    const bounds = await description.boundingBox()
    if (!panel || !bounds) throw new Error('Expected a visible build panel and fee description')
    expect(bounds.width).toBeGreaterThan(180)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(panel.x + panel.width)
  }
})
