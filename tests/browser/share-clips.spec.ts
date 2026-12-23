import type { Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const HARNESS_URL = '/tests/browser/fixtures/share-clips-harness.tsx'
const LANDSCAPE_VIDEO_URL = '/tests/browser/fixtures/crop-landscape.mp4'

type HarnessOptions = {
  videoId: string
  title: string
  list?: string
  isLive?: boolean
  videoUrl: string
  width: number
  height: number
  initialTime?: number
  initialClip?: { start: number, end: number }
}

const mountShareHarness = async (page: Page, options: HarnessOptions) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  const host = page.locator('[data-share-clip-harness]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path, opts]) => {
        const mod = await import(path) as typeof import('./fixtures/share-clips-harness')
        await mod.mountShareClipHarness(opts)
      }, [HARNESS_URL, options] as const)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  return page.getByRole('dialog', { name: 'Share' })
}

const startMockWatchPlayback = async (page: Page) => {
  const video = page.locator('[data-player-root] video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(
    () => video.evaluate(el => (el as HTMLVideoElement).readyState >= 1 && (el as HTMLVideoElement).duration > 0),
    { timeout: 20_000 },
  ).toBe(true)
  return video
}

test('Share dialog supports clip range selection, live preview and state restore, start=0 links, and Embed params', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const dialog = await mountShareHarness(page, {
    videoId: 'share-clip-video',
    title: 'Share Clip Fixture',
    list: 'PLclip1',
    videoUrl: LANDSCAPE_VIDEO_URL,
    width: 640,
    height: 360,
    initialTime: 2.2,
  })

  await expect.poll(() => page.evaluate(() => window.__shareClipHarness!.paused())).toBe(false)

  const linkInput = dialog.getByRole('textbox', { name: 'Share link' })
  await expect(linkInput).toHaveValue(/^https:\/\/youtube\.fkn\.app\/watch\?v=share-clip-video&list=PLclip1$/)

  // Default Share Link mode still exposes Start at checkbox and hides it when Clip mode is enabled.
  const startAt = dialog.getByRole('checkbox', { name: /^Start at / })
  await expect(startAt).toBeVisible()
  await startAt.check()
  await expect(linkInput).toHaveValue(/^https:\/\/youtube\.fkn\.app\/watch\?v=share-clip-video&list=PLclip1&t=\d+$/)
  await dialog.getByRole('button', { name: 'Clip', exact: true }).click()
  await expect(startAt).toHaveCount(0)

  // Live canvas preview paints decoded Watch video frames.
  await expect(dialog.locator('[data-crop-preview="true"]')).toBeVisible()
  await expect(dialog.locator('[data-crop-preview-canvas="true"]')).toHaveAttribute('data-has-frame', 'true')

  // Select a clip range via inputs, including preserving start=0.
  const startField = dialog.getByLabel('Start timestamp')
  const endField = dialog.getByLabel('End timestamp')
  await endField.fill('0:04')
  await endField.press('Enter')
  await expect(linkInput).toHaveValue(/^https:\/\/youtube\.fkn\.app\/watch\?v=share-clip-video&list=PLclip1&start=0&end=4$/)

  await startField.fill('0:01')
  await startField.press('Enter')
  await expect(linkInput).toHaveValue(/^https:\/\/youtube\.fkn\.app\/watch\?v=share-clip-video&list=PLclip1&start=1&end=4$/)
  await expect(dialog.locator('.crop-summary')).toContainText('Clip: 0:01 - 0:04 (0:03)')

  // Pause watch playback cleanly at 2.0s before testing Preview -> Stop -> Preview -> Close restore cycles.
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await page.evaluate(async () => {
    const harness = window.__shareClipHarness!
    harness.pause()
    await harness.seek(2.0)
    harness.reopenDialog()
  })
  const reopened = page.getByRole('dialog', { name: 'Share' })
  await reopened.getByRole('button', { name: 'Clip', exact: true }).click()
  await reopened.getByLabel('Start timestamp').fill('0:01')
  await reopened.getByLabel('Start timestamp').press('Enter')
  await reopened.getByLabel('End timestamp').fill('0:05')
  await reopened.getByLabel('End timestamp').press('Enter')

  // Stop preview restores watch position (2.0s) and paused state.
  await reopened.getByRole('button', { name: 'Preview', exact: true }).click()
  await expect(reopened.getByRole('button', { name: 'Stop preview' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__shareClipHarness!.paused())).toBe(false)
  await reopened.getByRole('button', { name: 'Stop preview' }).click()
  await expect.poll(() => page.evaluate(() => window.__shareClipHarness!.paused())).toBe(true)
  expect(await page.evaluate(() => window.__shareClipHarness!.currentTime())).toBeCloseTo(2.0, 0)

  // Scrubbing then switching back to Link mode restores watch state and reverts URL to standard share link.
  await reopened.getByRole('button', { name: 'Increase start by 1 second' }).click()
  await expect(reopened.getByRole('textbox', { name: 'Share link' })).toHaveValue(/^https:\/\/youtube\.fkn\.app\/watch\?.*&start=2&end=5$/)
  await reopened.getByRole('button', { name: 'Link', exact: true }).click()
  expect(await page.evaluate(() => window.__shareClipHarness!.paused())).toBe(true)
  expect(await page.evaluate(() => window.__shareClipHarness!.currentTime())).toBeCloseTo(2.0, 0)
  await expect(reopened.getByRole('textbox', { name: 'Share link' })).toHaveValue(/^https:\/\/youtube\.fkn\.app\/watch\?v=share-clip-video&list=PLclip1$/)

  // Scrubbing then closing dialog restores playing state as well, and Embed from Clip mode includes start & end.
  await reopened.getByRole('button', { name: 'Clip', exact: true }).click()
  await reopened.getByRole('button', { name: 'Preview', exact: true }).click()
  await reopened.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Share' })).toHaveCount(0)
  expect(await page.evaluate(() => window.__shareClipHarness!.paused())).toBe(true)
  expect(await page.evaluate(() => window.__shareClipHarness!.currentTime())).toBeCloseTo(2.0, 0)

  // Reopen, switch to Clip and open Embed to confirm embed iframe carries start & end.
  await page.evaluate(() => window.__shareClipHarness!.reopenDialog())
  const embedDialog = page.getByRole('dialog', { name: 'Share' })
  await embedDialog.getByRole('button', { name: 'Clip', exact: true }).click()
  await embedDialog.getByLabel('Start timestamp').fill('0:01')
  await embedDialog.getByLabel('Start timestamp').press('Enter')
  await embedDialog.getByLabel('End timestamp').fill('0:04')
  await embedDialog.getByLabel('End timestamp').press('Enter')
  await embedDialog.getByRole('button', { name: 'Embed', exact: true }).click()
  const embed = page.getByRole('dialog', { name: 'Embed Video' })
  await expect(embed.getByRole('textbox', { name: 'Embed code' })).toHaveValue(
    /\/embed\/share-clip-video\?(?:[^"]*&amp;)?start=1&amp;end=4"/,
  )
  await embed.getByRole('button', { name: 'Close', exact: true }).click()
  await page.evaluate(() => window.__shareClipCleanup?.())
})

test('does not expose clip range mode on live streams', async ({ page }) => {
  const dialog = await mountShareHarness(page, {
    videoId: 'live-share-video',
    title: 'Live Stream Fixture',
    isLive: true,
    videoUrl: LANDSCAPE_VIDEO_URL,
    width: 640,
    height: 360,
  })
  await expect(dialog.getByRole('button', { name: 'Clip', exact: true })).toHaveCount(0)
  await expect(dialog.getByRole('textbox', { name: 'Share link' })).toHaveValue(/^https:\/\/youtube\.fkn\.app\/watch\?v=live-share-video$/)
  await page.evaluate(() => window.__shareClipCleanup?.())
})

test('Watch clip URL enters Clip playback mode, loops and constrains playback to [start, end], seeds Share dialog, and exits seamlessly without remounting', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await installMockPlayback(page)
  await page.goto('/watch?v=dockvid0001&start=12&end=15')
  const video = await startMockWatchPlayback(page)

  // Clip mode UI and rail highlight are immediately visible.
  const clipBar = page.locator('[data-clip-bar="true"]')
  await expect(clipBar).toBeVisible()
  await expect(clipBar).toContainText('Clip: 0:12 - 0:15')
  await expect(page.locator('[data-clip-window="true"]')).toBeVisible()

  // Playback starts at start (12s) and loops cleanly back to start instead of passing end (15s).
  await expect.poll(
    () => video.evaluate(el => (el as HTMLVideoElement).currentTime),
    { timeout: 10_000 },
  ).toBeGreaterThanOrEqual(12)
  await expect.poll(
    () => video.evaluate(el => (el as HTMLVideoElement).currentTime),
    { timeout: 10_000 },
  ).toBeLessThan(15.2)

  // Fast-forward near clip end and verify loop returns to ~12s without ending.
  await video.evaluate((el) => { (el as HTMLVideoElement).currentTime = 14.8 })
  await expect.poll(
    () => video.evaluate(el => (el as HTMLVideoElement).currentTime),
    { timeout: 6_000 },
  ).toBeLessThan(13.5)
  expect(await video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(11.8)

  // Seeking via keyboard stays constrained inside [12, 15].
  await page.keyboard.press('End')
  expect(await video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeLessThanOrEqual(15)
  await page.keyboard.press('ArrowLeft')
  expect(await video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(12)

  // External seeks below start clamp back into the clip window.
  await video.evaluate((el) => { (el as HTMLVideoElement).currentTime = 2 })
  await expect.poll(
    () => video.evaluate(el => (el as HTMLVideoElement).currentTime),
    { timeout: 5_000 },
  ).toBeGreaterThanOrEqual(12)

  // Opening Share while in active Clip mode pre-selects Clip mode and the active range.
  await page.locator('.actions').getByRole('button', { name: 'Share', exact: true }).click()
  const shareDialog = page.getByRole('dialog', { name: 'Share' })
  await expect(shareDialog.getByRole('button', { name: 'Clip', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(shareDialog.getByRole('textbox', { name: 'Share link' })).toHaveValue(/^https:\/\/youtube\.fkn\.app\/watch\?v=dockvid0001&start=12&end=15$/)
  await shareDialog.getByRole('button', { name: 'Close', exact: true }).click()

  // Snapshot exact <video> node before exiting Clip mode.
  await video.evaluate((el) => {
    ;(window as unknown as { __clipVideoEl?: HTMLVideoElement }).__clipVideoEl = el as HTMLVideoElement
    ;(el as HTMLVideoElement).currentTime = 14.0
  })

  await page.getByRole('button', { name: 'Watch full video', exact: true }).click()

  await expect(clipBar).toHaveCount(0)
  await expect(page.locator('[data-clip-window="true"]')).toHaveCount(0)
  await expect.poll(() => new URL(page.url()).search).toBe('?v=dockvid0001')

  // Same <video> element remains mounted and playhead continues smoothly past 15s into full video.
  expect(await page.evaluate(() => (window as unknown as { __clipVideoEl?: HTMLVideoElement }).__clipVideoEl === document.querySelector('[data-player-root] video'))).toBe(true)
  await expect.poll(
    () => video.evaluate(el => (el as HTMLVideoElement).currentTime),
    { timeout: 8_000 },
  ).toBeGreaterThan(15.2)
})

test('clamps out-of-range clip bounds cleanly, ignores invalid ranges, and avoids overflow on narrow viewports', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installMockPlayback(page)

  // End past duration (180s) clamps cleanly to 3:00; layout stays within 390px viewport.
  await page.goto('/watch?v=dockvid0001&start=176&end=300')
  await startMockWatchPlayback(page)

  const clipBar = page.locator('[data-clip-bar="true"]')
  await expect(clipBar).toBeVisible()
  await expect(clipBar).toContainText('Clip: 2:56 - 3:00')
  const box = await clipBar.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.x + box!.width).toBeLessThanOrEqual(390)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)

  // Both start and end beyond duration clamp cleanly to the trailing second [179, 180].
  await page.goto('/watch?v=dockvid0001&start=500&end=600')
  const clampedVideo = await startMockWatchPlayback(page)
  await expect(clipBar).toContainText('Clip: 2:59 - 3:00')
  await expect.poll(
    () => clampedVideo.evaluate(el => (el as HTMLVideoElement).currentTime),
    { timeout: 6_000 },
  ).toBeGreaterThanOrEqual(178.75)

  // Invalid clip range (start >= end) does not activate Clip playback mode.
  await page.goto('/watch?v=dockvid0001&start=40&end=10')
  await startMockWatchPlayback(page)
  await expect(clipBar).toHaveCount(0)
})

test('already playing video enters Clip mode when opening a clip link and clears cleanly back to full video', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.goto('/watch?v=dockvid0001')
  const video = await startMockWatchPlayback(page)

  const clipBar = page.locator('[data-clip-bar="true"]')
  await expect(clipBar).toHaveCount(0)

  // Client-side navigation to Home keeps the same video playing in the miniplayer without clearing player session.
  await page.locator('header a[href="/"]').click()
  await expect(page).toHaveURL(/\/$/)

  // Open a shared clip link for the same already-playing video in the running app session.
  await page.evaluate(() => {
    history.pushState(null, '', '/watch?v=dockvid0001&start=12&end=15')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })

  await expect(page).toHaveURL(/\/watch\?v=dockvid0001&start=12&end=15$/)
  await expect(clipBar).toBeVisible()
  await expect(clipBar).toContainText('Clip: 0:12 - 0:15')
  await expect(page.locator('[data-clip-window="true"]')).toBeVisible()
  await expect.poll(
    () => video.evaluate(el => (el as HTMLVideoElement).currentTime),
    { timeout: 10_000 },
  ).toBeGreaterThanOrEqual(11.8)
  expect(new URL(page.url()).search).toBe('?v=dockvid0001&start=12&end=15')

  await page.getByRole('button', { name: 'Watch full video', exact: true }).click()
  await expect(clipBar).toHaveCount(0)
  await expect.poll(() => new URL(page.url()).search).toBe('?v=dockvid0001')
})
