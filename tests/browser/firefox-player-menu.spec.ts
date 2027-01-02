import { installGeneratedStream } from './generated-stream'
import { expect, hideFknNotice, test } from './test'

test.use({
  browserName: 'firefox',
  launchOptions: { headless: true, args: [], executablePath: undefined, firefoxUserPrefs: { 'media.volume_scale': '0.0' } },
  viewport: { width: 1440, height: 900 },
})

test('Firefox delivers a click on Auto where its picture-in-picture toggle appears', async ({ page, browserName }) => {
  expect(browserName).toBe('firefox')
  await hideFknNotice(page)
  await installGeneratedStream(page, { duration: 180 })
  await page.addInitScript(() => {
    if (window === top) sessionStorage.setItem('yt-client:tab-playback', JSON.stringify({ quality: 72 }))
  })
  await page.goto('/watch?v=dockvid0001')
  const video = page.locator('main [data-player-root] video')
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(0.5)
  await page.keyboard.press('k')
  await expect(video).toHaveJSProperty('paused', true)
  const quality = page.getByRole('button', { name: 'Quality', exact: true })
  await expect(quality).toHaveAccessibleDescription('72p')
  await quality.click()
  await page.getByRole('menuitem', { name: /^Auto/ }).click()
  await expect(quality).toHaveAccessibleDescription(/^Auto/)
  await expect(video).toHaveJSProperty('paused', true)
})
