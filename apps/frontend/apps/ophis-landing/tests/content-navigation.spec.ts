import { expect, test } from '@playwright/test'

test('blog readers can filter posts by topic and restore the full list', async ({ page }) => {
  await page.goto('/blog')
  const cards = page.locator('.post-card')
  const all = await cards.count()
  const solanaCards = page.locator('.post-card[data-tags*=\'"solana"\']')
  const expected = await solanaCards.count()
  expect(expected).toBeGreaterThan(0)
  expect(expected).toBeLessThan(all)
  await page.getByLabel('Filter by topic').selectOption('solana')
  await expect(page.locator('.post-card:visible')).toHaveCount(expected)
  await expect(solanaCards.first()).toBeVisible()
  await expect(page.locator('.post-card:visible:not([data-tags*=\'"solana"\'])')).toHaveCount(0)
  await page.getByLabel('Filter by topic').selectOption({ label: 'All topics' })
  await expect(page.locator('.post-card:visible')).toHaveCount(all)
})

for (const singleHeading of [false, true]) {
  test(singleHeading ? 'short articles omit section navigation' : 'article links preserve IDs and avoid collisions', async ({ page }) => {
    await page.route('**/pricing', async (route) => {
      const response = await route.fetch()
      const html = await response.text()
      const headings = singleHeading ? '<h2>Fees</h2>' : '<h2 id="article-section-2">Fees</h2><h2>Limits</h2>'
      const body = html.replace(/(<div class="prose"[^>]*>)[\s\S]*?(<\/div>\s*<\/article>)/, '$1' + headings + '$2')
      expect(body).not.toBe(html)
      await route.fulfill({ response, body })
    })
    await page.goto('/pricing')
    const navigation = page.locator('#article-sections')
    if (singleHeading) {
      await expect(page.locator('.prose h2')).toHaveCount(1)
      await expect(navigation).toBeHidden()
      await expect(navigation.getByRole('link')).toHaveCount(0)
      return
    }
    await expect(navigation.getByRole('link')).toHaveCount(2)
    await expect(navigation.getByRole('link', { name: 'Fees' })).toHaveAttribute('href', '#article-section-2')
    const limits = navigation.getByRole('link', { name: 'Limits' })
    await limits.click()
    await expect(page.locator(':target')).toHaveText('Limits')
    await expect(page.locator('[id="article-section-2"]')).toHaveCount(1)
  })
}
