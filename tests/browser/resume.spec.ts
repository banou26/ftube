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

/** Says that the video was left there on an earlier visit. */
const leave = (page: Page, at: number) =>
  page.evaluate(seconds => localStorage.setItem('yt-client:places', JSON.stringify([['dockvid0001', seconds]])), at)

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

/** The preview of a card whose video was left at 1:40. */
const previewOfLeft = async (page: Page) => {
  await page.goto('/results?search_query=mock')
  await leave(page, 100)
  const card = page.locator('article.result').first()
  await card.locator('a.thumb').hover({ timeout: 30_000 })
  const preview = card.locator('[data-painted]')
  await expect(preview).toBeVisible({ timeout: 15_000 })
  near(await preview.locator('video').evaluate(element => (element as HTMLVideoElement).currentTime), 97)
  return preview
}

test('the preview of a card goes on where its video was left, and so does a click on it (APP-2137)', async ({ page }) => {
  await (await previewOfLeft(page)).locator('.preview-surface-link').click()
  await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
  expect(await placeIn(page)).toBeGreaterThanOrEqual(97)
})

for (const [moved, to] of [['moved to its beginning', 0], ['played to its end', 180]] as const) {
  test(`a preview ${moved} starts its video over (APP-2137)`, async ({ page }) => {
    const preview = await previewOfLeft(page)
    await preview.locator('video').evaluate((element, to) => {
      const video = element as HTMLVideoElement
      video.currentTime = to
      Object.defineProperty(video, 'ended', { value: to === video.duration })
    }, to)
    await preview.locator('.preview-surface-link').click()
    await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
    near(await placeIn(page), 0)
  })
}

test('a clip played or previewed in the Share window leaves the place of its video alone (APP-2137)', async ({ page }) => {
  await page.goto('/privacy')
  await leave(page, 150)
  await page.goto(`${ONE}&start=40&end=60`)
  near(await placeIn(page), 40)
  await page.locator('.actions').getByRole('button', { name: 'Share', exact: true }).click()
  const share = page.getByRole('dialog', { name: 'Share' })
  await share.getByRole('button', { name: 'Preview', exact: true }).click()
  // longer than a place waits to be kept
  await page.waitForTimeout(6_000)
  await share.getByRole('button', { name: 'Close', exact: true }).click()
  await page.goto(ONE)
  near(await placeIn(page), 147)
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
