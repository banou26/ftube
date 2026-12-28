import type { MockInstance } from 'vite-plus/test'

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { SabrSource } from '../../../src/frame/innertube'
import type { FrameApi, FrameMethod, PlaybackSession, SegmentRequest } from '../../../src/frame/protocol'
import { parseEndScreen } from '../../../src/frame/end-screen'
import { logPlayerFailure } from '../../../src/frame/failure-log'

const urlOf = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
import { anonymousCueTracks, catalogInnertube, getSabrSource, hasSessionCookie, prefetchInitialPlayerResponse, youtubeFetch } from '../../../src/frame/innertube'
import { PLAYBACK_REFUSED, STREAM_REFUSED } from '../../../src/frame/protocol'
import { realm } from '../../../src/frame/realm'
import { createSabrSession } from '../../../src/frame/sabr'
import { updateSettings } from '../../../src/settings'
import endScreens from '../fixtures/end-screens.json'

vi.mock('../../../src/frame/innertube', () => ({
  GVS_ORIGIN_KEY: 'gvs-origin',
  anonymousCueTracks: vi.fn(),
  askRefusal: vi.fn(),
  catalogInnertube: vi.fn(),
  getSabrSource: vi.fn(),
  hasSessionCookie: vi.fn(() => false),
  pendingOwnSession: vi.fn(),
  prefetchInitialPlayerResponse: vi.fn(),
  warmPlaybackResources: vi.fn(),
  youtubeFetch: vi.fn(),
}))
vi.mock('../../../src/frame/sabr', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../src/frame/sabr')>(),
  createSabrSession: vi.fn(),
}))

type Session = ReturnType<typeof createSabrSession>
type Fetch = (request: SegmentRequest, progress: unknown, signal: AbortSignal) => Promise<never>

const video = { key: '399:', mimeType: 'video/mp4' }
const audio = { key: '251:', mimeType: 'audio/webm' }

// a SABR session whose every segment request ends as `fetch` says
const sessionOf = (fetch: Fetch) => ({
  manifest: '<MPD/>',
  durationMs: 213_000,
  videoFormats: [video],
  audioFormats: [audio],
  videoFormat: video,
  audioFormat: audio,
  leadTrack: 'video',
  leadFormat: video,
  selectVideoFormat: () => {},
  selectAudioFormat: () => {},
  startLivePump: () => {},
  cancelHarvest: vi.fn(),
  close: () => {},
  requestSegment: fetch,
}) as unknown as Session

const untilCancelled: Fetch = (_request, _progress, signal) =>
  new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))

const failing = (error: () => unknown): Fetch => async () => { throw error() }

const refreshError = () => Object.assign(new Error('youtube: SABR stream status 2 after 3 attempts'), { name: 'SabrSessionRefreshError' })

const segment = (requestId: string, sessionId: string): SegmentRequest => ({
  requestId,
  sessionId,
  generation: 0,
  track: 'video',
  kind: 'media',
  startTimeMs: 0,
  snapshot: { currentTimeMs: 0, playbackRate: 1, bandwidthEstimate: 10_000_000, viewportWidth: 1_280, viewportHeight: 720 },
})

type CallResult = { result?: unknown, error?: string }

let call: <Method extends FrameMethod>(method: Method, ...args: Parameters<FrameApi[Method]>) => Promise<CallResult>
let closeSessions: () => void

// the frame as the app realm reaches it directly in-process via createDirectFrameApi
beforeAll(async () => {
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('document', { documentElement: { dataset: {} } })
  const { closeEngineSessions, createDirectFrameApi } = await import('../../../src/frame/index')
  const api = createDirectFrameApi()
  closeSessions = closeEngineSessions
  call = async (method, ...args) => {
    try {
      const result = await (api[method] as (...params: unknown[]) => Promise<unknown>)(...args)
      return { result }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  }
})

const open = async (fetch: Fetch) => {
  vi.mocked(createSabrSession).mockImplementation(() => sessionOf(fetch))
  const response = await call('openPlayback', 'video-1')
  return (response.result as PlaybackSession).id
}

describe("the frame's log of failed calls", () => {
  let errors: MockInstance<typeof console.error>

  beforeEach(() => {
    errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(getSabrSource).mockResolvedValue({ isLive: false, captions: [], storyboards: [] } as unknown as SabrSource)
  })

  afterEach(() => {
    errors.mockRestore()
  })

  it('leaves out a segment request the app cancelled, as when a viewer leaves a playing video', async () => {
    const id = await open(untilCancelled)
    const request = call('requestSegment', segment('a', id))
    await call('cancelSegment', id, 'a')
    expect(await request).toMatchObject({ error: 'youtube: segment request cancelled' })
    const closed = call('requestSegment', segment('b', id))
    await call('closePlayback', id)
    expect(await closed).toMatchObject({ error: 'youtube: segment request cancelled' })
    expect(errors).not.toHaveBeenCalled()
  })

  it('ends what still streams in behind a piece as well, where the line went silent', async () => {
    const id = await open(untilCancelled)
    const { cancelHarvest } = vi.mocked(createSabrSession).mock.results.at(-1)!.value as { cancelHarvest: ReturnType<typeof vi.fn> }
    const request = call('requestSegment', segment('a', id))
    await call('cancelSegment', id, 'a')
    expect(cancelHarvest).not.toHaveBeenCalled()
    await call('cancelSegment', id, 'a', true)
    expect(cancelHarvest).toHaveBeenCalledOnce()
    await request
  })

  it('leaves out an abort', async () => {
    const id = await open(failing(() => new DOMException('The operation was aborted', 'AbortError')))
    expect(await call('requestSegment', segment('a', id))).toMatchObject({ error: 'The operation was aborted' })
    expect(errors).not.toHaveBeenCalled()
  })

  it('logs every other failure', async () => {
    const id = await open(failing(() => new Error('youtube: SABR answered 500')))
    await call('requestSegment', segment('a', id))
    await call('requestSegment', segment('b', id))
    await call('captionCues', id, 'en')
    expect(errors.mock.calls.map(([line, error]) => `${line} ${(error as Error).message}`)).toEqual([
      'yt-client: requestSegment failed youtube: SABR answered 500',
      'yt-client: requestSegment failed youtube: SABR answered 500',
      'yt-client: captionCues failed youtube: unknown caption track en',
    ])
  })

  it('logs a refused stream once, though each later segment request fails with it', async () => {
    const id = await open(failing(refreshError))
    const failures = await Promise.all(['a', 'b', 'c'].map((requestId) => call('requestSegment', segment(requestId, id))))
    expect(failures.every((failure) => failure.error?.startsWith(STREAM_REFUSED))).toBe(true)
    expect(errors).toHaveBeenCalledTimes(1)
    expect(errors.mock.calls[0]?.[1]).toMatchObject({ message: expect.stringMatching(STREAM_REFUSED) })
  })

  it('keeps a distinct player failure with the same text after an intervening frame error', async () => {
    const failure = new Error('Fixture playback failed')
    vi.mocked(getSabrSource).mockRejectedValueOnce(failure)
    expect(await call('openPlayback', 'trailer')).toEqual({ error: failure.message })
    await call('captionCues', 'missing', 'en')
    logPlayerFailure(failure)
    const separate = new Error(failure.message)
    logPlayerFailure(separate)
    expect(errors.mock.calls).toHaveLength(3)
    expect(errors.mock.calls[0]).toEqual(['yt-client: openPlayback failed', failure])
    expect(errors.mock.calls[1]?.[0]).toBe('yt-client: captionCues failed')
    expect(errors.mock.calls[2]?.[0]).toBe(separate)
  })
})

it('opens a hover preview on a watch page read with its card\'s params, and a click\'s with none', async () => {
  vi.mocked(getSabrSource).mockReset().mockResolvedValue({ isLive: false, captions: [], storyboards: [] } as unknown as SabrSource)
  vi.mocked(createSabrSession).mockImplementation(() => sessionOf(untilCancelled))
  await call('openPlayback', 'video-1', 360, 'params-1')
  await call('openPlayback', 'video-2')
  expect(vi.mocked(getSabrSource).mock.calls).toEqual([['video-1', 'params-1'], ['video-2', undefined]])
})

it('gives the player YouTube\'s own length of a video beside its stream\'s', async () => {
  vi.mocked(getSabrSource).mockReset().mockResolvedValue({ isLive: false, lengthSeconds: 214, captions: [], storyboards: [] } as unknown as SabrSource)
  vi.mocked(createSabrSession).mockImplementation(() => sessionOf(untilCancelled))
  expect((await call('openPlayback', 'video-1')).result).toMatchObject({ durationMs: 213_000, lengthSeconds: 214 })
})

it('keeps a live manifest\'s DVR window across a session refresh, before the new session names one', async () => {
  vi.mocked(getSabrSource).mockReset().mockResolvedValue({ isLive: true, captions: [], storyboards: [] } as unknown as SabrSource)
  const delivered = (from: number) => Array.from({ length: 4 }, (_, index) => ({ sequenceNumber: from + index, startMs: (from + index) * 5_000, durationMs: 5_000 }))
  const videoFormat = { ...video, mimeType: 'video/mp4; codecs="avc1.4d401f"', bitrate: 1, width: 640, height: 360 }
  const audioFormat = { ...audio, mimeType: 'audio/webm; codecs="opus"', bitrate: 1 }
  const liveSession = (fetch: Fetch, segments: ReturnType<typeof delivered>, liveWindowStartMs?: number) => ({
    ...sessionOf(fetch),
    videoFormats: [videoFormat],
    audioFormats: [audioFormat],
    videoFormat,
    audioFormat,
    targetDurationMs: 5_000,
    liveSegments: segments,
    liveEndMs: segments.at(-1)!.startMs + 5_000,
    liveWindowStartMs,
  }) as unknown as Session
  const first = liveSession(async (request) => {
    if (request.requestId.endsWith(':live-open')) return {} as never
    throw refreshError()
  }, delivered(1_000), 100 * 5_000)
  // the session a refresh opens has delivered its first segments but been told nothing of the window yet
  const next = liveSession(async () => ({}) as never, delivered(1_010))
  vi.mocked(createSabrSession).mockReset().mockReturnValueOnce(first).mockReturnValueOnce(next)
  const id = ((await call('openPlayback', 'live-1')).result as PlaybackSession).id
  const manifest = async () => (await call('liveManifest', id, 0)).result as string
  const startNumber = (text: string) => text.match(/startNumber="(\d+)"/)?.[1]
  expect(startNumber(await manifest())).toBe('100')
  await call('requestSegment', { ...segment('a', id), sequenceNumber: 1_003 })
  expect(vi.mocked(createSabrSession)).toHaveBeenCalledTimes(2)
  const refreshed = await manifest()
  // the refreshed session's own newest segment, on the window the first session named
  expect(refreshed).toContain(`<S t="${1_013 * 5_000}" d="5000"/>`)
  expect(startNumber(refreshed)).toBe('100')
})

it('names what a player that went on to live is at, as soon as it has come', async () => {
  vi.mocked(getSabrSource).mockReset().mockResolvedValue({ isLive: true, captions: [], storyboards: [] } as unknown as SabrSource)
  const delivered = (sequenceNumber: number) => ({ sequenceNumber, startMs: sequenceNumber * 5_000, durationMs: 5_000 })
  const videoFormat = { ...video, mimeType: 'video/mp4; codecs="avc1.4d401f"', bitrate: 1, width: 640, height: 360 }
  const live = {
    ...sessionOf(async () => ({}) as never),
    videoFormats: [videoFormat],
    audioFormats: [],
    videoFormat,
    targetDurationMs: 5_000,
    liveSegments: [delivered(1_000)],
    liveEndMs: 1_001 * 5_000,
    startLivePump: vi.fn(),
  }
  vi.mocked(createSabrSession).mockReset().mockReturnValue(live as unknown as Session)
  const id = ((await call('openPlayback', 'live-1')).result as PlaybackSession).id
  // a paused player is told what there is at once
  expect((await call('liveManifest', id, 999 * 5_000)).result).toContain('<S t="5000000" d="5000"/>')
  live.startLivePump.mockImplementation(() => setTimeout(() => {
    live.liveSegments.push(delivered(1_001))
    live.liveEndMs = 1_002 * 5_000
  }, 300))
  const justPastTheEnd = 1_001 * 5_000 + 2_000
  expect((await call('liveManifest', id, justPastTheEnd)).result).toContain('<S t="5005000" d="5000"/>')
  expect(live.startLivePump).toHaveBeenLastCalledWith(justPastTheEnd)
})

it('asks for titles in the browser\'s language as nobody, whoever is signed in', async () => {
  const asNobody = vi.spyOn(realm, 'anonymousFetch').mockImplementation(async () => Response.json({}))
  vi.mocked(youtubeFetch).mockClear()
  expect(await call('videoTitles', ['0e3GPea1Tyg'])).toEqual({ result: [] })
  expect(asNobody).toHaveBeenCalledOnce()
  expect(youtubeFetch).not.toHaveBeenCalled()
})

it('answers the end screen of the plain page an intent prefetch read, which a card\'s playback leaves out', async () => {
  vi.mocked(prefetchInitialPlayerResponse).mockReset().mockResolvedValue(endScreens.g6Die8gVFn0)
  const response = await call('endScreen', 'video-1')
  expect(response.result).toEqual(parseEndScreen(endScreens.g6Die8gVFn0))
  expect(response.result).toHaveLength(3)
  expect(vi.mocked(prefetchInitialPlayerResponse).mock.calls).toEqual([['video-1']])
})

it('reads a card\'s playback again with the params its open read played with, and plain after params that did not play', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(createSabrSession).mockImplementation(() => sessionOf(failing(refreshError)))
  for (const played of ['params-1', undefined]) {
    vi.mocked(getSabrSource).mockReset().mockResolvedValue({ isLive: false, captions: [], storyboards: [], playerParams: played } as unknown as SabrSource)
    const session = (await call('openPlayback', 'video-1', 360, 'params-1')).result as PlaybackSession
    expect(session.playerParams).toBe(played)
    await call('requestSegment', segment('a', session.id))
    expect(vi.mocked(getSabrSource).mock.calls).toEqual([['video-1', 'params-1'], ['video-1', played, 'refresh']])
  }
  errors.mockRestore()
})

it('ends every playback open in the engine when closeEngineSessions runs', async () => {
  vi.mocked(getSabrSource).mockReset().mockResolvedValue({ isLive: false, captions: [], storyboards: [] } as unknown as SabrSource)
  const closed = vi.fn()
  vi.mocked(createSabrSession).mockImplementation(() => ({ ...sessionOf(untilCancelled), close: closed }))
  const session = (await call('openPlayback', 'video-1')).result as PlaybackSession
  const request = call('requestSegment', segment('a', session.id))
  closeSessions()
  expect(closed).toHaveBeenCalledTimes(1)
  expect(await request).toMatchObject({ error: 'youtube: segment request cancelled' })
  expect(await call('requestSegment', segment('b', session.id))).toHaveProperty('error')
})

describe('an Auto-translate of a caption track', () => {
  let errors: MockInstance<typeof console.error>
  let fetchMock: MockInstance<typeof globalThis.fetch>
  let mint: ReturnType<typeof vi.fn<() => Promise<string>>>

  beforeEach(() => {
    errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock = vi.spyOn(globalThis, 'fetch')
    vi.mocked(youtubeFetch).mockReset()
    vi.mocked(catalogInnertube).mockReset().mockRejectedValue(new Error('signed-in catalogInnertube must not be used for ANDROID_VR captions'))
    vi.mocked(anonymousCueTracks).mockReset().mockResolvedValue([
      {
        id: '.en',
        languageCode: 'en',
        label: 'English',
        auto: false,
        translatable: true,
        url: 'https://www.youtube.com/api/timedtext?v=video-1&lang=en&signature=vr',
      },
    ])
    mint = vi.fn(async () => 'TOKEN')
    vi.mocked(getSabrSource).mockResolvedValue({
      isLive: false,
      storyboards: [],
      captions: [
        { id: '.en', languageCode: 'en', label: 'English', auto: false, translatable: true, url: 'https://www.youtube.com/api/timedtext?v=video-1&lang=en&exp=xpe&signature=web' },
        { id: '.es', languageCode: 'es', label: 'Spanish', auto: false, translatable: false, url: 'https://www.youtube.com/api/timedtext?v=video-1&lang=es' },
        { id: '.raw', languageCode: 'en', label: 'Raw', auto: false, translatable: false, url: 'https://www.youtube.com/api/timedtext?v=video-1&lang=en&signature=raw' },
      ],
      translations: [{ languageCode: 'fr', label: 'French' }],
      endScreen: [],
      mint,
    } as unknown as SabrSource)
  })

  afterEach(() => {
    errors.mockRestore()
    fetchMock.mockRestore()
  })

  it('is offered with the tracks, in the languages the video lists', async () => {
    vi.mocked(createSabrSession).mockImplementation(() => sessionOf(untilCancelled))
    const session = (await call('openPlayback', 'video-1')).result as PlaybackSession
    expect(session.translationLanguages).toStrictEqual([{ languageCode: 'fr', label: 'French' }])
    expect(session.captionTracks[0]).toMatchObject({ id: '.en', translatable: true })
  })

  const cue = (utf8: string) => new Response(JSON.stringify({
    events: [{ tStartMs: 0, dDurationMs: 2_000, segs: [{ utf8 }] }],
  }))

  it('pairs two published tracks without a translation request, even when neither can be translated', async () => {
    const id = await open(untilCancelled)
    vi.mocked(youtubeFetch).mockImplementation(async url => {
      const params = new URL(urlOf(url)).searchParams
      if (params.has('tlang')) return new Response('', { status: 429 })
      return cue(params.get('lang') === 'es' ? 'Hola' : 'Hello')
    })
    expect((await call('captionCues', id, '.raw', 'es', true)).result).toContain('Hello\nHola')
    expect((await call('captionCues', id, '.es')).result).toContain('Hola')
    expect(youtubeFetch).toHaveBeenCalledTimes(2)
    expect(vi.mocked(youtubeFetch).mock.calls.every(([url]) => !new URL(urlOf(url)).searchParams.has('tlang'))).toBe(true)
    expect(await call('captionCues', id, '.en', 'es')).toHaveProperty('error')
  })

  it('keeps the selected original when only another track in its language offers a translation', async () => {
    const id = await open(untilCancelled)
    vi.mocked(youtubeFetch)
      .mockResolvedValueOnce(cue('A phrase'))
      .mockResolvedValueOnce(cue('Une phrase'))
    await call('captionCues', id, '.raw')
    expect((await call('captionCues', id, '.raw', 'fr', true)).result).toContain('A phrase\nUne phrase')
  })

  it('reuses the translation already on screen when adding the source', async () => {
    const id = await open(untilCancelled)
    vi.mocked(youtubeFetch)
      .mockResolvedValueOnce(cue('Bienvenue'))
      .mockResolvedValueOnce(cue('Welcome'))
      .mockImplementation(async () => new Response('', { status: 429 }))
    expect((await call('captionCues', id, '.en', 'fr')).result).toContain('Bienvenue')
    expect((await call('captionCues', id, '.en', 'fr', true)).result).toContain('Welcome\nBienvenue')
    expect(youtubeFetch).toHaveBeenCalledTimes(2)
  })

  it('uses the original already on screen and fetches only the translation for a pair', async () => {
    vi.mocked(youtubeFetch).mockResolvedValueOnce(cue('Welcome')).mockResolvedValueOnce(cue('Bienvenue'))
    const id = await open(untilCancelled)
    expect((await call('captionCues', id, '.en')).result).toContain('Welcome')
    expect((await call('captionCues', id, '.en', 'fr', true)).result).toContain('Welcome\nBienvenue')
    expect(youtubeFetch).toHaveBeenCalledTimes(2)
    expect(new URL(urlOf(vi.mocked(youtubeFetch).mock.calls[1]![0])).searchParams.get('tlang')).toBe('fr')
  })

  it('retries a translation with no readable lines and keeps the original available', async () => {
    const id = await open(untilCancelled)
    vi.mocked(youtubeFetch)
      .mockResolvedValueOnce(cue('Welcome'))
      .mockResolvedValueOnce(new Response('{"events":[]}'))
      .mockResolvedValueOnce(cue('Bienvenue'))
    await call('captionCues', id, '.en')
    expect((await call('captionCues', id, '.en', 'fr', true)).result).toContain('Welcome\nBienvenue')
    expect(youtubeFetch).toHaveBeenCalledTimes(3)
  })

  it('keeps the wait requested by a busy caption service for the player', async () => {
    const id = await open(untilCancelled)
    vi.mocked(youtubeFetch).mockImplementation(async () => new Response('', { status: 429, headers: { 'Retry-After': '45' } }))
    const { createDirectFrameApi } = await import('../../../src/frame/index')
    await expect(createDirectFrameApi().captionCues(id, '.en', 'fr')).rejects.toMatchObject({ retryAfterMs: 45_000 })
    expect(youtubeFetch).toHaveBeenCalledTimes(1)
  })

  it('never replaces a readable track with an empty translation', async () => {
    const id = await open(untilCancelled)
    vi.mocked(youtubeFetch)
      .mockResolvedValueOnce(cue('Welcome'))
      .mockResolvedValueOnce(new Response('{"events":[]}'))
      .mockResolvedValueOnce(new Response('not JSON'))
    await call('captionCues', id, '.en')
    expect(await call('captionCues', id, '.en', 'fr')).toHaveProperty('error')
    expect((await call('captionCues', id, '.en')).result).toContain('Welcome')
    expect(youtubeFetch).toHaveBeenCalledTimes(3)
  })

  it('loads native and translated tracks via anonymousCueTracks without calling catalogInnertube', async () => {
    vi.mocked(youtubeFetch).mockResolvedValue(new Response(JSON.stringify({
      events: [{ tStartMs: 0, dDurationMs: 2_000, segs: [{ utf8: 'Bonjour' }] }],
    })))
    const id = await open(untilCancelled)
    const result = await call('captionCues', id, '.en', 'fr')
    expect(result.result).toContain('WEBVTT')
    expect(result.result).toContain('Bonjour')
    expect(vi.mocked(catalogInnertube)).not.toHaveBeenCalled()
    expect(vi.mocked(anonymousCueTracks)).toHaveBeenCalledWith('video-1')
    expect(vi.mocked(youtubeFetch)).toHaveBeenCalledTimes(1)
    const url = new URL(urlOf(vi.mocked(youtubeFetch).mock.calls[0]![0]))
    expect(url.searchParams.get('signature')).toBe('vr')
    expect(url.searchParams.get('fmt')).toBe('json3')
    expect(url.searchParams.get('tlang')).toBe('fr')
    expect(mint).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('falls back through youtubeFetch with a minted PO token when ANDROID_VR answers empty or rejects', async () => {
    vi.mocked(youtubeFetch)
      .mockResolvedValueOnce(new Response(''))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        events: [{ tStartMs: 0, dDurationMs: 2_000, segs: [{ utf8: 'Salut' }] }],
      })))
    const id = await open(untilCancelled)
    const translated = await call('captionCues', id, '.en', 'fr')
    expect(translated.result).toContain('Salut')
    expect(vi.mocked(youtubeFetch)).toHaveBeenCalledTimes(2)
    const fallbackUrl = new URL(urlOf(vi.mocked(youtubeFetch).mock.calls[1]![0]))
    expect(fallbackUrl.searchParams.get('signature')).toBe('web')
    expect(fallbackUrl.searchParams.get('tlang')).toBe('fr')
    expect(fallbackUrl.searchParams.get('potc')).toBe('1')
    expect(fallbackUrl.searchParams.get('pot')).toBe('TOKEN')
    expect(fallbackUrl.searchParams.get('c')).toBe('WEB')
    expect(fetchMock).not.toHaveBeenCalled()

    vi.mocked(youtubeFetch).mockReset().mockResolvedValueOnce(new Response(JSON.stringify({
      events: [{ tStartMs: 0, dDurationMs: 2_000, segs: [{ utf8: 'Hello plain' }] }],
    })))
    const freshId = await open(untilCancelled)
    vi.mocked(anonymousCueTracks).mockRejectedValueOnce(new Error('ANDROID_VR unavailable'))
    const plain = await call('captionCues', freshId, '.en')
    expect(plain.result).toContain('Hello plain')
    const plainUrl = new URL(urlOf(vi.mocked(youtubeFetch).mock.calls[0]![0]))
    expect(plainUrl.searchParams.get('signature')).toBe('web')
    expect(plainUrl.searchParams.get('potc')).toBe('1')
    expect(plainUrl.searchParams.get('pot')).toBe('TOKEN')
    expect(plainUrl.searchParams.get('c')).toBe('WEB')
    expect(plainUrl.searchParams.has('tlang')).toBe(false)
  })

  it('falls back for native tracks when ANDROID_VR timedtext returns an HTTP error', async () => {
    vi.mocked(youtubeFetch)
      .mockResolvedValueOnce(new Response('', { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        events: [{ tStartMs: 0, dDurationMs: 1_500, segs: [{ utf8: 'Recovered' }] }],
      })))
    const id = await open(untilCancelled)
    const result = await call('captionCues', id, '.en')
    expect(result.result).toContain('Recovered')
    expect(vi.mocked(youtubeFetch)).toHaveBeenCalledTimes(2)
  })

  it('refuses a language the video does not offer or a non-translatable track', async () => {
    const id = await open(untilCancelled)
    expect(await call('captionCues', id, '.en', 'xx')).toMatchObject({ error: 'youtube: no Auto-translate into xx' })
    expect(await call('captionCues', id, '.raw', 'fr')).toMatchObject({ error: 'youtube: no Auto-translate into fr' })
    expect(vi.mocked(youtubeFetch)).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

it('forwards selectAudioFormat and stableVolume to the SABR session', async () => {
  vi.mocked(getSabrSource).mockReset().mockResolvedValue({ isLive: false, captions: [], storyboards: [] } as unknown as SabrSource)
  const selectAudioFormat = vi.fn()
  vi.mocked(createSabrSession).mockReset().mockImplementation(() => ({ ...sessionOf(untilCancelled), selectAudioFormat }))
  const session = (await call('openPlayback', 'video-1', 720, undefined, true)).result as PlaybackSession
  expect(vi.mocked(createSabrSession).mock.lastCall?.slice(1, 4)).toEqual([720, undefined, true])
  await call('selectAudioFormat', session.id, '251:es')
  expect(selectAudioFormat).toHaveBeenCalledExactlyOnceWith('251:es')
})

describe('speculative pointerdown prewarm', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    closeSessions()
    vi.mocked(getSabrSource).mockReset()
    vi.mocked(createSabrSession).mockReset()
    vi.mocked(prefetchInitialPlayerResponse).mockClear()
  })

  afterEach(() => {
    closeSessions()
    vi.useRealTimers()
  })

  it.each([true, false])('passes a sign-in request from a prewarmed video to its first open (already answered: %s)', async answered => {
    const response = Promise.withResolvers<SabrSource>()
    const error = PLAYBACK_REFUSED + JSON.stringify({ status: 'LOGIN_REQUIRED', title: 'Sign in', signIn: true, manualRetry: true, final: false })
    vi.mocked(getSabrSource).mockReturnValueOnce(response.promise).mockRejectedValue(new Error('second call'))
    await call('prefetchPlayback', 'video', undefined, { prewarmSession: { maxHeight: 720 } })
    if (answered) {
      response.reject(new Error(error))
      await vi.advanceTimersByTimeAsync(0)
    }
    const waiting = call('openPlayback', 'video', 720)
    if (!answered) response.reject(new Error(error))
    expect(await waiting).toEqual({ error })
    expect(getSabrSource).toHaveBeenCalledOnce()
    expect(await call('openPlayback', 'video', 720)).toEqual({ error: 'second call' })
  })

  it('claims a matching speculative session on openPlayback, registers once, and closes expired/mismatched/live slots', async () => {
    const registerPlayback = vi.fn()
    const closeSpy = vi.fn()
    vi.mocked(getSabrSource).mockResolvedValue({
      isLive: false,
      captions: [],
      storyboards: [],
      translations: [],
      endScreen: [],
      registerPlayback,
    } as unknown as SabrSource)
    vi.mocked(createSabrSession).mockImplementation(() => ({
      ...sessionOf(untilCancelled),
      close: closeSpy,
      prewarmStart: vi.fn(),
    }))

    await call('prefetchPlayback', 'video-spec', 'params-1', { prewarmSession: { maxHeight: 720, stableVolume: false } })
    await Promise.resolve()
    expect(vi.mocked(getSabrSource)).toHaveBeenCalledWith('video-spec', 'params-1')
    expect(registerPlayback).not.toHaveBeenCalled()

    // Non-prewarm prefetch while speculative prewarm is active is skipped without duplicate Innertube fetches.
    await call('prefetchPlayback', 'video-spec', 'params-1')
    expect(vi.mocked(prefetchInitialPlayerResponse)).not.toHaveBeenCalled()

    const opened = await call('openPlayback', 'video-spec', 720, 'params-1', false)
    expect(opened.error).toBeUndefined()
    expect(vi.mocked(getSabrSource)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(createSabrSession)).toHaveBeenCalledTimes(1)
    expect(registerPlayback).toHaveBeenCalledTimes(1)

    // Expiry closes unclaimed speculative prewarm after 4s TTL.
    await call('prefetchPlayback', 'video-ttl', undefined, { prewarmSession: { maxHeight: 720, stableVolume: false } })
    await Promise.resolve()
    const closesBeforeTtl = closeSpy.mock.calls.length
    await vi.advanceTimersByTimeAsync(4_000)
    expect(closeSpy).toHaveBeenCalledTimes(closesBeforeTtl + 1)

    // Mismatched openPlayback and closeEngineSessions discard unclaimed speculative slots.
    await call('prefetchPlayback', 'video-mismatch', undefined, { prewarmSession: { maxHeight: 720, stableVolume: false } })
    await Promise.resolve()
    await call('openPlayback', 'video-other', 720)
    expect(closeSpy).toHaveBeenCalledTimes(closesBeforeTtl + 2)

    // Live sources are closed immediately rather than kept speculatively.
    vi.mocked(getSabrSource).mockResolvedValueOnce({
      isLive: true,
      captions: [],
      storyboards: [],
      translations: [],
      endScreen: [],
    } as unknown as SabrSource)
    await call('prefetchPlayback', 'live-spec', undefined, { prewarmSession: { maxHeight: 720, stableVolume: false } })
    await vi.waitFor(() => expect(closeSpy).toHaveBeenCalledTimes(closesBeforeTtl + 3))
  })

  it('reports a Short only once it plays and skips an abandoned preload or a paused history', async () => {
    const registerPlayback = vi.fn()
    vi.mocked(getSabrSource).mockResolvedValue({
      isLive: false, captions: [], storyboards: [], translations: [], endScreen: [], registerPlayback,
    } as unknown as SabrSource)
    vi.mocked(createSabrSession).mockImplementation(() => ({ ...sessionOf(untilCancelled), prewarmStart: vi.fn() }))
    const load = async (id: string) =>
      ((await call('openPlayback', id, 720, undefined, false, { short: true })).result as PlaybackSession).id
    const visible = await load('first')
    const next = await load('ahead')
    expect(registerPlayback).not.toHaveBeenCalled()
    await call('shortStarted', visible)
    await call('shortStarted', visible)
    expect(registerPlayback).toHaveBeenCalledExactlyOnceWith('shortspage')
    await call('closePlayback', next)
    await call('shortStarted', next)
    const paused = await load('last')
    updateSettings({ historyPaused: true })
    try {
      await call('shortStarted', paused)
      updateSettings({ historyPaused: false })
      await call('shortStarted', paused)
      expect(registerPlayback).toHaveBeenCalledOnce()
    } finally {
      updateSettings({ historyPaused: false })
    }
  })

  it('tells YouTube of a video that is played, not of one that is kept, saved or played with the history paused', async () => {
    const registerPlayback = vi.fn()
    vi.mocked(getSabrSource).mockResolvedValue({
      isLive: false,
      durationMs: 213_000,
      formats: [],
      playbackFormats: [],
      captions: [],
      storyboards: [],
      translations: [],
      endScreen: [],
      registerPlayback,
    } as unknown as SabrSource)
    vi.mocked(createSabrSession).mockImplementation(() => ({ ...sessionOf(untilCancelled), prewarmStart: vi.fn() }))

    expect((await call('downloadFormats', 'video-saved')).error).toBeUndefined()
    expect((await call('openPlayback', 'video-kept', 720, undefined, false, { prewarm: false, unwatched: true })).error).toBeUndefined()
    expect(registerPlayback).not.toHaveBeenCalled()

    updateSettings({ historyPaused: true })
    expect((await call('openPlayback', 'video-unnoticed', 720)).error).toBeUndefined()
    expect(registerPlayback).not.toHaveBeenCalled()
    // the pause of an account is YouTube's own
    vi.mocked(hasSessionCookie).mockReturnValue(true)
    expect((await call('openPlayback', 'video-of-an-account', 720)).error).toBeUndefined()
    expect(registerPlayback).toHaveBeenCalledOnce()

    vi.mocked(hasSessionCookie).mockReturnValue(false)
    updateSettings({ historyPaused: false })
    expect((await call('openPlayback', 'video-played', 720)).error).toBeUndefined()
    expect(registerPlayback).toHaveBeenCalledTimes(2)
  })
})
