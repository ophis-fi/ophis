import { test, expect } from '@playwright/test'

test('playground parses edits locally and shows exact offsets and token labels', async ({page}) => {
  await page.goto('/')
  await expect(page.getByRole('tab',{name:'Playground'})).toHaveAttribute('aria-selected','true')
  const input = page.getByRole('textbox',{name:'Example swap intent'})
  await expect(async () => {
    await input.fill('sell 2   ETH for USDC on Base')
    await expect(page.locator('.ents span')).toHaveText(['amount2','sellTokenETH','buyTokenUSDC','chainbase'],{timeout:300})
  }).toPass({timeout:6000})
  const text = await page.getByRole('tabpanel').innerText()
  expect(JSON.parse(text.slice(text.indexOf('{'))).data.entities[1].start).toBe(9)
  for (const [amount,normalized] of [['.5','0.5'],['0.5','0.5'],['1,000','1000']]) {
    await input.fill('swap '+amount+' ETH for USDC on Base')
    await expect(page.locator('.ents span').first()).toHaveText('amount'+normalized)
  }
  await input.fill('swap 1,00 ETH for USDC on Base')
  await expect(page.getByRole('tabpanel')).toContainText('"ok": false')
  for (const [label,slug] of [['Arc','arc'],['Robinhood Chain','robinhood'],['Plasma','plasma'],['X Layer','x layer']]) {
    await page.getByRole('textbox',{name:'Example swap intent'}).fill('swap 10 USDC for ETH on '+label)
    await expect(page.locator('.ents span').last()).toHaveText('chain'+slug)
  }
  await page.getByRole('textbox',{name:'Example swap intent'}).fill('<svg onload=alert(1)>')
  await expect(page.locator('.ents')).toHaveText('No entity found')
  await expect(page.locator('.code-body svg')).toHaveCount(0)
})

// Table-driven: per-tab assertions on the API contract
const TABS = [
  { label: 'curl', requestField: '"text":', responseWrap: '"ok": true', responseData: '"data":' },
  { label: 'JavaScript', requestField: 'text:', responseWrap: 'ok', responseData: 'data' },
  { label: 'Rust', requestField: '"text":', responseWrap: 'parsed.ok', responseData: 'parsed.data' },
]

for (const { label, requestField, responseWrap, responseData } of TABS) {
  test(`${label} tab uses the real API contract (text + ok+data wrapper)`, async ({ page }) => {
    await page.goto('/')
    {
      const tabBtn = page.locator('.code-section .tab', { hasText: label })
      await tabBtn.waitFor({ state: 'visible' })
      // The tabs are a Preact island (client:load). A click before hydration is
      // a no-op, so a fixed wait raced and flaked. Retry click-until-active:
      // Playwright re-runs the block until the tab gains `.active` (i.e. the
      // island has hydrated and the state update landed), with no magic delay.
      await expect(async () => {
        await tabBtn.click()
        await expect(tabBtn).toHaveClass(/active/, { timeout: 300 })
      }).toPass({ timeout: 6000 })
    }
    const body = await page.locator('.code-section .code-body').textContent()
    expect(body).toContain('swap.ophis.fi/api/intent')
    expect(body).toContain(requestField)
    // Response shape uses {ok, data} wrapper
    expect(body).toContain(responseWrap)
    expect(body).toContain(responseData)
    // Security: still no auth headers/keys
    expect(body).not.toMatch(/api[_-]?key|x-api-key|bearer|authorization/i)
  })
}

for (const width of [1440, 390]) {
  test(`switching examples keeps the integration layout stable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/#sdk')
    const editor = page.locator('#sdk .code-section')
    await page.locator('#sdk astro-island:not([ssr])').waitFor()
    await page.evaluate(() => document.fonts.ready)
    const measure = () => editor.evaluate(element => {
      const { x, width, right } = element.getBoundingClientRect()
      return { x, width, right }
    })
    const bounds = await measure()
    expect(bounds.right).toBeLessThanOrEqual(width)
    for (const { label } of TABS) {
      const tab = page.getByRole('tab', { name: label, exact: true })
      await tab.click()
      await expect(tab).toHaveAttribute('aria-selected', 'true')
      expect(await measure()).toEqual(bounds)
    }
  })
}
