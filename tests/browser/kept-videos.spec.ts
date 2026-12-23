import type { Page } from '@playwright/test'
import type { DownloadFormatOption, PlaybackFormat, PlaybackSession } from '../../src/frame/protocol'

import { readFileSync } from 'node:fs'

import { buildVodManifest, byRange } from '../../src/frame/live-manifest'
import { disconnect, startBuildServer } from './built-server'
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

type Told = { opened: unknown[], closed: unknown[], prefetched: unknown[], segments: number, downloads: unknown[], dead?: boolean, settling: number }

const told = (page: Page) => page.evaluate(() => (window as unknown as { told: Told }).told)

/**
 * A YouTube that has one video, and that no call reaches without a connection. A first download held stops halfway, and
 * a stream held after its first seconds fails once the connection is gone, or `told.dead`. The next `told.settling` asks
 * for a video's page fail, and `settling` in the session's storage is how many do from the start.
 */
const open = async (page: Page, path: string, held?: 'download' | 'stream') => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.route('https://i.ytimg.com/**', route => route.fulfill({
    contentType: 'image/svg+xml',
    headers: { 'access-control-allow-origin': '*' },
    body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="teal"/></svg>',
  }))
  await installEngineHook(page, ({ session, formats, files, held }) => {
    const bytes = (base64: string) => Uint8Array.from(atob(base64), char => char.charCodeAt(0)).buffer
    const media = { video: bytes(files.video), audio: bytes(files.audio) }
    const told: Told = { opened: [], closed: [], prefetched: [], segments: 0, downloads: [], settling: Number(sessionStorage.getItem('settling')) }
    Object.assign(window, { told })
    let cancelled = () => {}
    let polls = 0
    let mode = ''
    return {
      call: async ({ method, args, next }) => {
        if (method === 'openPlayback') told.opened.push(args[4] ?? {})
        if (method === 'closePlayback') told.closed.push(args[0])
        if (method === 'prefetchPlayback') told.prefetched.push(args[0])
        if (method === 'requestSegment') told.segments += 1
        if (!navigator.onLine) throw new TypeError('Failed to fetch')
        if (method === 'downloadFormats') return formats
        if (method === 'openPlayback') return session
        if (method === 'requestSegment') {
          const { track, kind, generation, range } = args[0] as { track: 'video' | 'audio', kind: string, generation: number, range: { start: number, end?: number } }
          if (held === 'stream' && range.start > 30_000) {
            while (navigator.onLine && !told.dead) await new Promise(resolve => setTimeout(resolve, 50))
            throw new TypeError('Failed to fetch')
          }
          return { track, kind, generation, formatKey: '', mimeType: `${track}/mp4`, elapsedMs: 0, data: media[track].slice(range.start, (range.end ?? Infinity) + 1) }
        }
        if (method === 'captionCues') return 'WEBVTT\n\n00:00.000 --> 00:16.000\nHello from the train\n'
        if (method === 'startDownload') {
          told.downloads.push(args[0])
          ;({ mode } = args[0] as { mode: string })
          polls = 0
          return { downloadId: 'one', container: 'mp4', mimeType: 'video/mp4' }
        }
        if (method === 'pollDownload') {
          polls += 1
          if (held === 'download' && told.downloads.length === 1 && polls === 2) await new Promise<void>((resolve) => { cancelled = resolve })
          const half = media.video.byteLength >> 1
          return {
            videoChunks: mode === 'video' ? [polls === 1 ? media.video.slice(0, half) : media.video.slice(half)] : [],
            audioChunks: polls === 1 ? [] : [media.audio.slice(0)],
            loadedBytes: polls * 70_000,
            done: polls === 2,
          }
        }
        if (method === 'cancelDownload') return cancelled()
        if (method === 'watch') {
          // as a call made the moment the connection is back
          if (told.settling > 0) {
            told.settling -= 1
            throw new TypeError('Failed to fetch')
          }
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
    held,
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(origin + path)
}

const player = (page: Page) => page.locator('main [data-player-root]')
const at = (page: Page) => player(page).locator('video').evaluate(video => (video as HTMLVideoElement).currentTime).catch(() => 0)
const wide = (page: Page) => player(page).locator('video').evaluate(video => (video as HTMLVideoElement).videoWidth)
const seek = (page: Page, to: number) =>
  player(page).locator('video').evaluate((video, to) => { (video as HTMLVideoElement).currentTime = to }, to)

/** What lies on the device: each file of each video by its size, but for the sizes that vary. */
const onDevice = (page: Page) => page.evaluate(async () => {
  const kept = await (await navigator.storage.getDirectory()).getDirectoryHandle('kept', { create: true })
  const found: Record<string, number | string> = {}
  try {
    for await (const [id, folder] of kept as unknown as AsyncIterable<[string, FileSystemDirectoryHandle]>) {
      for await (const [name, file] of folder as unknown as AsyncIterable<[string, FileSystemFileHandle]>) {
        found[`${id}/${name}`] = name === 'about.json' ? 'about' : (await file.getFile()).size
      }
    }
  } catch {
    // one went as it was read
    found.going = 'on'
  }
  return found
})

const keep = async (page: Page, tab?: string) => {
  await page.locator('main').getByRole('button', { name: 'Download', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Download' })
  if (tab) await dialog.getByRole('tab', { name: tab }).click()
  await dialog.getByRole('button', { name: 'Keep in FTube' }).click()
}
const tray = (page: Page) => page.getByRole('dialog', { name: 'Downloads' })

const quality = (page: Page) => player(page).getByRole('button', { name: 'Quality', exact: true })
const qualities = async (page: Page) => {
  await player(page).hover()
  await quality(page).click()
  return player(page).getByRole('menu', { name: 'Quality', exact: true }).getByRole('menuitem')
}
const pickQuality = async (page: Page, name: string) => (await qualities(page)).filter({ hasText: name }).click()

const CAPTIONS = 'WEBVTT\n\n00:00.000 --> 00:16.000\nHello from the train\n'.length
const KEPT = { 'dockvid0001/about.json': 'about', 'dockvid0001/audio': 36_598, 'dockvid0001/captions-0': CAPTIONS, 'dockvid0001/video': 103_911 }

test('a kept video plays without a connection in a page opened then, with its captions and chapters (APP-2019)', async ({ page }) => {
  await open(page, '/watch?v=dockvid0001')
  await expect.poll(() => at(page), { timeout: 60_000 }).toBeGreaterThan(1)
  await keep(page)
  await expect(tray(page).getByText('Kept in FTube')).toBeVisible()
  expect((await told(page)).downloads).toEqual([{ videoId: 'dockvid0001', mode: 'video', videoKey: VIDEO.key, audioKey: AUDIO.key, toDisk: true }])
  expect(await onDevice(page)).toEqual(KEPT)

  await disconnect(page)
  await page.goto(`${origin}/`)
  await page.getByRole('alert').getByRole('link', { name: 'Downloads' }).click()
  const kept = page.getByRole('region', { name: 'Kept in FTube' })
  await expect(kept).toContainText('1 video · 137.2 KB')
  await expect(kept).toContainText('144p')
  await kept.getByRole('link', { name: 'First Search Video' }).click()
  await expect.poll(() => at(page), { timeout: 30_000 }).toBeGreaterThan(1)
  expect(await wide(page)).toBe(256)
  await expect(page.getByRole('heading', { name: 'First Search Video', level: 1 })).toBeVisible()
  await page.keyboard.press('c')
  await expect(player(page).getByText('Hello from the train')).toBeVisible()
  await seek(page, 12)
  await expect.poll(() => at(page)).toBeGreaterThan(13)
  await expect(player(page).getByText('The end')).toBeVisible()
  // nothing but the copy could play here
  await expect((await qualities(page)).filter({ hasText: 'Auto' })).toBeDisabled()
  expect(await told(page)).toMatchObject({ opened: [], prefetched: [], segments: 0 })

  // YouTube's own page takes the place of the stored one once it can
  const suggestion = page.locator('main aside').getByRole('link', { name: 'Second Preview Video' }).first()
  await expect(suggestion).toHaveCount(0)
  await page.evaluate(() => { (window as unknown as { told: Told }).told.settling = 1 })
  await page.context().setOffline(false)
  await expect(suggestion).toBeVisible({ timeout: 30_000 })
})

test('with a connection the copy plays too and counts as watched, until a quality is picked (APP-2019)', async ({ page }) => {
  await open(page, '/watch?v=dockvid0001')
  await expect.poll(() => at(page), { timeout: 60_000 }).toBeGreaterThan(1)
  await keep(page)
  await expect(tray(page).getByText('Kept in FTube')).toBeVisible()
  // the stream that plays goes on, and offers the copy
  await expect((await qualities(page)).filter({ hasText: 'Kept in FTube' })).toContainText('144p')
  await page.keyboard.press('Escape')
  await page.locator('main').getByRole('button', { name: 'Download', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Download' }).getByRole('button', { name: 'Kept in FTube' })).toBeDisabled()

  // the page and its player each ask for YouTube's page, and get the stored one
  await page.evaluate(() => sessionStorage.setItem('settling', '2'))
  await page.reload()
  await expect.poll(() => at(page), { timeout: 30_000 }).toBeGreaterThan(1)
  await expect(page.locator('main aside').getByRole('link', { name: 'Second Preview Video' }).first()).toBeVisible()
  await expect(quality(page)).toHaveAccessibleDescription('Kept in FTube')
  // the one stream opened is the word to YouTube that somebody watches, and it loads nothing
  await expect.poll(() => told(page)).toMatchObject({ opened: [{ prewarm: false }], closed: ['stream'], segments: 0, settling: 0 })
  expect((await told(page)).prefetched).not.toContain('dockvid0001')
  await expect(await qualities(page)).toHaveText(['Auto', 'Sound only', /^Kept in FTube/])
  await page.keyboard.press('Escape')

  await page.keyboard.press('k')
  await seek(page, 9)
  await pickQuality(page, 'Sound only')
  await expect(quality(page)).toHaveAccessibleDescription('Sound only')
  await expect(player(page).locator('.poster')).toBeVisible()
  expect((await told(page)).segments).toBe(0)
  await pickQuality(page, 'Kept in FTube')
  await expect(quality(page)).toHaveAccessibleDescription('Kept in FTube')
  await expect(player(page).locator('.poster')).toHaveCount(0)
  expect((await told(page)).segments).toBe(0)

  await pickQuality(page, 'Auto')
  await expect.poll(async () => (await told(page)).segments).toBeGreaterThan(0)
  await expect(quality(page)).not.toHaveAccessibleDescription('Kept in FTube')
  await expect.poll(() => at(page)).toBe(9)
  const choices = await qualities(page)
  await expect(choices).toHaveText([/^Auto/, 'Sound only', /^Kept in FTube/, '144p'])
  await choices.filter({ hasText: 'Kept in FTube' }).click()
  await expect(quality(page)).toHaveAccessibleDescription('Kept in FTube')
  await expect.poll(() => at(page)).toBe(9)

  // an embed is the same for everybody
  await page.goto(`${origin}/embed/dockvid0001?autoplay=1`)
  await expect.poll(async () => (await told(page)).segments, { timeout: 30_000 }).toBeGreaterThan(0)
})

for (const [how, end] of [
  ['is lost', async (page: Page) => disconnect(page)],
  ['is up but dead', async (page: Page) => {
    await page.evaluate(() => { (window as unknown as { told: Told }).told.dead = true })
    await page.getByRole('button', { name: 'Retry' }).click({ timeout: 60_000 })
  }],
] as const) {
  test(`the copy plays on from where the stream stopped when the connection ${how} (APP-2019)`, async ({ page }) => {
    await open(page, '/watch?v=dockvid0001', 'stream')
    await expect.poll(() => at(page), { timeout: 60_000 }).toBeGreaterThan(1)
    await keep(page)
    await expect(tray(page).getByText('Kept in FTube')).toBeVisible()
    await expect(quality(page)).not.toHaveAccessibleDescription('Kept in FTube')
    await end(page)
    await expect.poll(() => at(page), { timeout: 30_000 }).toBeGreaterThan(8)
    await expect(quality(page)).toHaveAccessibleDescription('Kept in FTube')
  })
}

test('a video kept as its sound alone plays that, and goes for good when it is removed (APP-2019)', async ({ page, context }) => {
  await open(page, '/watch?v=dockvid0001')
  await keep(page, 'Audio')
  await expect(tray(page).getByText('Kept in FTube')).toBeVisible()
  expect(await onDevice(page)).toEqual({ 'dockvid0001/about.json': 'about', 'dockvid0001/audio': 36_598, 'dockvid0001/captions-0': CAPTIONS })
  await disconnect(page)
  await page.reload()
  await expect.poll(() => at(page), { timeout: 30_000 }).toBeGreaterThan(1)
  await expect(player(page).locator('.poster')).toHaveAttribute('src', /^data:image\/svg/)
  await expect(quality(page)).toHaveAccessibleDescription('Kept in FTube')

  await context.setOffline(false)
  await page.reload()
  await expect(quality(page)).toHaveAccessibleDescription('Kept in FTube')
  await expect(quality(page)).toBeEnabled()
  await pickQuality(page, 'Auto')
  await expect.poll(() => wide(page)).toBe(256)

  // the files say what is kept, and the list follows them
  await page.evaluate(() => localStorage.removeItem('yt-client:kept'))
  await page.goto(`${origin}/downloads`)
  const kept = page.getByRole('region', { name: 'Kept in FTube' })
  await expect(kept).toContainText('Sound only')
  await kept.getByRole('button', { name: 'Remove kept video First Search Video' }).click()
  const question = page.getByRole('dialog', { name: 'Remove kept video?' })
  await expect(question).toContainText('First Search Video will be deleted from this device.')
  await question.getByRole('button', { name: 'Remove' }).click()
  await expect(kept).toHaveCount(0)
  await expect.poll(() => onDevice(page)).toEqual({})
})

test('files the browser cleared leave the stream, and their place on the list goes (APP-2019)', async ({ page }) => {
  await open(page, '/watch?v=dockvid0001')
  await keep(page)
  await expect(tray(page).getByText('Kept in FTube')).toBeVisible()
  await page.reload()
  await expect.poll(() => at(page), { timeout: 30_000 }).toBeGreaterThan(1)
  await page.keyboard.press('k')
  await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('kept', { recursive: true }))
  // the stream opens as the copy stood
  await pickQuality(page, 'Sound only')
  await expect.poll(async () => (await told(page)).segments).toBeGreaterThan(0)
  await expect(quality(page)).toHaveAccessibleDescription('Sound only')
  await page.waitForTimeout(500)
  expect(await player(page).locator('video').evaluate(video => (video as HTMLVideoElement).paused)).toBe(true)
  await expect(await qualities(page)).toHaveCount(3)

  await page.goto(`${origin}/downloads`)
  await expect(page.getByText('No downloads yet')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Kept in FTube' })).toHaveCount(0)
})

test('one that is cancelled, or finds no room, leaves nothing on the device (APP-2019)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium lets a test say how much room a site has')
  await open(page, '/watch?v=dockvid0001', 'download')
  await keep(page)
  await expect.poll(async () => Object.keys(await onDevice(page))).toContain('dockvid0001/audio')

  // another tab waits for this one, and clears what a closed one left behind
  const other = await page.context().newPage()
  await open(other, '/watch?v=dockvid0001')
  await other.evaluate(async () => {
    const kept = await (await navigator.storage.getDirectory()).getDirectoryHandle('kept')
    await (await kept.getDirectoryHandle('left', { create: true })).getFileHandle('video', { create: true })
  })
  await keep(other)
  await expect(tray(other).getByText('Still busy with this video, try again in a moment')).toBeVisible()
  expect(Object.keys(await onDevice(other)).filter(name => !name.endsWith('.crswap')).sort()).toEqual(['dockvid0001/audio', 'dockvid0001/video'])
  await other.close()

  await tray(page).getByRole('button', { name: /^Cancel/ }).click()
  await expect.poll(() => onDevice(page)).toEqual({})

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 60_000 })
  await keep(page)
  await expect(tray(page).getByText('Not enough room on this device')).toBeVisible()
  await expect.poll(() => onDevice(page)).toEqual({})
  await page.goto(`${origin}/downloads`)
  await expect(page.getByRole('region', { name: 'Kept in FTube' })).toHaveCount(0)
})
