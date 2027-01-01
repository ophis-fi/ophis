import { test, expect } from '@playwright/test'

test('final CTA presents the swap and docs paths', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.final h2')).toContainText('Solvers race for your order.')
  await expect(page.locator('.final h2')).toContainText('You keep the surplus.')
  await expect(page.locator('.final p')).toContainText('after applicable fees.')
  await expect(page.locator('.final .cta-primary')).toHaveAttribute('href', 'https://swap.ophis.fi/#/swap')
  await expect(page.locator('.final .cta-secondary')).toHaveAttribute('href', 'https://docs.ophis.fi')
})

for (const route of ['/', '/stablecoin-swaps', '/learn', '/swap/ink', '/blog']) {
  test(`compact footer on ${route}`, async ({ page }) => {
    await page.goto(route)
    const cols = page.locator('.footer .footer-col')
    await expect(cols).toHaveCount(4)
    await expect(page.locator('.footer .copyright')).toContainText(String(new Date().getUTCFullYear()))
    await expect(cols.locator('h3')).toHaveText(['Product','Resources','Company','Reach'])
    await expect(page.locator('.footer').getByRole('link',{name:'Telegram'})).toHaveAttribute('href', 'https://t.me/ophisfi')
    await expect(page.getByRole('button', { name: 'Analytics preferences' })).toHaveCount(1)
    expect(await cols.evaluateAll(items => items.map(col => col.querySelectorAll('li').length))).toEqual([7, 6, 5, 4])
    // GPL-3.0 intentionally removed from the footer.
    await expect(page.locator('.footer .copyright')).not.toContainText('GPL')
  })
}

test('the Top button stays clear of analytics preferences', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/stablecoin-swaps')
  const top = page.getByRole('button', { name: 'Back to top' })
  const preferences = page.getByRole('button', { name: 'Analytics preferences' })
  for (const width of [320, 1260, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect(top).toBeInViewport()
    const [button, label] = await Promise.all([top.boundingBox(), preferences.boundingBox()])
    if (!label || !button) throw new Error('Footer controls are missing at ' + width + 'px')
    expect(label.x + label.width).toBeLessThan(button.x)
    await top.click()
    await expect(page.locator('#main')).toBeFocused()
    await expect(top).toBeHidden()
  }
})

test('analytics preferences reopen after a decision and save the new choice', async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('ophis_consent','denied'))
  await page.goto('/')
  await page.getByRole('button',{name:'Analytics preferences'}).click()
  const dialog = page.getByRole('dialog',{name:'Analytics consent'})
  await dialog.getByRole('button',{name:'Accept'}).click()
  await expect(dialog).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('ophis_consent'))).toBe('granted')
  await expect(page.getByRole('button',{name:'Analytics preferences'})).toBeFocused()
})

for (const reducedMotion of ['reduce','no-preference'] as const) {
  test(`scroll control and back-to-top work with ${reducedMotion} motion`, async ({page}) => {
    await page.emulateMedia({reducedMotion})
    await page.goto('/')
    const slider = page.getByRole('slider',{name:'Scroll page'})
    await expect(slider).toBeVisible()
    await expect(page.locator('html')).toHaveCSS('scrollbar-width', 'none')
    await page.setViewportSize({ width: 700, height: 800 })
    await expect(slider).toBeHidden()
    await expect(page.locator('html')).toHaveCSS('scrollbar-width', 'auto')
    await page.setViewportSize({ width: 1280, height: 800 })
    await slider.focus()
    await slider.press('End')
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(900)
    await page.getByRole('button',{name:'Back to top'}).click()
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
    await expect(page.locator('#main')).toBeFocused()
  })
}
