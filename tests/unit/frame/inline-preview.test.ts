import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

const { innertubeCreateCalls, playerExecute } = vi.hoisted(() => ({
  innertubeCreateCalls: [] as Record<string, unknown>[],
  playerExecute: vi.fn<(...args: unknown[]) => Promise<{ data: unknown }>>(),
}))

// the real youtubei.js parses the player response; only the sessions are faked
vi.mock('youtubei.js/web', async (importOriginal) => {
  const actual = await importOriginal<typeof import('youtubei.js/web')>()
  const context = {
    client: { visitorData: 'visitor', clientVersion: '2.20261008.00.00', clientName: 'WEB', osName: 'X11', osVersion: '', userAgent: 'agent' },
  }
  return {
    ...actual,
    Innertube: {
      create: async (config: Record<string, unknown> = {}) => {
        innertubeCreateCalls.push(config)
        return {
          session: { context, player: { player_id: 'iframe_api', decipher: async (url: string) => `${url}&decipher=iframe_api` } },
          actions: { session: {}, execute: (...args: unknown[]) => playerExecute(...args) },
        }
      },
    },
    Player: {
      create: async () => ({ signature_timestamp: 20774, decipher: async (url: string) => `${url}&decipher=page_player` }),
    },
  }
})

vi.mock('../../../src/frame/botguard', () => ({
  mintPoToken: vi.fn(),
  recoverPoTokenSession: vi.fn(),
  warmPoTokenSession: vi.fn(),
}))

vi.mock('../../../src/frame/egress', () => ({ egressFetch: vi.fn(async () => new Response(null)), leaveServer: async () => false }))

const VIDEO = 'jfKfPfyJRdk'
const PARAMS = 'YAHIAQGiBhUBqHapMykbq0UjDjSaUZvbMaJKQibS='

const playerResponse = {
  playabilityStatus: { status: 'OK' },
  videoDetails: { videoId: VIDEO, title: 'lofi hip hop radio', lengthSeconds: '0', isLive: true, isLiveContent: true },
  streamingData: {
    serverAbrStreamingUrl: 'https://rr1.googlevideo.com/videoplayback?id=1',
    adaptiveFormats: [
      { itag: 299, mimeType: 'video/mp4; codecs="avc1.64002a"', bitrate: 6_000_000, width: 1920, height: 1080, qualityLabel: '1080p60', targetDurationSec: 2 },
      { itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000, audioQuality: 'AUDIO_QUALITY_MEDIUM', targetDurationSec: 2 },
    ],
  },
  playerConfig: { mediaCommonConfig: { mediaUstreamerRequestConfig: { videoPlaybackUstreamerConfig: 'config' } } },
}

const page = (answer: object) => new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify(answer)};</script>`)

let fetched: { url: string, visitor: string | null }[]
let respond: (url: string) => Response | Promise<Response>

beforeEach(() => {
  vi.resetModules()
  fetched = []
  innertubeCreateCalls.length = 0
  playerExecute.mockReset()
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value) },
    removeItem: (key: string) => { storage.delete(key) },
  })
  respond = () => page(playerResponse)
  vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
    fetched.push({ url: String(url), visitor: new Headers(init?.headers).get('x-goog-visitor-id') })
    return respond(String(url))
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('reads a preview\'s watch page with its card\'s params and visitor, leaving the plain page without a visitor to the click', async () => {
  const { getSabrSource, prefetchInitialPlayerResponse } = await import('../../../src/frame/innertube')
  await prefetchInitialPlayerResponse(VIDEO)
  await getSabrSource(VIDEO, PARAMS)
  await getSabrSource(VIDEO)
  expect(fetched).toEqual([
    { url: `https://www.youtube.com/watch?v=${VIDEO}&app=desktop`, visitor: null },
    { url: `https://www.youtube.com/watch?v=${VIDEO}&pp=${encodeURIComponent(PARAMS)}&app=desktop`, visitor: 'visitor' },
  ])
})

it('reads the page afresh when a session opened on it is refreshed, with params or without', async () => {
  const { getSabrSource, prefetchInitialPlayerResponse } = await import('../../../src/frame/innertube')
  await getSabrSource(VIDEO, PARAMS)
  await getSabrSource(VIDEO, PARAMS)
  await prefetchInitialPlayerResponse(VIDEO)
  await getSabrSource(VIDEO)
  await getSabrSource(VIDEO)
  const preview = { url: `https://www.youtube.com/watch?v=${VIDEO}&pp=${encodeURIComponent(PARAMS)}&app=desktop`, visitor: 'visitor' }
  const plain = { url: `https://www.youtube.com/watch?v=${VIDEO}&app=desktop`, visitor: null }
  expect(fetched).toEqual([preview, preview, plain, plain])
})

const card = `https://www.youtube.com/watch?v=${VIDEO}&pp=${encodeURIComponent(PARAMS)}&app=desktop`
const plain = `https://www.youtube.com/watch?v=${VIDEO}&app=desktop`

it('a card\'s link opens its video with the card\'s params, and a shared link or a reload reads the page plain', async () => {
  const { cardParamsIn, cardState } = await import('../../../src/player/card-params')
  const { getSabrSource } = await import('../../../src/frame/innertube')
  // the browser keeps a history entry's state as a structured clone, across a reload too
  const entry = structuredClone(cardState(PARAMS))
  expect((await getSabrSource(VIDEO, cardParamsIn(entry))).playerParams).toBe(PARAMS)
  expect((await getSabrSource(VIDEO, cardParamsIn(null))).playerParams).toBeUndefined()
  vi.resetModules()
  const reloaded = await import('../../../src/player/card-params')
  await getSabrSource(VIDEO, reloaded.cardParamsIn(entry))
  expect(fetched).toEqual([
    { url: card, visitor: 'visitor' },
    { url: plain, visitor: null },
    { url: plain, visitor: null },
  ])
})

it('opens the plain watch page once when a card left open returns 404', async () => {
  respond = url => url === card ? new Response(null, { status: 404 }) : page(playerResponse)
  const { getSabrSource } = await import('../../../src/frame/innertube')
  const source = await getSabrSource(VIDEO, PARAMS)
  expect(source.playerParams).toBeUndefined()
  expect(fetched.map(request => request.url)).toEqual([card, plain])
})

it.each([401, 403, 404])('keeps the final HTTP %i and never loops through the same missing card', async status => {
  respond = () => new Response(null, { status })
  const { getSabrSource } = await import('../../../src/frame/innertube')
  await expect(getSabrSource(VIDEO, PARAMS)).rejects.toThrow(`the watch page returned ${status}`)
  expect(fetched.map(request => request.url).filter(url => url.includes('/watch?'))).toEqual(status === 404 ? [card, plain] : [card])
})

it('reads the plain page without a visitor when the answer to a card\'s params does not play, and registers that playback only', async () => {
  const tracking = (docid: string) => ({
    videostatsPlaybackUrl: { baseUrl: `https://s.youtube.com/api/stats/playback?docid=${docid}` },
    videostatsWatchtimeUrl: { baseUrl: `https://s.youtube.com/api/stats/watchtime?docid=${docid}` },
  })
  respond = (url) => url.includes('&pp=')
    ? page({ playabilityStatus: { status: 'UNPLAYABLE' }, playbackTracking: tracking('card') })
    : page({ ...playerResponse, playbackTracking: tracking('plain') })
  const { getSabrSource } = await import('../../../src/frame/innertube')
  const source = await getSabrSource(VIDEO, PARAMS)
  source.registerPlayback?.()
  await vi.waitFor(() => expect(fetched.some(({ url }) => url.includes('/api/stats/'))).toBe(true))
  expect(source.streamingUrl).toMatch(/^https:\/\/rr1\.googlevideo\.com\/videoplayback\?id=1&/)
  expect(source.playerParams).toBeUndefined()
  expect(fetched.filter(({ url }) => !url.includes('/api/stats/'))).toEqual([
    { url: card, visitor: 'visitor' },
    { url: plain, visitor: null },
  ])
  const stats = fetched.filter(({ url }) => url.includes('/api/stats/'))
  expect(stats.map(({ url, visitor }) => ({ docid: new URL(url).searchParams.get('docid'), visitor }))).toEqual([
    { docid: 'plain', visitor: 'visitor' },
  ])
})

it('uses /player over the media lane for hover previews once a player is warmed, and falls back to /watch if /player refuses', async () => {
  const { egressFetch } = await import('../../../src/frame/egress')
  const { getSabrSource } = await import('../../../src/frame/innertube')
  const homePage = new Response('<script>ytcfg.set({"PLAYER_JS_URL":"/s/player/abc12345/base.js"});window.ytAtN({\'R\':\'{}\'});</script>')
  respond = (url) => url === 'https://www.youtube.com/embed/' ? homePage : page(playerResponse)

  const { warmPlaybackResources } = await import('../../../src/frame/innertube')
  warmPlaybackResources()
  await vi.waitFor(() => expect(fetched.some(({ url }) => url === 'https://www.youtube.com/embed/')).toBe(true))
  fetched.length = 0

  vi.mocked(egressFetch).mockImplementation(async (url) =>
    url.includes('/youtubei/v1/player') ? new Response(JSON.stringify(playerResponse), { status: 200 }) : new Response(null))

  const fast = await getSabrSource(VIDEO, PARAMS, 'preview')
  expect(fast.streamingUrl).toMatch(/^https:\/\/rr1\.googlevideo\.com\/videoplayback\?id=1&/)
  expect(fast.streamingUrl).toContain('decipher=page_player')
  expect(fast.streamingUrl).not.toContain('decipher=iframe_api')
  expect(innertubeCreateCalls.filter((call) => call.retrieve_player === true)).toEqual([])
  expect(fetched.filter(({ url }) => url.includes('/watch'))).toEqual([])
  const playerCall = vi.mocked(egressFetch).mock.calls.find(([url]) => url.includes('/youtubei/v1/player'))
  expect(playerCall).toBeDefined()
  const sentBody = JSON.parse(new TextDecoder().decode(playerCall![1].body as ArrayBuffer)) as {
    videoId: string
    params: string
    playbackContext: { contentPlaybackContext: { signatureTimestamp: number } }
  }
  expect(sentBody.videoId).toBe(VIDEO)
  expect(sentBody.params).toBe(PARAMS)
  expect(sentBody.playbackContext.contentPlaybackContext.signatureTimestamp).toBe(20774)

  // If /player cannot serve the preview, it falls back cleanly to the watch page read.
  vi.mocked(egressFetch).mockImplementation(async (url) =>
    url.includes('/youtubei/v1/player')
      ? new Response(JSON.stringify({ playabilityStatus: { status: 'UNPLAYABLE' } }), { status: 200 })
      : new Response(null))
  const fallback = await getSabrSource(VIDEO, PARAMS, 'preview')
  expect(fallback.streamingUrl).toMatch(/^https:\/\/rr1\.googlevideo\.com\/videoplayback\?id=1&/)
  expect(fetched.filter(({ url }) => url.includes('/watch'))).toEqual([{ url: card, visitor: 'visitor' }])
})

it('caches and evicts card-params prefetches separately from plain reads', async () => {
  const { getSabrSource, prefetchInitialPlayerResponse } = await import('../../../src/frame/innertube')
  await prefetchInitialPlayerResponse(VIDEO, PARAMS)
  await prefetchInitialPlayerResponse(VIDEO)
  await getSabrSource(VIDEO, PARAMS)
  await getSabrSource(VIDEO)
  await getSabrSource(VIDEO, PARAMS)
  expect(fetched).toEqual([
    { url: card, visitor: 'visitor' },
    { url: plain, visitor: null },
    { url: card, visitor: 'visitor' },
  ])
})

it('trims VOD hover preview manifests to the single selected video and audio format', async () => {
  vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
  const vodResponse = {
    playabilityStatus: { status: 'OK' },
    videoDetails: { videoId: 'vod-1', title: 'VOD', lengthSeconds: '120', isLive: false },
    streamingData: {
      serverAbrStreamingUrl: 'https://rr1.googlevideo.com/videoplayback?id=2',
      adaptiveFormats: [
        { itag: 396, mimeType: 'video/mp4; codecs="av01.0.01M.08"', bitrate: 200_000, width: 640, height: 360, qualityLabel: '360p', approxDurationMs: '120000', initRange: { start: '0', end: '700' }, indexRange: { start: '701', end: '1400' } },
        { itag: 399, mimeType: 'video/mp4; codecs="av01.0.08M.08"', bitrate: 2_000_000, width: 1920, height: 1080, qualityLabel: '1080p', approxDurationMs: '120000', initRange: { start: '0', end: '700' }, indexRange: { start: '701', end: '1400' } },
        { itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, audioQuality: 'AUDIO_QUALITY_MEDIUM', approxDurationMs: '120000', initRange: { start: '0', end: '265' }, indexRange: { start: '266', end: '900' } },
        { itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000, audioQuality: 'AUDIO_QUALITY_MEDIUM', approxDurationMs: '120000', initRange: { start: '0', end: '265' }, indexRange: { start: '266', end: '900' } },
      ],
    },
    playerConfig: { mediaCommonConfig: { mediaUstreamerRequestConfig: { videoPlaybackUstreamerConfig: 'config' } } },
  }
  respond = () => page(vodResponse)
  const { getSabrSource } = await import('../../../src/frame/innertube')
  const preview = await getSabrSource('vod-1', undefined, 'preview', 360)
  expect(preview.manifest).toContain('id="396"')
  expect(preview.manifest).toContain('id="251"')
  expect(preview.manifest).not.toContain('id="399"')
  expect(preview.manifest).not.toContain('id="140"')
})

it('gives a hover preview the voice picked before, in its manifest as in its session', async () => {
  vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
  const video = { approxDurationMs: '120000', initRange: { start: '0', end: '700' }, indexRange: { start: '701', end: '1400' } }
  const sound = { ...video, itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, audioQuality: 'AUDIO_QUALITY_MEDIUM' }
  respond = () => page({
    playabilityStatus: { status: 'OK' },
    videoDetails: { videoId: 'vod-voices', title: 'VOD', lengthSeconds: '120', isLive: false },
    streamingData: {
      serverAbrStreamingUrl: 'https://rr1.googlevideo.com/videoplayback?id=2',
      adaptiveFormats: [
        { ...video, itag: 396, mimeType: 'video/mp4; codecs="av01.0.01M.08"', bitrate: 200_000, width: 640, height: 360, qualityLabel: '360p' },
        { ...sound, xtags: 'Cg8KBWFjb250EgZkdWJiZWQKCgoEbGFuZxICZXM', audioTrack: { id: 'es.3', displayName: 'Spanish', audioIsDefault: false } },
        { ...sound, xtags: 'ChEKBWFjb250EghvcmlnaW5hbAoNCgRsYW5nEgVlbi1VUw', audioTrack: { id: 'en-US.4', displayName: 'English (US) original', audioIsDefault: true } },
      ],
    },
    playerConfig: { mediaCommonConfig: { mediaUstreamerRequestConfig: { videoPlaybackUstreamerConfig: 'config' } } },
  })
  const { closePlaybackEntry, openPlaybackEntry } = await import('../../../src/frame/playback')
  const { updateSettings } = await import('../../../src/settings')
  for (const [audioLanguage, id] of [[undefined, 'en-US.4'], ['es', 'es.3'], ['original', 'en-US.4']] as const) {
    updateSettings({ audioLanguage })
    const { source, entry } = await openPlaybackEntry('vod-voices', 360, undefined, false, { preview: true, prewarm: false })
    closePlaybackEntry(entry)
    expect(source.manifest.match(/id="251-[^"]*"/g)).toEqual([`id="251-${id}"`])
    expect(entry.player.audioFormat.audioTrackId).toBe(id)
  }
})

it('trims VOD hover preview manifests using ManagedMediaSource when MediaSource is absent', async () => {
  vi.stubGlobal('ManagedMediaSource', { isTypeSupported: (mime: string) => mime.includes('mp4') })
  const vodResponse = {
    playabilityStatus: { status: 'OK' },
    videoDetails: { videoId: 'vod-ios', title: 'VOD', lengthSeconds: '120', isLive: false },
    streamingData: {
      serverAbrStreamingUrl: 'https://rr1.googlevideo.com/videoplayback?id=2',
      adaptiveFormats: [
        { itag: 396, mimeType: 'video/mp4; codecs="av01.0.01M.08"', bitrate: 200_000, width: 640, height: 360, qualityLabel: '360p', approxDurationMs: '120000', initRange: { start: '0', end: '700' }, indexRange: { start: '701', end: '1400' } },
        { itag: 399, mimeType: 'video/mp4; codecs="av01.0.08M.08"', bitrate: 2_000_000, width: 1920, height: 1080, qualityLabel: '1080p', approxDurationMs: '120000', initRange: { start: '0', end: '700' }, indexRange: { start: '701', end: '1400' } },
        { itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, audioQuality: 'AUDIO_QUALITY_MEDIUM', approxDurationMs: '120000', initRange: { start: '0', end: '265' }, indexRange: { start: '266', end: '900' } },
        { itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000, audioQuality: 'AUDIO_QUALITY_MEDIUM', approxDurationMs: '120000', initRange: { start: '0', end: '265' }, indexRange: { start: '266', end: '900' } },
      ],
    },
    playerConfig: { mediaCommonConfig: { mediaUstreamerRequestConfig: { videoPlaybackUstreamerConfig: 'config' } } },
  }
  respond = () => page(vodResponse)
  const { getSabrSource } = await import('../../../src/frame/innertube')
  const preview = await getSabrSource('vod-ios', undefined, 'preview', 360)
  expect(preview.manifest).toContain('id="396"')
  expect(preview.manifest).toContain('id="140"')
  expect(preview.manifest).not.toContain('id="399"')
  expect(preview.manifest).not.toContain('id="251"')
})

it('uses authenticated /player without params and skips playback stats for signed-in no-params previews, falling back to /watch if refused', async () => {
  const { realm } = await import('../../../src/frame/realm')
  realm.cookie = 'SAPISID=test'
  const { getSabrSource, warmPlaybackResources } = await import('../../../src/frame/innertube')
  const trackedPlayerResponse = {
    ...playerResponse,
    playbackTracking: {
      videostatsPlaybackUrl: { baseUrl: 'https://s.youtube.com/api/stats/playback?docid=preview' },
      videostatsWatchtimeUrl: { baseUrl: 'https://s.youtube.com/api/stats/watchtime?docid=preview' },
    },
  }
  const homePage = new Response('<script>ytcfg.set({"PLAYER_JS_URL":"/s/player/abc12345/base.js"});window.ytAtN({\'R\':\'{}\'});</script>')
  respond = (url) => url === 'https://www.youtube.com/embed/' ? homePage : page(trackedPlayerResponse)

  warmPlaybackResources()
  await vi.waitFor(() => expect(fetched.some(({ url }) => url === 'https://www.youtube.com/embed/')).toBe(true))
  fetched.length = 0

  playerExecute.mockResolvedValueOnce({ data: trackedPlayerResponse })
  const fast = await getSabrSource(VIDEO, undefined, 'preview')
  fast.registerPlayback?.()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(fast.streamingUrl).toMatch(/^https:\/\/rr1\.googlevideo\.com\/videoplayback\?id=1&/)
  expect(fast.streamingUrl).toContain('decipher=page_player')
  expect(fast.streamingUrl).not.toContain('decipher=iframe_api')
  expect(innertubeCreateCalls.filter((call) => call.retrieve_player === true)).toEqual([])
  expect(fetched.filter(({ url }) => url.includes('/watch'))).toEqual([])
  expect(fetched.filter(({ url }) => url.includes('/api/stats/'))).toEqual([])
  expect(playerExecute).toHaveBeenCalledWith('/player', {
    videoId: VIDEO,
    racyCheckOk: true,
    contentCheckOk: true,
    playbackContext: { contentPlaybackContext: { signatureTimestamp: 20774 } },
  })
  expect('params' in (playerExecute.mock.calls[0]![1] as Record<string, unknown>)).toBe(false)

  playerExecute.mockResolvedValueOnce({ data: { playabilityStatus: { status: 'UNPLAYABLE' } } })
  const fallback = await getSabrSource(VIDEO, undefined, 'preview')
  fallback.registerPlayback?.()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(fallback.streamingUrl).toMatch(/^https:\/\/rr1\.googlevideo\.com\/videoplayback\?id=1&/)
  expect(fetched.filter(({ url }) => url.includes('/watch'))).toEqual([{ url: plain, visitor: null }])
  expect(fetched.filter(({ url }) => url.includes('/api/stats/'))).toEqual([])
})

it('preserves preview manifest trimming and skips playback stats when card params fall back to plain /watch', async () => {
  vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
  const vodResponse = {
    playabilityStatus: { status: 'OK' },
    videoDetails: { videoId: 'vod-fallback', title: 'VOD', lengthSeconds: '120', isLive: false },
    streamingData: {
      serverAbrStreamingUrl: 'https://rr1.googlevideo.com/videoplayback?id=2',
      adaptiveFormats: [
        { itag: 396, mimeType: 'video/mp4; codecs="av01.0.01M.08"', bitrate: 200_000, width: 640, height: 360, qualityLabel: '360p', approxDurationMs: '120000', initRange: { start: '0', end: '700' }, indexRange: { start: '701', end: '1400' } },
        { itag: 399, mimeType: 'video/mp4; codecs="av01.0.08M.08"', bitrate: 2_000_000, width: 1920, height: 1080, qualityLabel: '1080p', approxDurationMs: '120000', initRange: { start: '0', end: '700' }, indexRange: { start: '701', end: '1400' } },
        { itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, audioQuality: 'AUDIO_QUALITY_MEDIUM', approxDurationMs: '120000', initRange: { start: '0', end: '265' }, indexRange: { start: '266', end: '900' } },
        { itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000, audioQuality: 'AUDIO_QUALITY_MEDIUM', approxDurationMs: '120000', initRange: { start: '0', end: '265' }, indexRange: { start: '266', end: '900' } },
      ],
    },
    playerConfig: { mediaCommonConfig: { mediaUstreamerRequestConfig: { videoPlaybackUstreamerConfig: 'config' } } },
    playbackTracking: {
      videostatsPlaybackUrl: { baseUrl: 'https://s.youtube.com/api/stats/playback?docid=vod-fallback' },
      videostatsWatchtimeUrl: { baseUrl: 'https://s.youtube.com/api/stats/watchtime?docid=vod-fallback' },
    },
  }
  respond = (url) => url.includes('&pp=')
    ? page({ playabilityStatus: { status: 'UNPLAYABLE' } })
    : page(vodResponse)
  const { getSabrSource } = await import('../../../src/frame/innertube')
  const preview = await getSabrSource('vod-fallback', PARAMS, 'preview', 360)
  preview.registerPlayback?.()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(preview.manifest).toContain('id="396"')
  expect(preview.manifest).not.toContain('id="399"')
  expect(fetched.filter(({ url }) => url.includes('/api/stats/'))).toEqual([])
})
