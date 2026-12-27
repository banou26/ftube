import type { Page } from '@playwright/test'
import type { PlaybackSession, SegmentRequest } from '../../src/frame/protocol'

import { frameApiLog, installFrameApiMonitor } from './live-monitor'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

/** A live stream for the real Shaka: the two-minute file, one part of five seconds more every five seconds. Its first
 *  part comes `wait` milliseconds after the stream was opened, and every later one at once. */
const installLiveStream = async (page: Page, wait: number) => {
  await installMockPlayback(page)
  await page.unroute('**/src/player/shaka.ts*')
  await installEngineHook(page, ({ wait, manifests }) => {
    const video = { key: '278:', itag: 278, mimeType: 'video/mp4; codecs="vp09.00.10.08"', bitrate: 1_000, width: 64, height: 36, qualityLabel: '36p', fps: 12 }
    const PART = 5_000
    // the stream opens three parts behind its newest one, as FTube does
    const FIRST = 4
    let openedAt = 0
    let listed = FIRST
    const newest = () => FIRST + 3 + Math.floor((Date.now() - openedAt) / PART)
    const file = (async () => {
      const bytes = new Uint8Array(await (await fetch('/tests/browser/fixtures/two-minutes.mp4')).arrayBuffer())
      const parts: ArrayBuffer[] = []
      for (let start = 0, at = 0; at < bytes.length;) {
        const box = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
        at += new DataView(bytes.buffer).getUint32(at)
        if (box !== 'moov' && box !== 'mdat') continue
        parts.push(bytes.slice(start, at).buffer)
        start = at
      }
      return parts
    })()
    const manifestTo = async (last: number) => {
      const { buildLiveManifest } = await import(manifests) as typeof import('../../src/frame/live-manifest')
      return buildLiveManifest({
        videoFormats: [video],
        audioFormats: [],
        targetMs: PART,
        nowMs: Date.now(),
        segments: Array.from({ length: last - FIRST + 1 }, (_, index) => ({ sequenceNumber: FIRST + index, startMs: (FIRST + index) * PART, durationMs: PART })),
      })
    }
    const until = (at: number) => new Promise(resolve => setTimeout(resolve, at - Date.now()))
    return {
      call: async ({ method, args, next }) => {
        if (method === 'openPlayback') {
          openedAt = Date.now()
          return {
            id: 'live', durationMs: 0, manifest: await manifestTo(FIRST), videoFormats: [video], audioFormats: [],
            selectedVideoKey: video.key, selectedAudioKey: '', storyboards: [], captionTracks: [], translationLanguages: [],
            endScreen: [], isLive: true,
          } satisfies PlaybackSession
        }
        if (method === 'liveManifest') {
          const playerMs = args[1] as number
          const aheadMs = (listed + 1) * PART - playerMs
          // as the engine: a paused player is loaded no further, and what somebody went on to is there a moment later
          if (aheadMs < 0) await until(Date.now() + 100)
          if (!playerMs || aheadMs < 3 * PART) listed = newest()
          ;(globalThis as { __listed?: () => void }).__listed?.()
          return manifestTo(listed)
        }
        if (method !== 'requestSegment') return next(...args)
        const { track, kind, generation, formatKey, sequenceNumber = FIRST } = args[0] as SegmentRequest
        const [head, ...parts] = await file
        if (kind === 'media') await until(openedAt + Math.max(wait, (sequenceNumber - FIRST - 3) * PART))
        return { track, kind, generation, formatKey, mimeType: video.mimeType, elapsedMs: 0, end: false, data: kind === 'init' ? head : parts[sequenceNumber] }
      },
    }
  }, { wait, manifests: '/src/frame/live-manifest.ts' })
}

for (const [how, wait] of [['at once', 0], ['only after eleven seconds', 11_000]] as const) {
  test(`a live stream that starts ${how} plays at live`, async ({ page }) => {
    test.setTimeout(120_000)
    await hideFknNotice(page)
    await installLiveStream(page, wait)
    await installFrameApiMonitor(page)
    await page.goto('/watch?v=dockvid0001')
    const time = () => page.locator('[data-player-root] video').evaluate(video => (video as HTMLVideoElement).currentTime)
    await expect.poll(time, { timeout: 60_000 }).toBeGreaterThan(20.5)
    const started = await time()
    await expect.poll(time, { timeout: 30_000 }).toBeGreaterThan(started + 3)
    await expect(page.getByRole('button', { name: 'Live', exact: true })).toBeDisabled()
    expect(await frameApiLog(page)).toMatchObject({ engineLoads: 1, openPlayback: 1, selectedVideoKeys: ['278:'] })
  })
}

test('Live after a pause shows the stream within a second', async ({ page }) => {
  test.setTimeout(120_000)
  await hideFknNotice(page)
  await installLiveStream(page, 0)
  await page.goto('/watch?v=dockvid0001')
  const video = page.locator('[data-player-root] video')
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime), { timeout: 60_000 }).toBeGreaterThan(20.5)
  await page.keyboard.press('k')
  // longer than what is loaded for a paused player
  await page.waitForTimeout(25_000)
  const took = video.evaluate(async (element) => {
    const next = (name: string) => new Promise(resolve => element.addEventListener(name, resolve, { once: true }))
    await next('seeking')
    const from = performance.now()
    await next('seeked')
    return performance.now() - from
  })
  // the next list would come 2.5 s after this one
  await page.evaluate(() => new Promise<void>((resolve) => { (globalThis as { __listed?: () => void }).__listed = resolve }))
  await page.getByRole('button', { name: 'Skip ahead to live broadcast' }).click()
  expect(await took).toBeLessThan(900)
})
