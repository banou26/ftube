import { SESSION, installKeptPlayback } from './kept-playback'
import { buildVodManifest, byRange } from '../../src/frame/live-manifest'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

test('a video in many sizes and languages has the browser asked about each size once, and about the sound once', async ({ page }) => {
  const [picture] = SESSION.videoFormats, [sound] = SESSION.audioFormats
  const videoFormats = [1, 2, 3, 4, 5].map(times => ({ ...picture!, key: `${picture!.key}-${times}`, itag: picture!.itag + times - 1, bitrate: picture!.bitrate * times }))
  const audioFormats = [1, 2, 3, 4].map(times => ({ ...sound!, key: `${sound!.key}-${times}`, itag: sound!.itag + times - 1, bitrate: sound!.bitrate * times }))
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.unroute('**/src/player/shaka.ts*')
  await installKeptPlayback(page)
  await installEngineHook(page, session => ({
    call: ({ method, args, next }) => method === 'openPlayback' ? session : next(...args),
  }), { ...SESSION, videoFormats, audioFormats, manifest: buildVodManifest({ videoFormats, audioFormats, durationMs: 16_000 }, byRange) })
  await page.addInitScript(() => {
    const asked = Object.assign(window, { asked: [] as string[] }).asked
    const ask = MediaCapabilities.prototype.decodingInfo
    MediaCapabilities.prototype.decodingInfo = function (about) {
      if (about.type === 'media-source') asked.push(JSON.stringify(about))
      return ask.call(this, about)
    }
  })
  await page.goto('/watch?v=dockvid0001')
  await expect.poll(() => page.locator('[data-player-root] video').evaluate((video: HTMLVideoElement) => video.currentTime), { timeout: 60_000 }).toBeGreaterThan(0.5)
  const asked = await page.evaluate(() => (window as unknown as { asked: string[] }).asked)
  expect(asked).toHaveLength(videoFormats.length + 1)
  expect(new Set(asked).size).toBe(asked.length)
})
