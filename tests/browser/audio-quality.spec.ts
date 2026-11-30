import type { Page } from '@playwright/test'

import { expect, plainTest as test } from './test'

/* Shaka prices a variant as video plus audio. With Opus 249 (49 kbps) and 250 (65 kbps) in the manifest, a pinned
   high quality on a short bandwidth estimate played with 249, and ABR stays off after the pick, so the low audio stayed
   for the whole video (APP-1212). youtube.com streams 251 at every quality (measured 2026-11-30). */

const VIDEO_ID = 'dQw4w9WgXcQ'

type TraceEntry = { kind: string, track: string, formatKey: string }

const audioMediaKeys = (page: Page) =>
  page.evaluate(() =>
    ((globalThis as { __segmentTrace?: TraceEntry[] }).__segmentTrace ?? [])
      .filter((entry) => entry.track === 'audio' && entry.kind === 'media')
      .map((entry) => entry.formatKey),
  )

const playAt = async (page: Page, quality: number) => {
  await page.addInitScript((saved) => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify(saved))
  }, { quality, captionsEnabled: false, captionsChosen: true })
  await page.goto(`/watch?v=${VIDEO_ID}`)
  const video = page.locator('video')
  await expect(video).toBeVisible({ timeout: 60_000 })
  await expect.poll(
    () => video.evaluate((element) => (element as HTMLVideoElement).currentTime),
    { timeout: 120_000, message: 'playback did not start' },
  ).toBeGreaterThan(3)
  const keys = await audioMediaKeys(page)
  expect(keys.length).toBeGreaterThan(0)
  return keys
}

const itagsOf = (keys: string[]) => [...new Set(keys.map((key) => key.split(':')[0]))]

// the best Opus in Chromium; WebKit may play the best AAC (140) instead, never 249, 250 or 139
const BEST_AUDIO = { chromium: ['251'], webkit: ['251', '140'] } as Record<string, string[]>

test('plays the best audio with a pinned 2160p at the default downlink', async ({ page, browserName }) => {
  test.setTimeout(180_000)
  const itags = itagsOf(await playAt(page, 2160))
  expect(itags).toHaveLength(1)
  expect(BEST_AUDIO[browserName] ?? ['251']).toContain(itags[0])
})

test('plays the best audio with a pinned 1080p on a slow connection', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'navigator.connection, which Shaka opens from, is Chromium only')
  test.setTimeout(180_000)
  // Shaka opens from navigator.connection.downlink in Chromium; 2 Mbps is below a 1080p variant's cost
  await page.addInitScript(() => {
    const connection = (globalThis as { NetworkInformation?: { prototype: object } }).NetworkInformation
    if (connection) Object.defineProperty(connection.prototype, 'downlink', { configurable: true, get: () => 2 })
  })
  expect(itagsOf(await playAt(page, 1080))).toEqual(['251'])
  // the slow connection has to be in effect, or this case only repeats the one above
  expect(await page.evaluate(() => (navigator as { connection?: { downlink?: number } }).connection?.downlink)).toBe(2)
})
