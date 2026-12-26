import { firefox } from '@playwright/test'

import { installKeptPlayback } from './kept-playback'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test as base } from './test'

// Firefox that lets a site keep nothing, where to read localStorage or open a channel throws. The runner hands every browser the
// config's launch options, so Chrome's are cleared.
const test = base.extend<object, object>({
  browser: [async ({}, use) => {
    const browser = await firefox.launch({
      headless: true,
      executablePath: undefined,
      args: [],
      firefoxUserPrefs: { 'media.volume_scale': '0.0', 'network.cookie.cookieBehavior': 2 },
    })
    await use(browser)
    await browser.close()
  }, { scope: 'worker' }],
})

test('a browser that keeps nothing for a site gets FTube, plays a video and can take back what it did', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(`${error.message}\n${error.stack}`))
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.unroute('**/src/player/shaka.ts*')
  await installKeptPlayback(page)
  await page.goto('/watch?v=dockvid0001')
  await expect.poll(() => page.locator('[data-player-root] video').evaluate((video: HTMLVideoElement) => video.currentTime), { timeout: 60_000 }).toBeGreaterThan(1)
  expect(await page.evaluate(() => { try { return typeof localStorage } catch (error) { return (error as Error).name } })).toBe('SecurityError')

  const card = page.getByRole('link', { name: /Second Preview Video/ }).first()
  await card.hover()
  await page.getByRole('button', { name: 'More actions for Second Preview Video' }).click()
  await page.getByRole('menuitem', { name: 'Not interested' }).click()
  await expect(card).toBeHidden()
  await page.getByRole('button', { name: 'Undo' }).last().click()
  await expect(card).toBeVisible()

  // what waits for an idle moment
  await page.waitForTimeout(3_000)
  expect(errors).toEqual([])
})
