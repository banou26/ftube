import type { Browser, Locator, Page } from '@playwright/test'

import { chromium } from '@playwright/test'

import { installKeptPlayback } from './kept-playback'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { setupShortsRoutes } from './mock-shorts'
import { expect, hideFknNotice, test as base } from './test'

// The window of an Android app gives every video without a poster one of its own, which Chromium takes from this switch. Nothing
// that is shown here has its colour.
const SIGN = [255, 128, 0]
const test = base.extend<object, { app: Browser }>({
  app: [async ({}, use, { project }) => {
    const browser = await chromium.launch({
      ...project.use.launchOptions,
      headless: true,
      args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required', `--blink-settings=defaultVideoPosterURL=${project.use.baseURL}/__sign.svg`],
    })
    await use(browser)
    await browser.close()
  }, { scope: 'worker' }],
})

/** Opens an address where the video comes only once `starts` is called. */
const open = async (page: Page, path: string) => {
  await page.route('**/__sign.svg', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="rgb(${SIGN.join()})"/></svg>`,
  }))
  await hideFknNotice(page)
  await (path.startsWith('/shorts') ? setupShortsRoutes(page) : installMockPlayback(page))
  await page.unroute('**/src/player/shaka.ts*')
  await installKeptPlayback(page)
  await installEngineHook(page, () => ({
    call: async ({ method, args, next }) => {
      while (method === 'openPlayback' && !('__starts' in window)) await new Promise(resolve => setTimeout(resolve, 100))
      return next(...args)
    },
  }))
  await page.goto(path)
  return { starts: () => page.evaluate(() => { Object.assign(window, { __starts: true }) }) }
}
const inApp = async (browser: Browser) => {
  const context = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    viewport: { width: 390, height: 844 },
    userAgent: 'Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36',
  })
  const page = await context.newPage()
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'Notification') })
  return page
}
const middle = async (player: Locator) => {
  const picture = (await player.screenshot()).toString('base64')
  return player.evaluate(async (_, picture) => {
    const image = new Image()
    image.src = `data:image/png;base64,${picture}`
    await image.decode()
    const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d')!
    canvas.drawImage(image, 0, 0)
    return [...canvas.getImageData(image.width / 2, image.height / 2, 1, 1).data].slice(0, 3)
  }, picture)
}
const hasFrame = (player: Locator) => player.locator('video').evaluate(({ readyState, paused, currentTime }: HTMLVideoElement) => ({ frame: readyState >= 2, paused, currentTime }))

test('an Android app\'s window draws no sign of its own over a video, be it on its way, waiting at its first frame or playing', async ({ app }) => {
  const page = await inApp(app)
  await test.step('the window does it to a video without a poster', async () => {
    await open(page, '/privacy')
    await page.evaluate(() => { document.body.innerHTML = '<video style="width: 320px; height: 180px"></video>' })
    await expect.poll(() => middle(page.locator('video').locator('..'))).toEqual(SIGN)
  })
  // a player without words has no thumbnail over its video
  const player = page.locator('[data-player-root]').first()
  const { starts } = await open(page, '/embed/dockvid0001?ui=0')
  await expect(player.locator('video')).toBeVisible({ timeout: 60_000 })
  await page.waitForTimeout(1_000)
  expect(await middle(player)).toEqual([0, 0, 0])
  await starts()
  await expect.poll(() => hasFrame(player)).toEqual({ frame: true, paused: true, currentTime: 0 })
  await expect.poll(() => middle(player)).not.toEqual([0, 0, 0])
  expect(await middle(player)).not.toEqual(SIGN)
  await player.locator('video').evaluate((video: HTMLVideoElement) => video.play())
  await expect.poll(async () => (await hasFrame(player)).currentTime).toBeGreaterThan(0.5)
  expect(await middle(player)).not.toEqual(SIGN)
})

test('nor over a Short, whose thumbnail is behind it', async ({ app }) => {
  const page = await inApp(app)
  const { starts } = await open(page, '/shorts/shortvid001')
  const player = page.locator('[data-shorts-player-root]').first()
  await expect(player.locator('video')).toBeVisible({ timeout: 60_000 })
  await page.waitForTimeout(1_000)
  expect(await middle(player)).not.toEqual(SIGN)
  await starts()
  await expect.poll(async () => (await hasFrame(player)).currentTime).toBeGreaterThan(0.5)
  expect(await middle(player)).not.toEqual(SIGN)
})

test('a video that waits elsewhere shows its first frame', async ({ page }) => {
  const player = page.locator('[data-player-root]').first()
  const { starts } = await open(page, '/embed/dockvid0001?ui=0')
  await starts()
  await expect.poll(() => hasFrame(player), { timeout: 60_000 }).toEqual({ frame: true, paused: true, currentTime: 0 })
  await expect.poll(() => middle(player)).not.toEqual([0, 0, 0])
})
