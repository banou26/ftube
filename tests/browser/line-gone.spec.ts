import type { Page } from '@playwright/test'

import { installKeptPlayback } from './kept-playback'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { setupShortsRoutes } from './mock-shorts'
import { expect, hideFknNotice, test } from './test'

/* A line that falls silent, as in a tunnel or a lift: nothing comes, FTube's own address gives no answer, and the browser
   says that it is online. A piece of a video then fails after 8 s (measured 2026-12-25), here at once. */

type Told = { opened: number, line: 'gone' | 'slow' | 'fine' }

/** Opens a page whose video, for the real Shaka, has its first seconds and nothing after them, or not even opens. */
const openOver = async (page: Page, path: string, { line, opens = true }: { line: 'gone' | 'slow', opens?: boolean }) => {
  let now: Told['line'] = line
  await hideFknNotice(page)
  await (path.startsWith('/shorts') ? setupShortsRoutes(page) : installMockPlayback(page))
  await page.unroute('**/src/player/shaka.ts*')
  await installKeptPlayback(page)
  await installEngineHook(page, ({ line, opens }) => {
    const told: Told = { opened: 0, line }
    Object.assign(window, { told })
    return {
      call: async ({ method, args, next }) => {
        const [request, progress] = args as [{ range: { start: number } }, (phase: string) => void]
        if (method === 'openPlayback') told.opened += 1
        const waits = method === 'openPlayback' ? !opens : method === 'requestSegment' && request.range.start > 30_000
        if (waits && told.line === 'gone') throw new TypeError('Request failed with error code 7: Could not connect to server')
        while (waits && told.line === 'slow') {
          progress('body')
          await new Promise(resolve => setTimeout(resolve, 500))
        }
        return next(...args)
      },
    }
  }, { line, opens })
  await page.route(url => url.pathname === '/', (route) => {
    if (route.request().method() !== 'HEAD' || now === 'fine') return route.fallback()
    // behind all that a slow line has to bring first
    if (now === 'gone') return route.abort('connectionfailed')
  })
  await page.goto(path)
  return {
    comesBack: async () => {
      now = 'fine'
      await page.evaluate(() => { (window as unknown as { told: Told }).told.line = 'fine' })
    },
    opened: () => page.evaluate(() => (window as unknown as { told: Told }).told.opened),
  }
}

const words = (page: Page) => page.getByText('No connection')
const shown = (page: Page) => page.locator('video').first().evaluate((video) => {
  const { currentTime, videoWidth } = video as HTMLVideoElement
  return { currentTime, videoWidth }
})

for (const [name, path] of [['a video', '/watch?v=dockvid0001'], ['an embed', '/embed/dockvid0001?autoplay=1'], ['a Short', '/shorts/shortvid001']] as const) {
  test(`${name} keeps its picture and its place while the line is gone, says so, and plays on once it is back`, async ({ page }) => {
    const line = await openOver(page, path, { line: 'gone' })
    await expect(words(page)).toBeVisible({ timeout: 40_000 })
    await expect(page.locator('.spinner')).toBeVisible()
    const stopped = await shown(page)
    expect(stopped.currentTime).toBeGreaterThan(1)
    expect(stopped.videoWidth).toBe(256)
    // long enough for all tries of Shaka and of the player
    await page.waitForTimeout(12_000)
    expect(await shown(page)).toEqual(stopped)
    await expect(words(page)).toBeVisible()
    await line.comesBack()
    await expect.poll(async () => (await shown(page)).currentTime).toBeGreaterThan(stopped.currentTime + 1)
    await expect(words(page)).toHaveCount(0)
    expect(await line.opened()).toBe(1)
  })
}

test('a paused video says nothing about the line', async ({ page }) => {
  await openOver(page, '/watch?v=dockvid0001', { line: 'gone' })
  await expect(words(page)).toBeVisible({ timeout: 40_000 })
  await page.keyboard.press('k')
  await expect(words(page)).toHaveCount(0)
  await page.keyboard.press('k')
  await expect(words(page)).toBeVisible()
})

test('nor does one over a line that is only slow, though FTube\'s own address does not answer in time', async ({ page }) => {
  const line = await openOver(page, '/watch?v=dockvid0001', { line: 'slow' })
  await expect.poll(async () => (await shown(page)).currentTime, { timeout: 40_000 }).toBeGreaterThan(1)
  await expect(page.locator('[data-player-root] .spinner')).toBeVisible({ timeout: 20_000 })
  let said = 0
  for (let look = 0; look < 50; look += 1) {
    said += await words(page).count()
    await page.waitForTimeout(250)
  }
  expect(said).toBe(0)
  await line.comesBack()
  await expect(page.locator('[data-player-root] .spinner')).toHaveCount(0)
  expect(await line.opened()).toBe(1)
})

test('a video opened while the line is gone is asked for until it comes, and says why it does not', async ({ page }) => {
  const line = await openOver(page, '/watch?v=dockvid0001', { line: 'gone', opens: false })
  await expect(words(page)).toBeVisible({ timeout: 40_000 })
  await expect.poll(line.opened, { timeout: 30_000 }).toBeGreaterThan(6)
  await expect(page.locator('.playback-status')).toHaveCount(0)
  await line.comesBack()
  await expect.poll(async () => (await shown(page)).currentTime).toBeGreaterThan(1)
  await expect(words(page)).toHaveCount(0)
})
