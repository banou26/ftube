import type { Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const ONE = '/watch?v=dockvid0001'

const placeIn = async (page: Page) => {
  const video = page.locator('main [data-player-root] video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).readyState)).toBe(4)
  return video.evaluate(element => (element as HTMLVideoElement).currentTime)
}

const seek = (page: Page, to: number) =>
  page.locator('main [data-player-root] video').evaluate((element, seconds) => { (element as HTMLVideoElement).currentTime = seconds }, to)

const near = (place: number, expected: number) => {
  expect(place).toBeGreaterThanOrEqual(expected)
  expect(place).toBeLessThan(expected + 5)
}

test.beforeEach(async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.setViewportSize({ width: 1280, height: 900 })
})

test('a video opened again goes on where it was left, and starts over once it was watched (APP-2137)', async ({ page }) => {
  await page.goto(ONE)
  near(await placeIn(page), 0)
  await seek(page, 100)

  await page.goto('/watch?v=prevvid0002')
  near(await placeIn(page), 0)
  await page.goto(ONE)
  near(await placeIn(page), 97)

  await page.reload()
  near(await placeIn(page), 97)

  await seek(page, 175)
  await page.reload()
  near(await placeIn(page), 0)
})

test('a time in a link wins, but only once (APP-2137)', async ({ page }) => {
  await page.goto(ONE)
  await placeIn(page)
  await seek(page, 140)

  await page.goto(`${ONE}&t=60`)
  near(await placeIn(page), 60)
  await seek(page, 100)
  await page.reload()
  near(await placeIn(page), 97)

  await page.goto('/watch?v=prevvid0002')
  await placeIn(page)
  await page.goBack()
  near(await placeIn(page), 97)
})

test('the preview of a card goes on where its video was left, and so does a click on it (APP-2137)', async ({ page }) => {
  await page.goto('/results?search_query=mock')
  const thumb = page.locator('article.result a.thumb').first()
  await expect(thumb).toBeVisible({ timeout: 30_000 })
  const id = new URL(await thumb.evaluate(link => (link as HTMLAnchorElement).href)).searchParams.get('v')
  await page.evaluate(video => localStorage.setItem('yt-client:places', JSON.stringify([[video, 100]])), id)

  await thumb.hover()
  const preview = page.locator('article.result').first().locator('[data-painted]')
  await expect(preview).toBeVisible({ timeout: 15_000 })
  near(await preview.locator('video').evaluate(element => (element as HTMLVideoElement).currentTime), 97)
  await preview.locator('.preview-surface-link').click()
  await expect(page).toHaveURL(new RegExp(`/watch\\?v=${id}`))
  expect(await placeIn(page)).toBeGreaterThanOrEqual(97)
})

test('Resume where you left off can be turned off, which forgets every video (APP-2137)', async ({ page }) => {
  await page.goto(ONE)
  await placeIn(page)
  await seek(page, 100)

  await page.goto('/settings?section=playback')
  const row = page.getByRole('checkbox', { name: 'Resume where you left off' })
  await expect(row).toBeChecked()
  await row.click()
  await expect(row).not.toBeChecked()
  expect(await page.evaluate(() => localStorage.getItem('yt-client:places'))).toBeNull()

  await page.goto(ONE)
  near(await placeIn(page), 0)
})
