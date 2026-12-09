import { test, expect } from '@playwright/test'

test('SDK commands copy the full text and JavaScript shows signing safeguards', async ({page,context}) => {
  await context.grantPermissions(['clipboard-read','clipboard-write'])
  await page.goto('/')
  const commands = page.locator('.cmd')
  await expect(commands).toHaveCount(3)
  for (const command of await commands.all()) {
    await command.getByRole('button').click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(await command.locator('.c').innerText())
  }
  await page.getByRole('tab',{name:'JavaScript'}).click()
  await expect(page.getByRole('tabpanel')).toContainText('assertReceiverIsOwner')
  await expect(page.getByRole('tabpanel')).toContainText('getOphisOrderbookUrl')
})
