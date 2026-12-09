const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = createRequire(path.resolve(__dirname, '../../../apps/frontend/apps/ophis-landing/package.json'))('@playwright/test')

async function main() {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.route(/^https?:/, route => route.abort())
    const app = pathToFileURL(path.resolve(__dirname, '../site/app.html')).href
    await page.goto(app + '#/explorer')
    for (const query of ['name&amp;.eth', 'name&amp;', '']) {
      await page.locator('#x-q').fill(query)
      await page.locator('#x-q').press('Enter')
      const text = await page.locator('#x-res').innerText()
      if (query) assert.ok(text.includes(query))
      else assert.equal(text, '')
    }

    await page.goto(app + '#/swap')
    const privateButton = page.locator('#privBtn')
    const title = page.locator('#swapTitle')
    async function selectChain(name) {
      await page.locator('#chainBtn').click()
      await page.locator(`#pop-chain [data-n="${name}"]`).click()
    }
    for (const name of ['ethereum', 'arbitrum', 'bnb']) {
      await selectChain(name)
      await privateButton.click()
      assert.equal(await title.innerText(), 'Private swap')
      await selectChain('solana')
      assert.equal(await title.innerText(), 'Swap')
      assert.equal(await privateButton.isVisible(), false)
      assert.equal(await privateButton.isDisabled(), true)
      assert.match(await page.locator('#s-fee').innerText(), /SOL/)
    }
    await page.locator('[data-m="pro"]').click()
    assert.match(await page.locator('#sx-break').innerText(), /Separate SOL fee/)
    await selectChain('base')
    assert.equal(await privateButton.isVisible(), false)
    await selectChain('ethereum')
    assert.equal(await privateButton.getAttribute('aria-pressed'), 'false')
    await page.goto(app + '#/limit')
    const price = page.locator('#l-price')
    await page.locator('#ls-in').fill('1')
    await page.locator('#l-chips button').first().click()
    assert.match(await price.inputValue(), /^\d{4,}(\.\d+)?$/)
    await price.fill('1456.69')
    await price.press('Tab')
    assert.equal(await price.inputValue(), '1456.69')
    assert.equal(await page.locator('#lb-in').inputValue(), '1,456.69')

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(new URL('docs/index.html', app).href)
    const menu = page.locator('#menu')
    await menu.click()
    assert.equal(await menu.getAttribute('aria-expanded'), 'true')
    await menu.click()
    assert.equal(await menu.getAttribute('aria-expanded'), 'false')
    assert.equal(await page.locator('#side').isVisible(), false)
    console.log('Explorer text, private swaps, Solana fees, limit prices and the mobile docs menu passed.')
  } finally {
    await browser.close()
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
