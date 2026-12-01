import type { Page } from '@playwright/test'

import { expect, plainTest as test } from './test'

const VIDEO_ID = 'dQw4w9WgXcQ'
const LOW_RES_ITAGS = new Set(['160', '278', '394', '133', '242', '395', '134', '243', '396'])

type TraceEntry = { kind: string, track: string, formatKey: string }

const readState = (page: Page) =>
  page.evaluate(() => {
    const video = document.querySelector<HTMLVideoElement>('[data-player-root] video')
    const badge = document.querySelector<HTMLElement>('[data-quality-badge]')
    const trace = (globalThis as { __segmentTrace?: TraceEntry[] }).__segmentTrace ?? []
    const videoInitKeys = trace.filter((entry) => entry.track === 'video' && entry.kind === 'init').map((entry) => entry.formatKey)
    const videoMediaKeys = trace.filter((entry) => entry.track === 'video' && entry.kind === 'media').map((entry) => entry.formatKey)
    return {
      currentTime: video?.currentTime ?? 0,
      videoHeight: video?.videoHeight ?? 0,
      qualityBadge: badge?.dataset.qualityBadge ?? '',
      videoInitKeys,
      videoMediaKeys,
    }
  })

const playAuto = async (page: Page, path: string, minTime: number) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({ quality: 'auto', captionsEnabled: false, captionsChosen: true }))
  })
  await page.goto(path)
  const video = page.locator('[data-player-root] video')
  await expect(video).toBeVisible({ timeout: 60_000 })
  await expect.poll(
    () => video.evaluate((element) => (element as HTMLVideoElement).currentTime),
    { timeout: 120_000, message: 'playback did not start' },
  ).toBeGreaterThan(minTime)
  return readState(page)
}

test('Auto starts at 720p or higher on a fast connection at default downlink', async ({ page }) => {
  test.setTimeout(180_000)
  const state = await playAuto(page, `/watch?v=${VIDEO_ID}&t=25`, 25.5)
  expect(state.videoHeight).toBeGreaterThanOrEqual(720)
  expect(state.videoInitKeys.some((key) => LOW_RES_ITAGS.has(key.split(':')[0]!))).toBe(false)
})

test('Auto starts at 720p or higher on a fast connection even when navigator.connection reports a tiny downlink', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'navigator.connection.downlink is Chromium-only')
  test.setTimeout(180_000)

  await page.addInitScript(() => {
    if (window !== top) return
    const connection = (globalThis as { NetworkInformation?: { prototype: object } }).NetworkInformation
    if (connection) {
      Object.defineProperty(connection.prototype, 'downlink', { configurable: true, get: () => 0.1 })
      Object.defineProperty(connection.prototype, 'effectiveType', { configurable: true, get: () => 'slow-2g' })
    }
  })

  const state = await playAuto(page, `/watch?v=${VIDEO_ID}&t=25`, 25.5)
  expect(state.videoHeight).toBeGreaterThanOrEqual(720)
  expect(state.videoMediaKeys.length).toBeGreaterThan(0)
  expect(state.videoInitKeys.some((key) => LOW_RES_ITAGS.has(key.split(':')[0]!))).toBe(false)
})

test('Auto adapts down to low quality without stalling when actual segment throughput is slow', async ({ page }) => {
  test.setTimeout(180_000)

  // Report ~280 kbps (35 B/ms) delivery timing for non-cached SABR media replies from the engine port.
  await page.addInitScript(() => {
    if (window !== top) return
    const nativeAdd = Reflect.get(MessagePort.prototype, 'addEventListener') as MessagePort['addEventListener']
    MessagePort.prototype.addEventListener = function (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) {
      if (type !== 'message' || typeof listener !== 'function') {
        return Reflect.apply(nativeAdd, this, [type, listener, options])
      }
      const wrapped: EventListener = (event) => {
        const msg = event as MessageEvent
        const result = msg.data?.result as { kind?: string, data?: ArrayBuffer, elapsedMs?: number } | undefined
        if (result?.kind === 'media' && result.data instanceof ArrayBuffer) {
          result.elapsedMs = Math.max(200, Math.round(result.data.byteLength / 35))
        }
        listener.call(this, event)
      }
      return Reflect.apply(nativeAdd, this, [type, wrapped, options])
    }
  })

  await playAuto(page, `/watch?v=${VIDEO_ID}&t=25`, 25.5)

  const video = page.locator('[data-player-root] video')
  await expect.poll(
    async () => (await readState(page)).videoHeight,
    { timeout: 60_000, message: 'Shaka did not adapt down to <= 480p on slow segment throughput' },
  ).toBeLessThanOrEqual(480)

  const before = (await readState(page)).currentTime
  await expect.poll(
    () => video.evaluate((element) => (element as HTMLVideoElement).currentTime),
    { timeout: 45_000, message: 'playback stalled after adapting down on slow link' },
  ).toBeGreaterThan(before + 3)

  const state = await readState(page)
  expect(state.videoHeight).toBeGreaterThan(0)
  expect(state.videoHeight).toBeLessThanOrEqual(480)
})
