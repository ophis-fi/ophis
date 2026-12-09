import { test, expect } from '@playwright/test'

import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const TOKENS_CSS = join(__dirname, '..', 'src', 'styles', 'tokens.css')
const GLOBAL_CSS = join(__dirname, '..', 'src', 'styles', 'global.css')

async function loadOphisStyles(page: import('@playwright/test').Page): Promise<void> {
  // tokens.css is generated, ensure it exists first
  if (!existsSync(TOKENS_CSS)) {
    // run prebuild to generate it
    const { execSync } = await import('node:child_process')
    execSync('node scripts/tokens-to-css.mjs', { cwd: join(__dirname, '..') })
  }
  await page.addStyleTag({ content: readFileSync(TOKENS_CSS, 'utf8') })
  // global.css imports tokens via @import; remove that line for the inline injection
  const globalCss = readFileSync(GLOBAL_CSS, 'utf8').replace(/@import[^;]+;\s*/, '')
  await page.addStyleTag({ content: globalCss })
  // Wait for styles to be applied — addStyleTag resolves when the sheet is added to the DOM
  // but a layout pass is needed before getComputedStyle is reliable.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
}

// Task 2.1 — global.css tests

test('reveal-up: fails open — visible until html.reveal-armed, then hidden unless .in-view', async ({ page }) => {
  // Disable transitions so opacity snaps to declared value immediately — avoids
  // mid-transition reads when CSS is injected after element creation.
  await page.setContent(`
    <style>*, *::before, *::after { transition: none !important; animation: none !important; }</style>
    <div class="reveal-up" id="t1">hello</div>
    <div class="reveal-up in-view" id="t2">visible</div>
  `)
  await loadOphisStyles(page)
  // FAIL-OPEN: until reveal.ts confirms IntersectionObserver and adds
  // html.reveal-armed, all content stays fully visible. So JS-off OR a failed/
  // absent reveal module can never blank the page (the prior bug + the new one
  // Codex flagged: JS on but reveal never runs).
  const failOpen = await page.locator('#t1').evaluate((el) => getComputedStyle(el).opacity)
  expect(parseFloat(failOpen)).toBe(1)
  // Once the reveal bootstrap arms the gate, the hidden initial state applies;
  // .in-view (also scoped under html.reveal-armed) reveals it.
  await page.evaluate(() => document.documentElement.classList.add('reveal-armed'))
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
  const hidden = await page.locator('#t1').evaluate((el) => getComputedStyle(el).opacity)
  const active = await page.locator('#t2').evaluate((el) => getComputedStyle(el).opacity)
  expect(parseFloat(hidden)).toBeLessThan(0.5)
  expect(parseFloat(active)).toBe(1)
})

test('nav is a solid surface with a hairline border once scrolled (no blur)', async ({ page }) => {
  await page.setContent(`<nav class="nav" id="n">nav</nav>`)
  await loadOphisStyles(page)
  const nav = page.locator('#n')
  const filter = await nav.evaluate((el) => getComputedStyle(el).backdropFilter)
  expect(filter === 'none' || filter === '').toBe(true)
  await nav.evaluate((el) => el.classList.add('scrolled'))
  const border = await nav.evaluate((el) => getComputedStyle(el).borderBottomColor)
  expect(border).not.toBe('rgba(0, 0, 0, 0)')
})

test('prefers-reduced-motion keeps reveal content visible', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce' })
  const page = await ctx.newPage()
  await page.setContent(`
    <div class="reveal-up" id="r">hidden</div>
  `)
  await loadOphisStyles(page)
  // reveal-up should be opacity 1 (forced by media query !important)
  const revealOp = await page.locator('#r').evaluate((el) => getComputedStyle(el).opacity)
  expect(parseFloat(revealOp)).toBe(1)
  await ctx.close()
})

// Steep illustration tests: the swap story renders its complete final scene in
// static markup (no JS needed) and the legacy cosmic layers are gone.

test('built dist has no legacy cosmic layers', async ({}, testInfo) => {
  const dist = join(__dirname, '..', 'dist', 'index.html')
  testInfo.skip(!existsSync(dist), 'dist/index.html not built yet')
  const html = readFileSync(dist, 'utf8')
  expect(html).not.toContain('bg-orbs')
  expect(html).not.toContain('class="particles"')
  expect(html).not.toContain('class="sparks"')
  expect(html).not.toContain('scroll-progress')
})

test('built dist includes the native workflow and accessible static explanation', async ({}, testInfo) => {
  const dist = join(__dirname, '..', 'dist','supported-chains','index.html')
  testInfo.skip(!existsSync(dist), 'dist/index.html not built yet')
  const html = readFileSync(dist, 'utf8')
  expect(html).toContain('id="playground"')
  for (const stage of ['Signed', 'DEX liquidity', 'Solvers compete', 'Batch auction', 'Received']) expect(html).toContain(stage)
  expect(html).toContain('aria-labelledby="scene-title scene-description"')
  expect(html).toContain('before crosschain delivery and receipt on Solana')
  expect(html).not.toContain('storyReplay')
})

// Task 2.2 — reveal.ts tests

test('reveal.ts adds .in-view when element is observed', async ({ page }) => {
  await page.setContent(`
    <div class="reveal-up" data-reveal id="r">visible after JS</div>
  `)
  await loadOphisStyles(page)
  const revealScript = readFileSync(join(__dirname, '..', 'src', 'lib', 'reveal.ts'), 'utf8')
    // strip TS syntax for inline injection
    .replace(/document\.querySelectorAll<HTMLElement>/g, 'document.querySelectorAll')
    .replace(/^export\s+\{\}\s*$/m, '')
  await page.addScriptTag({ content: revealScript })
  await page.waitForTimeout(120)
  await expect(page.locator('#r')).toHaveClass(/in-view/)
})

// Task 2.3 — nav-blur.ts tests

test('nav-blur toggles .scrolled past 40px scroll', async ({ page }) => {
  await page.setContent(`
    <div style="height: 200vh">
      <nav class="nav" id="nav">nav</nav>
    </div>
  `)
  await loadOphisStyles(page)
  // Strip the module's TS syntax so it parses when injected as a classic <script>.
  // nav-blur.ts is deliberately kept to a small, known set of TS constructs:
  // querySelector/querySelectorAll generics and single-param type annotations.
  const navBlurScript = readFileSync(join(__dirname, '..', 'src', 'lib', 'nav-blur.ts'), 'utf8')
    .replace(/\.(querySelector(?:All)?)<[^>]+>/g, '.$1') // generics: .querySelector(All)<T> -> .querySelector(All)
    .replace(/\((\w+):\s*[\w.]+\)/g, '($1)') // single-param annotations: (open: boolean) -> (open)
    .replace(/^export\s*\{\s*\};?\s*$/m, '')
  await page.addScriptTag({ content: navBlurScript })
  await expect(page.locator('#nav')).not.toHaveClass(/scrolled/)
  await page.evaluate(() => window.scrollTo(0, 100))
  await page.waitForTimeout(80)
  await expect(page.locator('#nav')).toHaveClass(/scrolled/)
})

test('preview orders enter at the reference cadence and can be paused', async ({ page }) => {
  await page.clock.install()
  await page.goto('/')
  const tape = page.locator('.settlements')
  await expect(tape).toHaveAttribute('data-playback','playing')
  const rows = tape.locator('tbody tr th')
  const original = await rows.allTextContents()
  await page.clock.runFor(1700)
  expect(await rows.first().textContent()).toBe(original.at(-1))
  await tape.getByRole('button',{name:'Pause motion'}).click()
  await page.mouse.move(0,0)
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur())
  const paused = await rows.allTextContents()
  await page.clock.runFor(3400)
  expect(await rows.allTextContents()).toEqual(paused)
  await tape.getByRole('button',{name:'Resume motion'}).click()
  await page.mouse.move(0,0)
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur())
  await page.clock.runFor(1700)
  expect(await rows.first().textContent()).toBe(paused.at(-1))
})

test('auction progresses through moving trails, winner selection and settlement', async ({ page }) => {
  await page.goto('/')
  const board = page.locator('[data-auction]')
  await board.scrollIntoViewIfNeeded()
  await expect(board).toHaveAttribute('data-playback','playing')
  await expect.poll(() => board.locator('.routes path').first().evaluate(path => Number.parseFloat(getComputedStyle(path).strokeDashoffset)), {timeout:4000}).toBeLessThan(1)
  await expect(board.locator('g.win')).toHaveCount(1,{timeout:6500})
  await expect(board).toHaveAttribute('data-settled','',{timeout:4500})
})

test('reduced motion keeps the receipt table and auction still', async ({ page }) => {
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto('/')
  await expect(page.locator('.settlements [data-motion-control]')).toBeHidden()
  const receipts = page.locator('.settlements tbody tr th')
  const first = await receipts.first().textContent()
  await page.waitForTimeout(1800)
  expect(await receipts.first().textContent()).toBe(first)
  const board = page.locator('[data-auction]')
  await board.scrollIntoViewIfNeeded()
  await expect(board).not.toHaveAttribute('data-playback','playing')
  await expect(board.locator('.outcome')).toHaveCSS('opacity','1')
})

test('enabling reduced motion during the auction shows the static outcome', async ({ page }) => {
  await page.goto('/')
  const board = page.locator('[data-auction]')
  await board.scrollIntoViewIfNeeded()
  await expect(board).toHaveAttribute('data-playback','playing')
  await page.emulateMedia({reducedMotion:'reduce'})
  await expect(board).toHaveAttribute('data-playback','paused')
  await expect(board.locator('.outcome')).toHaveCSS('opacity','1')
})

test('solver bars stop mid-race and resume from their paused position', async ({ page }) => {
  await page.goto('/')
  const race = page.locator('.home-final .race')
  const bar = race.locator('.track i').first()
  await race.scrollIntoViewIfNeeded()
  await expect(race).toHaveAttribute('data-playback','playing')
  const scale = () => bar.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)
  await expect.poll(scale).toBeGreaterThan(.1)
  await page.locator('.settlements [data-motion-control]').evaluate(button => (button as HTMLButtonElement).click())
  await expect(race).toHaveAttribute('data-playback','paused')
  const paused = await scale()
  await page.waitForTimeout(300)
  expect(await scale()).toBe(paused)
  await page.locator('.settlements [data-motion-control]').evaluate(button => (button as HTMLButtonElement).click())
  await expect.poll(scale).toBeGreaterThan(paused)
})

test('route weights, terminal confirmation and winning bid match the illustrations', async ({page}) => {
  await page.goto('/')
  const route = page.locator('#route')
  await route.scrollIntoViewIfNeeded()
  const weights = route.locator('.rbar b')
  await expect(weights).toHaveText(['64%','18%','18%'])
  await expect(weights.first()).toHaveText('42%',{timeout:5000})
  const terminal = page.locator('.term')
  await terminal.scrollIntoViewIfNeeded()
  await expect(terminal.locator('.result')).toBeVisible({timeout:5000})
  await expect(terminal.locator('.result')).toContainText('Added MCP server ophis')
  const race = page.locator('.home-final .race')
  await race.scrollIntoViewIfNeeded()
  await expect(race.locator('.win')).toContainText('OKX',{timeout:5000})
  await expect(race.locator('.win .q')).toHaveText('0.68726')
  await expect(race.locator('.race-status')).toContainText('+0.43%')
})
