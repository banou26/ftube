import type { FrameApi, PlaybackSession, StartDownloadOptions } from '../../../src/frame/protocol'

import { storage } from '@banou/ponyfill'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { MAX_DOWNLOAD_BYTES } from '../../../src/downloads/bytes'
import { cancelDownload, getDownloads } from '../../../src/downloads/store'
import { PLAYBACK_REFUSED, SPHERICAL_VIDEO } from '../../../src/frame/protocol'
import { captionsToKeep, keepVideo } from '../../../src/offline/keep'
import { keptVideos } from '../../../src/offline/store'
import { updateSettings } from '../../../src/settings'
import { fakeDevice } from './device'

vi.mock('../../../src/components/ui/toast', () => ({ showToast: vi.fn() }))
vi.mock('../../../src/engine/client', () => ({ startEngine: vi.fn() }))
vi.mock('@banou/ponyfill', () => ({
  MediaSource: { isTypeSupported: (type: string) => !/av01|ec-3/.test(type) },
  storage: { persist: vi.fn(async () => true), getDirectory: vi.fn() },
}))

const track = (languageCode: string, more = {}) =>
  ({ id: `.${languageCode}`, languageCode, label: languageCode.toUpperCase(), auto: false, translatable: true, ...more })
const ranges = { initRange: { start: 0, end: 9 }, indexRange: { start: 10, end: 19 } }
const video = (key: string, height: number, mimeType = 'video/mp4; codecs="avc1.4d401f"', more: object = ranges) =>
  ({ key, itag: 1, mimeType, bitrate: 1, width: height * 2, height, qualityLabel: `${height}p`, ...more })
const sound = (key: string, language: string, more: object = ranges) =>
  ({ key, itag: 2, mimeType: 'audio/webm; codecs="opus"', bitrate: 1, audioTrackId: language, language, isOriginal: language === 'ja', ...more })

const session = (more: Partial<PlaybackSession> = {}) => ({
  id: 'playback:1',
  durationMs: 60_000,
  lengthSeconds: 61,
  videoFormats: [video('144', 144), video('360', 360), video('720', 720, 'video/mp4; codecs="av01.0.05M.08"'), video('480', 480, undefined, {}), video('1080', 1080)],
  audioFormats: [
    sound('ja', 'ja'), sound('en', 'en', { ...ranges, mimeType: 'audio/mp4; codecs="mp4a.40.2"' }),
    sound('en-dolby', 'en', { ...ranges, mimeType: 'audio/mp4; codecs="ec-3"', bitrate: 9 }), sound('fr', 'fr', {}),
  ],
  captionTracks: [track('ja', { auto: true }), track('en'), track('de')],
  translationLanguages: [{ languageCode: 'fr', label: 'French' }, { languageCode: 'pl', label: 'Polish' }],
  ...more,
}) as PlaybackSession

const PAGE = {
  id: 'a', title: 'A video', hashtags: [], descriptionRuns: [{ text: 'Words' }], chapters: [], heatmap: [], relatedChips: [],
  related: [{ id: 'b' }], cardTeasers: [{ id: 'c' }], likeStatus: 'LIKE', autoplayId: 'b', hasChatReplay: true,
  channel: { id: 'UC1', name: 'Someone', avatar: 'https://yt3/avatar', isSubscribed: true, notificationLevel: 'ALL' },
}

let device: ReturnType<typeof fakeDevice>

const engine = (more: Partial<FrameApi> = {}) => {
  let mode = ''
  const api = {
    openPlayback: vi.fn(async () => session()),
    closePlayback: vi.fn(async () => {}),
    captionCues: vi.fn(async (_id: string, trackId: string, translateTo = '') => {
      if (trackId === '.en' && !translateTo) throw new Error('no cues')
      return `WEBVTT ${trackId}${translateTo}`
    }),
    watch: vi.fn(async () => PAGE),
    startDownload: vi.fn(async (options: StartDownloadOptions) => {
      ({ mode } = options)
      return { downloadId: 'one', container: 'mp4', mimeType: 'video/mp4' }
    }),
    pollDownload: vi.fn(async () => ({ videoChunks: mode === 'video' ? [new ArrayBuffer(5)] : [], audioChunks: [new ArrayBuffer(2)], loadedBytes: 2 * MAX_DOWNLOAD_BYTES, done: true })),
    cancelDownload: vi.fn(async () => {}),
    ...more,
  }
  return { api, start: async () => api as unknown as FrameApi }
}

const TARGET = { target: { videoId: 'a', title: 'A video', channelName: 'Someone' }, qualityLabel: '720p' }

beforeEach(() => {
  device = fakeDevice()
  vi.stubGlobal('navigator', { languages: ['fr-CH', 'en'], locks: device.locks })
  // i.ytimg.com lets no page read its /vi_webp/ pictures
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.includes('/vi_webp/')) throw new TypeError('Failed to fetch')
    return new Response('x', { headers: { 'content-type': url.includes('maxres') ? 'image/large' : 'image/jpeg' } })
  })
  vi.stubGlobal('FileReader', class {
    result = ''
    onload = () => {}
    readAsDataURL(blob: Blob) {
      this.result = `data:${blob.type}`
      queueMicrotask(() => this.onload())
    }
  })
})
afterEach(() => {
  for (const { id } of keptVideos.all()) keptVideos.remove(id)
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('captionsToKeep', () => {
  it('has the automatic ones first, then the language chosen, translated when the video has none in it, and the browser\'s, each once', () => {
    expect(captionsToKeep(session(), 'pl', ['de-AT', 'en'])).toEqual([{ trackId: '.ja' }, { trackId: '.en', translateTo: 'pl' }, { trackId: '.de' }, { trackId: '.en' }])
    expect(captionsToKeep(session(), 'en', ['en'])).toEqual([{ trackId: '.ja' }, { trackId: '.en' }])
    // the language spoken, where only its sound says it
    expect(captionsToKeep(session({ captionTracks: [track('ja'), track('en')] }), 'en', ['en'])).toEqual([{ trackId: '.en' }, { trackId: '.ja' }])
    expect(captionsToKeep(session({ captionTracks: [] }), 'en', ['en'])).toEqual([])
  })

  it('has what YouTube would turn on when no language was chosen', () => {
    const captionTracks = [track('ja', { auto: true }), track('en'), track('de', { recommended: true })]
    expect(captionsToKeep(session({ captionTracks }), undefined, ['en'])).toEqual([{ trackId: '.ja' }, { trackId: '.de' }, { trackId: '.en' }])
    expect(captionsToKeep(session(), undefined, ['it'])).toEqual([{ trackId: '.ja' }, { trackId: '.en' }])
  })
})

describe('keepVideo', () => {
  it('writes the best picture and sound this browser plays from an index, and a page with nothing of the account in it', async () => {
    updateSettings({ captionsLanguage: 'pl' })
    const { api, start } = engine()
    expect(await keepVideo({ ...TARGET, height: 720, trackId: 'en' }, start)).toMatchObject({ status: 'completed', kept: 'FTube', sizeBytes: 7 })
    expect(api.openPlayback).toHaveBeenCalledWith('a', 720, undefined, false, { prewarm: false, unwatched: true })
    expect(api.startDownload).toHaveBeenCalledWith({ videoId: 'a', mode: 'video', videoKey: '360', audioKey: 'en', toDisk: true })
    expect(api.closePlayback).toHaveBeenCalledWith('playback:1')
    const entry = { id: 'a', title: 'A video', channelName: 'Someone', quality: '360p', bytes: 7, keptAt: expect.any(Number) as number }
    expect(await device.read('a')).toEqual({
      video: [0, 0, 0, 0, 0],
      audio: [0, 0],
      // the English ones did not come
      'captions-0': 'WEBVTT .ja',
      'captions-1': 'WEBVTT .enpl',
      'about.json': {
        entry,
        durationMs: 60_000,
        lengthSeconds: 61,
        video: expect.objectContaining({ key: '360' }),
        audio: expect.objectContaining({ key: 'en' }),
        captions: [
          { ...track('ja', { auto: true }), translatable: false },
          { ...track('en'), id: '.en>>pl', languageCode: 'pl', label: 'EN >> Polish', translatable: false },
        ],
        watch: {
          id: 'a', title: 'A video', hashtags: [], descriptionRuns: [{ text: 'Words' }], chapters: [], heatmap: [],
          channel: { id: 'UC1', name: 'Someone', avatar: 'data:image/jpeg' },
          related: [], relatedChips: [], cardTeasers: [], commentsHidden: true,
        },
        thumbnail: 'data:image/large',
      },
    })
    expect(keptVideos.all()).toEqual([entry])
    expect(device.begun.at(-1)).toEqual({ name: 'about.json', state: 'closed' })
    expect(storage.persist).toHaveBeenCalled()
    updateSettings({ captionsLanguage: undefined })
  })

  it('writes the sound alone, in its own language, when no height is asked for', async () => {
    vi.stubGlobal('fetch', async (url: string) => new Response('x', { status: url.includes('maxres') ? 404 : 200, headers: { 'content-type': 'image/jpeg' } }))
    const { api, start } = engine()
    await keepVideo({ ...TARGET, qualityLabel: 'Sound only' }, start)
    expect(api.openPlayback).toHaveBeenCalledWith('a', undefined, undefined, false, { prewarm: false, unwatched: true, soundOnly: true })
    expect(api.startDownload).toHaveBeenCalledWith({ videoId: 'a', mode: 'audio', videoKey: undefined, audioKey: 'ja', toDisk: true })
    const { 'about.json': about, ...files } = await device.read('a')
    expect(files).toEqual({ audio: [0, 0], 'captions-0': 'WEBVTT .ja' })
    expect(about).toMatchObject({ entry: { bytes: 2 }, thumbnail: 'data:image/jpeg' })
    expect(about).not.toHaveProperty('video')
    expect(about).not.toHaveProperty('entry.quality')
  })

  it('writes the sound with a stable volume while that is on', async () => {
    updateSettings({ stableVolume: true })
    const { api, start } = engine({ openPlayback: async () => session({ audioFormats: [sound('ja', 'ja'), sound('ja-drc', 'ja', { ...ranges, isDrc: true })] }) })
    await keepVideo(TARGET, start)
    expect(api.startDownload).toHaveBeenCalledWith(expect.objectContaining({ audioKey: 'ja-drc' }))
    updateSettings({ stableVolume: false })
  })

  it('says why a video does not play that it cannot keep for that', async () => {
    const { start } = engine({ openPlayback: async () => { throw new Error(PLAYBACK_REFUSED + JSON.stringify({ status: 'UNPLAYABLE', title: SPHERICAL_VIDEO, final: true })) } })
    expect(await keepVideo({ ...TARGET, height: 720 }, start)).toMatchObject({ status: 'failed', error: 'FTube can’t play 360° videos.' })
  })

  it('leaves nothing behind when the device is full, the video has no index, or another tab keeps it', async () => {
    const { api, start } = engine({
      startDownload: async () => {
        device.refusal = new DOMException('The write was refused', 'QuotaExceededError')
        return { downloadId: 'one', container: 'mp4', mimeType: 'video/mp4' }
      },
    })
    expect(await keepVideo(TARGET, start)).toMatchObject({ status: 'failed', error: 'Not enough room on this device' })
    expect(device.begun).toEqual([{ name: 'audio', state: 'aborted' }])
    expect(api.cancelDownload).toHaveBeenCalledWith('one')

    const bare = engine({ openPlayback: async () => session({ audioFormats: [sound('fr', 'fr', {})] }) })
    expect(await keepVideo(TARGET, bare.start)).toMatchObject({ status: 'failed', error: 'This video cannot be kept' })
    expect(bare.api.startDownload).not.toHaveBeenCalled()

    // Firefox and Safari in a private window
    for (const name of ['SecurityError', 'UnknownError']) {
      device.refusal = new DOMException('The browser\'s own words', name)
      expect(await keepVideo(TARGET, engine().start)).toMatchObject({ status: 'failed', error: 'Videos cannot be kept in this window' })
    }
    expect([device.ids(), keptVideos.all()]).toEqual([[], []])

    device.refusal = undefined
    await keepVideo(TARGET, engine().start)
    const release = device.hold('a')
    expect(await keepVideo(TARGET, engine().start)).toMatchObject({ status: 'failed', error: 'Still busy with this video, try again in a moment' })
    release()
    expect([device.ids(), keptVideos.all().length]).toEqual([['a'], 1])
  })

  it('removes the unfinished offline copy when a source refuses the rest', async () => {
    const error = 'YouTube declined this download. Try again later.'
    const { start } = engine({
      pollDownload: async () => ({ videoChunks: [], audioChunks: [new ArrayBuffer(2)], loadedBytes: 2, done: true, error }),
    })
    expect(await keepVideo(TARGET, start)).toMatchObject({ status: 'failed', error })
    expect(device.begun).toEqual([{ name: 'audio', state: 'aborted' }])
    expect([device.ids(), keptVideos.all()]).toEqual([[], []])
  })

  it('keeps nothing once it was cancelled, even after the last byte came', async () => {
    const { start } = engine({
      watch: async () => {
        await vi.waitFor(() => expect(device.begun).toEqual([{ name: 'audio', state: 'closed' }]))
        void cancelDownload(getDownloads()[0]!.id)
        return PAGE as never
      },
    })
    expect(await keepVideo(TARGET, start)).toMatchObject({ status: 'cancelled' })
    expect(device.begun).toHaveLength(1)
    expect([device.ids(), keptVideos.all()]).toEqual([[], []])
  })
})
