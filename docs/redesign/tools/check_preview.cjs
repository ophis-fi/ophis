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
    console.log('Explorer text, private-network selection and Solana fee display passed.')
  } finally {
    await browser.close()
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
