import { test, expect } from '@playwright/test'

test('final CTA presents the swap and docs paths', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.final h2')).toContainText('Solvers race for your order.')
  await expect(page.locator('.final h2')).toContainText('You keep the surplus.')
  await expect(page.locator('.final p')).toContainText('after applicable fees.')
  await expect(page.locator('.final .cta-primary')).toHaveAttribute('href', 'https://swap.ophis.fi/#/swap')
  await expect(page.locator('.final .cta-secondary')).toHaveAttribute('href', 'https://docs.ophis.fi')
})

test('footer has four navigation columns', async ({ page }) => {
  await page.goto('/')
  const cols = page.locator('.footer .footer-col')
  await expect(cols).toHaveCount(4)
  await expect(page.locator('.footer .copyright')).toContainText('2026')
  await expect(cols.locator('h3')).toHaveText(['Product','Resources','Company','Reach'])
  await expect(page.locator('.footer').getByRole('link',{name:'Telegram'})).toHaveAttribute('href', 'https://t.me/ophisfi')
  // GPL-3.0 intentionally removed from the footer.
  await expect(page.locator('.footer .copyright')).not.toContainText('GPL')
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
