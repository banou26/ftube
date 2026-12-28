import type { Page } from '@playwright/test'
import type { PlaybackFormat, SegmentRequest } from '../../src/frame/protocol'

import { readFileSync } from 'node:fs'
import { buildVodManifest, byRange } from '../../src/frame/live-manifest'
import { AUDIO, FILES, VIDEO } from './fixtures/kept-files'
import { SESSION } from './kept-playback'
import { installEngineHook } from './mock-engine'
import { useFramePlayback } from './mock-playback'
import { expect, test } from './test'

// ffmpeg -f lavfi -i testsrc=size=1280x720:rate=12:duration=16 -pix_fmt yuv420p -c:v libvpx-vp9 -b:v 400k
//   -crf 38 -threads 2 -speed 5 -g 24 -keyint_min 24 -movflags +dash+global_sidx+frag_keyframe+empty_moov+default_base_moof embed-hd.mp4
// Advertise a typical HD bitrate above the initial estimate. Both tracks have a keyframe every two seconds.
const HD: PlaybackFormat = {
  ...VIDEO, key: '247:', itag: 247, width: 1280, height: 720, qualityLabel: '720p', bitrate: 2_000_000,
  mimeType: 'video/mp4; codecs="vp09.00.31.08"', initRange: { start: 0, end: 777 }, indexRange: { start: 778, end: 913 },
}
const hd = readFileSync(new URL('fixtures/embed-hd.mp4', import.meta.url)).toString('base64')

const open = async (page: Page, query: string, {
  elapsedMs = 12, hidden = false, bitrate = HD.bitrate, lateAudio = false,
} = {}) => {
  const videoFormats = [VIDEO, { ...HD, bitrate }]
  const manifest = buildVodManifest({ videoFormats, audioFormats: [AUDIO], durationMs: SESSION.durationMs }, byRange)
  await useFramePlayback(page)
  await installEngineHook(page, ({ session, files, elapsedMs, hidden, lateAudio }) => {
    const bytes = (base64: string) => Uint8Array.from(atob(base64), char => char.charCodeAt(0)).buffer
    const media = { video: bytes(files.video), audio: bytes(files.audio), hd: bytes(files.hd) }
    if (hidden) {
      const sheet = new CSSStyleSheet()
      sheet.replaceSync('html:not(.shown) video { width: 0 !important; height: 0 !important; }')
      document.adoptedStyleSheets.push(sheet)
    }
    let played = false
    document.addEventListener('loadedmetadata', event => {
      const video = event.target
      if (!(video instanceof HTMLVideoElement)) return
      const frame: VideoFrameRequestCallback = (_, { mediaTime, height }) => {
        if (height >= 720) video.dataset.hdAt = String(mediaTime)
        else video.requestVideoFrameCallback(frame)
      }
      video.requestVideoFrameCallback(frame)
    }, true)
    document.addEventListener('playing', () => { played = true }, true)
    document.addEventListener('waiting', () => { if (played) document.documentElement.dataset.stalled = 'yes' }, true)
    return {
      call: async ({ method, args, next }) => {
        if (method === 'openPlayback') return session
        if (method === 'selectVideoFormat' || method === 'cancelSegment') return
        if (method !== 'requestSegment') return next(...args)
        const { track, kind, formatKey, generation, range, startTimeMs } = args[0] as SegmentRequest
        const high = formatKey === session.videoFormats[1]!.key
        if (kind === 'media' && high) document.documentElement.dataset.hdRequested = 'yes'
        if (lateAudio && kind === 'media' && track === 'audio' && startTimeMs < 1_000) {
          await new Promise(resolve => setTimeout(resolve, 500))
        }
        const data = media[high ? 'hd' : track].slice(range!.start, (range!.end ?? Infinity) + 1)
        // Six seconds of the opening track are already cached when the first measurement arrives.
        const ms = kind === 'media' && track === 'video' && (high || startTimeMs >= 6_000) ? elapsedMs : 0
        if (ms) await new Promise(resolve => setTimeout(resolve, ms))
        return { track, kind, generation, formatKey, mimeType: track === 'video' ? 'video/mp4' : 'audio/webm', elapsedMs: ms, data }
      },
    }
  }, { session: { ...SESSION, videoFormats, manifest, captionTracks: [] }, files: { ...FILES, hd }, elapsedMs, hidden, lateAudio })
  await page.goto('/embed/dockvid0001?autoplay=1&mute=1&ui=0&enablejsapi=1' + query)
  const video = page.locator('video')
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(0)
  return video
}

for (const [scenario, options] of [
  ['with fast transfers', {}],
  ['when HD also fits the initial bandwidth guess', { bitrate: 950_000 }],
  ['after a zero-size embed becomes visible', { hidden: true }],
  ['when the audio arrives after the picture', { lateAudio: true }],
] as const) {
  test(`sharper Auto shows HD over a buffered opening ${scenario}`, async ({ page }) => {
    const video = await open(page, '&preferHighQuality=1', options)
    if ('hidden' in options) {
      await expect(video).toHaveJSProperty('clientHeight', 0)
      await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.buffered.end(0))).toBeGreaterThan(15)
      await expect(video).toHaveJSProperty('videoHeight', 144)
      await page.evaluate(() => document.documentElement.classList.add('shown'))
    }
    await expect(video).toHaveJSProperty('videoHeight', 720, { timeout: 6_000 })
    await expect(video).toHaveAttribute('data-hd-at', /.+/)
    const at = Number(await video.getAttribute('data-hd-at'))
    expect(at).toBeLessThan(6)
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(at + 0.5)
    await expect(page.locator('html')).not.toHaveAttribute('data-stalled', 'yes')
  })
}

for (const [condition, query, ms] of [
  ['ordinary embed', '', 12],
  ['slow connection', '&preferHighQuality=1', 180],
  ['cached transfers only', '&preferHighQuality=1', 0],
  ['Data Saver', '&preferHighQuality=1', 12],
  ['manual quality', '&preferHighQuality=1&quality=144', 12],
] as const) {
  test(`the buffered opening stays at 144p with ${condition}`, async ({ page }) => {
    if (condition === 'Data Saver') {
      await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } }))
    }
    const video = await open(page, query, { elapsedMs: ms })
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.buffered.end(0))).toBeGreaterThan(15)
    await expect(video).toHaveJSProperty('videoHeight', 144)
    await expect(page.locator('html')).not.toHaveAttribute('data-hd-requested', 'yes')
    if (condition === 'manual quality') {
      const choose = (quality: string) => page.evaluate(value => {
        window.postMessage({ event: 'command', func: 'setPlaybackQuality', args: [value] }, location.origin)
      }, quality)
      await choose('auto')
      await expect(video).toHaveJSProperty('videoHeight', 720, { timeout: 6_000 })
      await choose('tiny')
      await expect(video).toHaveJSProperty('videoHeight', 144, { timeout: 6_000 })
    }
  })
}
