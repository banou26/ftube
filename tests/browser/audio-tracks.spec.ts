import type { Page } from '@playwright/test'
import type { PlaybackFormat, SegmentRequest } from '../../src/frame/protocol'

import { readFileSync } from 'node:fs'
import { buildVodManifest, byRange } from '../../src/frame/live-manifest'
import { AUDIO, FILES, VIDEO } from './fixtures/kept-files'
import { SESSION } from './kept-playback'
import { installEngineHook } from './mock-engine'
import { useFramePlayback } from './mock-playback'
import { expect, plainTest, startCaptionsOff, test } from './test'

/* Dubbed audio track switching and Stable Volume (DRC) against live YouTube videos:
   - `0e3GPea1Tyg` publishes 24 audio tracks (English US original with DRC + VB, plus 23 dubs).
   - `IfgwFLCGEQw` publishes 4 (English original, German, Portuguese and Spanish).
   - `UjtOGPJ0URM` is a single-track video with plain, DRC, and VB audio formats. */

const DUBBED_ID = '0e3GPea1Tyg'
const NEXT_DUBBED_ID = 'IfgwFLCGEQw'
const SINGLE_DRC_ID = 'UjtOGPJ0URM'

// how a format's xtags begin: acont=dubbed with lang=es, and acont=original
const SPANISH_DUB = 'Cg8KBWFjb250EgZkdWJiZWQKCgoEbGFuZxICZXM'
const ORIGINAL = 'ChEKBWFjb250EghvcmlnaW5hb'
const PLAIN = 'ChEKBWFjb250EghvcmlnaW5hbAoNCgRsYW5nEgVlbi1VUw'
const DRC = 'ChEKBWFjb250EghvcmlnaW5hbAoICgNkcmMSATEKDQoEbGFuZxIFZW4tVVM'
const SINGLE_DRC = 'CggKA2RyYxIBMQ'

type AudioRequest = Pick<SegmentRequest, 'formatKey' | 'generation' | 'startTimeMs'>
const audioRequests = (page: Page) => page.evaluate(() => (window as unknown as { audioRequests: AudioRequest[] }).audioRequests)

// The generated tone is the same in each DASH representation. Each has its own URL so the trace
// identifies the audio Shaka actually requests, independently of the selection shown in the menu.
const installTracks = async (page: Page) => {
  const hd: PlaybackFormat = {
    ...VIDEO, key: '247:', itag: 247, width: 1280, height: 720, qualityLabel: '720p', bitrate: 4_000_000,
    mimeType: 'video/mp4; codecs="vp09.00.31.08"', initRange: { start: 0, end: 777 }, indexRange: { start: 778, end: 913 },
  }
  const videoFormats = [VIDEO, hd]
  const session = (audioFormats: PlaybackFormat[]) => ({
    ...SESSION, videoFormats, audioFormats, captionTracks: [],
    manifest: buildVodManifest({ videoFormats, audioFormats, durationMs: SESSION.durationMs }, byRange),
  })
  const english = { ...AUDIO, audioTrackId: 'en-US.4', audioTrackName: 'English (US) original', language: 'en-US', isOriginal: true }
  const dubbed = session([
    { ...english, key: '249:' + PLAIN }, { ...english, key: '249:' + DRC, isDrc: true },
    { ...AUDIO, key: '249:' + SPANISH_DUB, audioTrackId: 'es.3', audioTrackName: 'Spanish', language: 'es' },
  ])
  const single = session([AUDIO, { ...AUDIO, key: '249:' + SINGLE_DRC, isDrc: true }])
  const files = { ...FILES, hd: readFileSync(new URL('fixtures/embed-hd.mp4', import.meta.url)).toString('base64') }
  await useFramePlayback(page)
  await installEngineHook(page, ({ dubbed, single, singleId, files, hdKey, spanishKey }) => {
    const bytes = (base64: string) => Uint8Array.from(atob(base64), char => char.charCodeAt(0)).buffer
    const media = { video: bytes(files.video), audio: bytes(files.audio), hd: bytes(files.hd) }
    const requests: AudioRequest[] = []
    Object.assign(window, { audioRequests: requests })
    // Keep the second seek outside the buffer even though the whole file fits in it.
    const later = new Promise<void>(resolve => {
      document.addEventListener('release-audio', () => resolve(), { once: true })
      setTimeout(resolve, 30_000)
    })
    return {
      call: async ({ method, args, next }) => {
        if (method === 'openPlayback') {
          const session = args[0] === singleId ? single : dubbed
          const { pickAudioFormat } = await import('/src/frame/formats.ts' as string) as typeof import('../../src/frame/formats')
          const { getSettings } = await import('/src/settings.ts' as string) as typeof import('../../src/settings')
          const selected = pickAudioFormat(session.audioFormats, { language: getSettings().audioLanguage, drc: args[3] === true })
          return { ...session, selectedAudioKey: selected!.key }
        }
        if (method === 'selectAudioFormat' || method === 'selectVideoFormat' || method === 'cancelSegment') return
        if (method !== 'requestSegment') return next(...args)
        const { track, kind, formatKey, generation, range, startTimeMs } = args[0] as SegmentRequest
        if (kind === 'media' && track === 'audio') requests.push({ formatKey, generation, startTimeMs })
        if (kind === 'media' && formatKey === spanishKey && startTimeMs >= 6_000) await later
        const data = media[formatKey === hdKey ? 'hd' : track].slice(range!.start, (range!.end ?? Infinity) + 1)
        return { track, kind, formatKey, generation, mimeType: track === 'audio' ? 'audio/webm' : 'video/mp4', elapsedMs: 0, data }
      },
    }
  }, { dubbed, single, singleId: SINGLE_DRC_ID, files, hdKey: hd.key, spanishKey: '249:' + SPANISH_DUB })
}

const audioTest = (title: string, run: (page: Page, generated: boolean) => Promise<void>) => {
  plainTest(title, { tag: '@youtube' }, async ({ page }) => {
    plainTest.setTimeout(300_000)
    await run(page, false)
  })
  test('on generated media, ' + title, async ({ page }) => {
    await installTracks(page)
    await run(page, true)
  })
}

type TraceEntry = {
  at: number
  kind: string
  track: string
  formatKey: string
}

const startPlayback = async (page: Page) => {
  const video = page.locator('video')
  await expect(video).toBeVisible({ timeout: 60_000 })
  await expect.poll(
    () => video.evaluate((element) => (element as HTMLVideoElement).currentTime),
    { timeout: 120_000, message: 'playback did not start' },
  ).toBeGreaterThan(1)
  return video
}

const audioMediaKeys = (page: Page) =>
  page.evaluate(() =>
    ((globalThis as { __segmentTrace?: TraceEntry[] }).__segmentTrace ?? [])
      .filter((entry) => entry.track === 'audio' && entry.kind === 'media')
      .map((entry) => entry.formatKey),
  )

const openSettings = async (page: Page) => {
  await page.locator('[data-player-root]').hover()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  return page.getByRole('menu', { name: 'Player settings' })
}

const openMoreOptions = async (page: Page) => {
  await (await openSettings(page)).getByRole('menuitem', { name: 'More options' }).click()
  return page.getByRole('menu', { name: 'More options' })
}

const back = async (page: Page) => {
  await page.getByRole('menu', { name: 'More options' }).getByRole('button', { name: 'Back' }).click()
  return page.getByRole('menu', { name: 'Player settings' })
}

const expectPlayingForward = async (page: Page, deltaSeconds = 0.8) => {
  const video = page.locator('video')
  const start = await video.evaluate((element) => (element as HTMLVideoElement).currentTime)
  await expect.poll(
    () => video.evaluate((element) => (element as HTMLVideoElement).currentTime),
    { timeout: 45_000, message: `playback did not advance past ${start.toFixed(1)}s` },
  ).toBeGreaterThan(start + deltaSeconds)
}

audioTest('switches dubbed audio tracks and Stable Volume mid-playback, back-to-back with a seek too, without breaking quality or seeking', async (page, generated) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await startCaptionsOff(page)

  await page.goto(`/watch?v=${DUBBED_ID}`)
  const video = await startPlayback(page)

  // Starts on the original non-DRC audio track
  const initialKeys = await audioMediaKeys(page)
  expect(initialKeys.length).toBeGreaterThan(0)
  const plainOriginalKey = initialKeys.at(-1)!
  expect(plainOriginalKey).toContain(PLAIN)
  if (generated) await expect(video).toHaveJSProperty('videoHeight', 144)

  const settings = await openMoreOptions(page)
  const stableRow = settings.getByRole('menuitemcheckbox', { name: /^Stable Volume/ })
  await expect(stableRow).toBeVisible()
  await expect(stableRow).toHaveAttribute('aria-checked', 'false')
  await expect(stableRow).toContainText('Off')

  // Stable Volume ON, the Spanish dub and a seek back-to-back, while the init and index of the track before are still
  // on their way: these come first, since a track that has played once has them already
  await stableRow.click()
  const audioRow = (await back(page)).getByRole('menuitem', { name: /^Audio track/ })
  await expect(audioRow).toContainText('English (US) original')
  await audioRow.click()
  const audioMenu = page.getByRole('menu', { name: 'Audio track' })
  await audioMenu.getByRole('menuitem', { name: 'Spanish', exact: true }).click()
  const firstSeek = generated ? 3 : 20
  await video.evaluate((element, time) => { (element as HTMLVideoElement).currentTime = time }, firstSeek)
  await expect(audioMenu).toHaveCount(0)
  await expect.poll(
    () => video.evaluate((element) => (element as HTMLVideoElement).currentTime),
    { timeout: 60_000, message: 'playback stalled after rapid Stable Volume -> Spanish -> seek' },
  ).toBeGreaterThan(firstSeek + 1.5)
  await expect.poll(async () => (await audioMediaKeys(page)).at(-1), {
    timeout: 60_000,
    message: 'did not settle on Spanish audio after rapid switch + seek',
  }).toContain(SPANISH_DUB)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}').stableVolume)).toBe(true)
  const spanishKey = (await audioMediaKeys(page)).at(-1)!
  await expectPlayingForward(page)

  // On Spanish (no DRC variant), Stable Volume is hidden and Audio track shows Spanish
  const afterDubSettings = await openMoreOptions(page)
  await expect(afterDubSettings.getByRole('menuitemcheckbox', { name: /^Stable Volume/ })).toHaveCount(0)
  await back(page)
  await expect(audioRow).toContainText('Spanish')

  // Manual quality change + seek keeps the selected Spanish audio track
  await page.getByRole('menu', { name: 'Player settings' }).getByRole('menuitem', { name: /^Quality/ }).click()
  await page.getByRole('menu', { name: 'Quality' }).getByRole('menuitem', { name: generated ? '720p' : '360p', exact: true }).click()
  const beforeSeekCount = (await audioMediaKeys(page)).length
  if (generated) expect(await video.evaluate((v: HTMLVideoElement) =>
    Array.from({ length: v.buffered.length }, (_, i) => v.buffered.start(i) <= 8 && v.buffered.end(i) > 8).some(Boolean),
  )).toBe(false)
  const beforeSeek = generated ? await audioRequests(page) : []
  await video.evaluate((element, local) => {
    const media = element as HTMLVideoElement
    media.currentTime = local ? 8 : Math.min(media.duration - 10, media.currentTime + 20)
  }, generated)
  if (generated) {
    // A reply that was already pending before the seek cannot prove the new request for the two-second part covering 8 s.
    const generation = beforeSeek.at(-1)!.generation
    await expect.poll(async () => (await audioRequests(page)).slice(beforeSeek.length).some(request =>
      request.generation > generation && request.formatKey === spanishKey && request.startTimeMs <= 8_000 && request.startTimeMs + 2_000 > 8_000,
    )).toBe(true)
    await page.evaluate(() => document.dispatchEvent(new Event('release-audio')))
  }
  await expect.poll(async () => (await audioMediaKeys(page)).length, {
    timeout: 60_000,
    message: 'no audio segment fetched after seek on Spanish track',
  }).toBeGreaterThan(beforeSeekCount)
  expect((await audioMediaKeys(page)).at(-1)).toBe(spanishKey)
  await expectPlayingForward(page)
  if (generated) {
    await expect(video).toHaveJSProperty('videoHeight', 720)
    // Leave time for three more track switches on the 16-second file.
    await video.evaluate((v: HTMLVideoElement) => { v.playbackRate = 0.5 })
  }

  // Switch back to English (US) original -> resumes DRC since Stable Volume is still persisted ON
  await openSettings(page)
  await audioRow.click()
  // Original track is listed first, and the one playing is checked
  await expect(audioMenu.getByRole('button', { name: 'Back' })).toBeVisible()
  const original = audioMenu.getByRole('menuitem').first()
  await expect(original).toContainText('English (US) original')
  await expect(original.locator('svg')).toHaveCount(0)
  await expect(audioMenu.getByRole('menuitem', { name: 'Spanish', exact: true }).locator('svg')).toHaveCount(1)
  await original.click()

  await expect.poll(async () => (await audioMediaKeys(page)).at(-1), {
    timeout: 60_000,
    message: 'did not switch back to DRC English original',
  }).toContain(DRC)
  const drcOriginalKey = (await audioMediaKeys(page)).at(-1)!
  await expectPlayingForward(page)

  // Toggle Stable Volume OFF -> returns to plain English original
  const finalSettings = await openMoreOptions(page)
  const finalStable = finalSettings.getByRole('menuitemcheckbox', { name: /^Stable Volume/ })
  await expect(finalStable).toHaveAttribute('aria-checked', 'true')
  await finalStable.click()
  await expect(finalStable).toHaveAttribute('aria-checked', 'false')

  await expect.poll(async () => (await audioMediaKeys(page)).at(-1), {
    timeout: 60_000,
    message: 'did not switch back to plain English original',
  }).toBe(plainOriginalKey)
  await expectPlayingForward(page)

  // Toggle Stable Volume ON -> switches to the DRC variant of English (US) original
  await finalStable.click()
  await expect(finalStable).toHaveAttribute('aria-checked', 'true')
  await expect(finalStable).toContainText('On')
  await expect.poll(async () => (await audioMediaKeys(page)).at(-1), {
    timeout: 60_000,
    message: 'did not switch to DRC audio format',
  }).toBe(drcOriginalKey)
  await expectPlayingForward(page)
  expect(errors).toEqual([])
})

audioTest('opens the next video in the dub picked before, and in the original again once that is picked', async (page) => {
  await startCaptionsOff(page)
  const audioRow = page.getByRole('menu', { name: 'Player settings' }).getByRole('menuitem', { name: /^Audio track/ })
  const pick = async (name: RegExp) => {
    await openSettings(page)
    await audioRow.click()
    await page.getByRole('menu', { name: 'Audio track' }).getByRole('menuitem', { name }).click()
  }
  const voices = async () => (await audioMediaKeys(page)).map((key) => key.includes(SPANISH_DUB) ? 'Spanish' : key.includes(ORIGINAL) ? 'original' : key)

  await page.goto(`/watch?v=${DUBBED_ID}`)
  await startPlayback(page)
  await pick(/^Spanish/)
  await expect.poll(async () => (await voices()).at(-1), { timeout: 60_000 }).toBe('Spanish')

  // from its first second
  await page.goto(`/watch?v=${NEXT_DUBBED_ID}`)
  await startPlayback(page)
  expect([...new Set(await voices())]).toEqual(['Spanish'])
  await pick(/original/)
  await expect.poll(async () => (await voices()).at(-1), { timeout: 60_000 }).toBe('original')

  await page.goto(`/watch?v=${DUBBED_ID}`)
  await startPlayback(page)
  expect([...new Set(await voices())]).toEqual(['original'])
})

audioTest('shows Stable Volume without Audio track on a single-track DRC video and remembers it across reloads', async (page) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await startCaptionsOff(page)

  await page.goto(`/watch?v=${SINGLE_DRC_ID}`)
  await startPlayback(page)

  const initialKey = (await audioMediaKeys(page)).at(-1)!
  expect(initialKey).not.toContain(SINGLE_DRC)

  await expect((await openSettings(page)).getByRole('menuitem', { name: /^Audio track/ })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'More options' }).click()
  const settings = page.getByRole('menu', { name: 'More options' })
  const stableRow = settings.getByRole('menuitemcheckbox', { name: /^Stable Volume/ })
  await expect(stableRow).toBeVisible()
  await expect(stableRow).toHaveAttribute('aria-checked', 'false')

  await stableRow.click()
  await expect(stableRow).toHaveAttribute('aria-checked', 'true')
  await expect.poll(async () => (await audioMediaKeys(page)).at(-1), {
    timeout: 60_000,
    message: 'did not switch to DRC on single-track video',
  }).toContain(SINGLE_DRC)
  await expectPlayingForward(page)

  // Reloading opens directly on the DRC variant with Stable Volume still ON
  await page.reload()
  await startPlayback(page)
  const reloadedKeys = await audioMediaKeys(page)
  expect(reloadedKeys.at(-1)).toContain(SINGLE_DRC)

  const reloadedSettings = await openMoreOptions(page)
  await expect(reloadedSettings.getByRole('menuitemcheckbox', { name: /^Stable Volume/ })).toHaveAttribute('aria-checked', 'true')
  expect(errors).toEqual([])
})
