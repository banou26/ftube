import type { Page } from '@playwright/test'
import type { DownloadFormatOption, PlaybackFormat, PlaybackSession } from '../../src/frame/protocol'

import { readFileSync } from 'node:fs'

import { buildVodManifest, byRange } from '../../src/frame/live-manifest'
import { startBuildServer } from './built-server'
import { installEngineHook, wrapStartLocalEngineSource } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

/* These run on the built app (`npm run build` first), as only that opens without a connection. The two files are made
   with ffmpeg 8 the way YouTube's are, 16 s each with their index ahead of the media:
     -f lavfi -i testsrc2=size=256x144:rate=12:duration=16 -c:v libvpx-vp9 -b:v 40k -g 24 -keyint_min 24
       -movflags +dash+global_sidx+frag_keyframe+empty_moov+default_base_moof kept-video.mp4
     -f lavfi -i sine=frequency=330:duration=16 -c:a libopus -b:a 16k -ac 1 -dash 1 -cluster_time_limit 2000
       -cues_to_front 1 kept-audio.webm */

const VIDEO: PlaybackFormat = {
  key: '278:', itag: 278, mimeType: 'video/mp4; codecs="vp09.00.10.08"', bitrate: 52_000,
  width: 256, height: 144, qualityLabel: '144p', fps: 12, initRange: { start: 0, end: 778 }, indexRange: { start: 779, end: 914 },
}
const AUDIO: PlaybackFormat = {
  key: '249:', itag: 249, mimeType: 'audio/webm; codecs="opus"', bitrate: 18_000,
  audioChannels: 1, initRange: { start: 0, end: 511 }, indexRange: { start: 512, end: 678 },
}

const SESSION: PlaybackSession = {
  id: 'stream',
  durationMs: 16_000,
  manifest: buildVodManifest({ videoFormats: [VIDEO], audioFormats: [AUDIO], durationMs: 16_000 }, byRange),
  videoFormats: [VIDEO],
  audioFormats: [AUDIO],
  selectedVideoKey: VIDEO.key,
  selectedAudioKey: AUDIO.key,
  storyboards: [],
  captionTracks: [{ id: '.en', languageCode: 'en', label: 'English', auto: false, translatable: true }],
  translationLanguages: [],
  endScreen: [],
  isLive: false,
}

const choice = (format: PlaybackFormat, more: Pick<DownloadFormatOption, 'kind' | 'container' | 'codec' | 'qualityLabel'>): DownloadFormatOption =>
  ({ ...format, ...more, estimatedBytes: 50_000 })

const file = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url)).toString('base64')

let origin = ''
let closeServer: (() => Promise<void>) | undefined

test.beforeAll(async () => {
  const started = await startBuildServer({ files: /^\/assets\/local-/, change: wrapStartLocalEngineSource })
  origin = started.origin
  closeServer = started.close
})

test.afterAll(() => closeServer?.())

type Told = { opened: string[], segments: number, downloads: unknown[] }

const told = (page: Page) => page.evaluate(() => (window as unknown as { told: Told }).told)

/** A YouTube that has one video, and that no call reaches without a connection. */
const open = async (page: Page, path: string) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installEngineHook(page, ({ session, formats, files }) => {
    const bytes = (base64: string) => Uint8Array.from(atob(base64), char => char.charCodeAt(0)).buffer
    const media = { video: bytes(files.video), audio: bytes(files.audio) }
    const told: Told = { opened: [], segments: 0, downloads: [] }
    Object.assign(window, { told })
    let polls = 0
    return {
      call: async ({ method, args, next }) => {
        if (!navigator.onLine) throw new TypeError('Failed to fetch')
        if (method === 'downloadFormats') return formats
        if (method === 'openPlayback') {
          told.opened.push(String(args[0]))
          return session
        }
        if (method === 'requestSegment') {
          const { track, kind, generation, range } = args[0] as { track: 'video' | 'audio', kind: string, generation: number, range: { start: number, end?: number } }
          told.segments += 1
          return { track, kind, generation, formatKey: '', mimeType: `${track}/mp4`, elapsedMs: 0, data: media[track].slice(range.start, (range.end ?? Infinity) + 1) }
        }
        if (method === 'captionCues') return 'WEBVTT\n\n00:00.000 --> 00:16.000\nHello from the train\n'
        if (method === 'startDownload') {
          told.downloads.push(args[0])
          return { downloadId: 'one', container: 'mp4', mimeType: 'video/mp4' }
        }
        if (method === 'pollDownload') {
          polls += 1
          const half = media.video.byteLength >> 1
          return {
            videoChunks: [polls === 1 ? media.video.slice(0, half) : media.video.slice(half)],
            audioChunks: polls === 1 ? [] : [media.audio.slice(0)],
            loadedBytes: polls * 70_000,
            done: polls === 2,
          }
        }
        if (method === 'watch') {
          return { ...await next(...args) as object, chapters: [{ title: 'The start', startSeconds: 0 }, { title: 'The end', startSeconds: 8 }] }
        }
        return next(...args)
      },
    }
  }, {
    session: SESSION,
    formats: {
      videoId: 'dockvid0001',
      durationMs: SESSION.durationMs,
      isLive: false,
      videoFormats: [choice(VIDEO, { kind: 'video', container: 'mp4', codec: 'VP9', qualityLabel: '144p' })],
      audioFormats: [choice(AUDIO, { kind: 'audio', container: 'webm', codec: 'Opus', qualityLabel: '18 kbps' })],
    },
    files: { video: file('kept-video.mp4'), audio: file('kept-audio.webm') },
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(origin + path)
}

const player = (page: Page) => page.locator('main [data-player-root]')
const at = (page: Page) => player(page).locator('video').evaluate(video => (video as HTMLVideoElement).currentTime).catch(() => 0)
const wide = (page: Page) => player(page).locator('video').evaluate(video => (video as HTMLVideoElement).videoWidth)

const keep = async (page: Page, tab?: string) => {
  await page.locator('main').getByRole('button', { name: 'Download', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Download' })
  if (tab) await dialog.getByRole('tab', { name: tab }).click()
  await dialog.getByRole('button', { name: 'Keep in FTube' }).click()
  await expect(page.getByRole('dialog', { name: 'Downloads' }).getByText('Kept in FTube')).toBeVisible()
}

test('a kept video plays without a connection in a page opened then, with its captions and chapters (APP-2019)', async ({ page, context }) => {
  await open(page, '/watch?v=dockvid0001')
  await expect.poll(() => at(page), { timeout: 60_000 }).toBeGreaterThan(1)
  expect(await told(page)).toMatchObject({ opened: ['dockvid0001'], downloads: [] })
  await keep(page)
  expect((await told(page)).downloads).toEqual([{ videoId: 'dockvid0001', mode: 'video', videoKey: VIDEO.key, audioKey: AUDIO.key, toDisk: true }])

  // every file of the app is where it opens from without a connection
  await expect.poll(() => page.evaluate(async () => {
    const [name] = await caches.keys()
    const kept = new Set((await (await caches.open(name!)).keys()).map(({ url }) => url))
    return performance.getEntriesByType('resource').map(({ name }) => name).filter(url => url.startsWith(`${location.origin}/assets/`) && !kept.has(url))
  }), { timeout: 30_000 }).toEqual([])
  await context.setOffline(true)
  await page.goto(`${origin}/downloads`)
  const kept = page.getByRole('region', { name: 'Kept in FTube' })
  await expect(kept).toContainText('1 video · 137.2 KB')
  await kept.getByRole('link', { name: 'First Search Video' }).click()
  await expect.poll(() => at(page), { timeout: 30_000 }).toBeGreaterThan(1)
  expect(await wide(page)).toBe(256)
  await expect(page.getByRole('heading', { name: 'First Search Video', level: 1 })).toBeVisible()
  await page.screenshot({ path: 'look-kept.png' })
  await page.keyboard.press('c')
  await expect(player(page).getByText('Hello from the train')).toBeVisible()
  await player(page).locator('video').evaluate((video) => { (video as HTMLVideoElement).currentTime = 12 })
  await expect.poll(() => at(page)).toBeGreaterThan(13)
  await expect(player(page).getByText('The end')).toBeVisible()
  expect(await told(page)).toMatchObject({ opened: [], segments: 0 })
})
