import type { Locator, Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const openTouchWatch = async (page: Page) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await installMockPlayback(page)
  await page.goto('/watch?v=dockvid0001')
  const playerRoot = page.locator('[data-player-root]')
  const video = playerRoot.locator('video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => video.evaluate(el => !(el as HTMLVideoElement).paused && (el as HTMLVideoElement).currentTime > 0)).toBe(true)
  return { playerRoot, video, controls: playerRoot.locator('[aria-label="Seek"]').locator('..') }
}

const timeOf = (video: Locator) => video.evaluate(el => (el as HTMLVideoElement).currentTime)

const tapAt = async (page: Page, video: Locator, fraction: number) => {
  const box = (await video.boundingBox())!
  await page.touchscreen.tap(Math.round(box.x + box.width * fraction), Math.round(box.y + box.height / 2))
}

test('double taps on the right half seek forward 10 s and each further tap adds 10 s, on the left half back, and a lone tap still only shows the controls (APP-1379)', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  try {
    const { video, controls } = await openTouchWatch(page)
    await video.evaluate(el => { (el as HTMLVideoElement).currentTime = 60 })
    await expect(controls).not.toHaveClass(/visible/, { timeout: 15_000 })

    const before = await timeOf(video)
    await tapAt(page, video, 0.75)
    await tapAt(page, video, 0.75)
    await expect(page.locator('[data-bezel="forward"]')).toContainText('+ 10')
    const once = await timeOf(video)
    expect(once - before).toBeGreaterThanOrEqual(10)
    expect(once - before).toBeLessThan(12)

    await tapAt(page, video, 0.75)
    await expect(page.locator('[data-bezel="forward"]')).toContainText('+ 20')
    const twice = await timeOf(video)
    expect(twice - before).toBeGreaterThanOrEqual(20)
    expect(twice - before).toBeLessThan(22)

    // the controls were hidden before the first tap, so they are hidden again after the seek
    await expect(controls).not.toHaveClass(/visible/)

    await page.waitForTimeout(900)
    const beforeBack = await timeOf(video)
    await tapAt(page, video, 0.25)
    await tapAt(page, video, 0.25)
    await expect(page.locator('[data-bezel="back"]')).toContainText('10')
    const back = await timeOf(video)
    expect(beforeBack - back).toBeGreaterThan(8)
    expect(beforeBack - back).toBeLessThanOrEqual(10)

    // a lone tap after the run has ended shows the controls and does not seek
    await page.waitForTimeout(900)
    await expect(controls).not.toHaveClass(/visible/)
    const beforeLone = await timeOf(video)
    await tapAt(page, video, 0.75)
    await expect(controls).toHaveClass(/visible/)
    const lone = await timeOf(video)
    expect(lone - beforeLone).toBeLessThan(2)
    expect(lone - beforeLone).toBeGreaterThanOrEqual(0)
  } finally {
    await context.close()
  }
})
