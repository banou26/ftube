import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { clearLastPlayer, PLAYER_ENDPOINT, readLastPlayer, writeLastPlayer } from '../../../src/engine/last-player'
import { NOT_IN_FTUBE, playbackRefusal } from '../../../src/frame/protocol'
import { streamed, watchPage } from './watch-page-fakes'

const state = vi.hoisted(() => ({
  extExposed: true,
  exposedByStart: false,
  hasLiveSession: false,
  // what was done about a refusal, in its order
  recovery: [] as ('another server' | 'new check')[],
  playerCreates: [] as string[],
  baseJsBody: undefined as string | undefined,
  baseJsFetchBarrier: undefined as (() => Promise<void>) | undefined,
  knownPlayer: undefined as { playerId: string, signatureTimestamp: number } | undefined,
  knownPlayerParts: undefined as ((id: string) => Promise<unknown>) | undefined,
  egressCalls: [] as { url: string, init: RequestInit }[],
  egressResponder: undefined as ((url: string, init: RequestInit) => Response | Promise<Response>) | undefined,
  fetchCalls: [] as { url: string, init?: RequestInit }[],
  fetchResponder: undefined as ((url: string, init?: RequestInit) => Response | Promise<Response>) | undefined,
  actionsCalls: [] as Array<[string, Record<string, unknown>]>,
  actionsResponder: undefined as ((endpoint: string, payload: Record<string, unknown>) => Promise<{ data: unknown }>) | undefined,
}))

vi.mock('../../../src/engine/platform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/engine/platform')>()
  return {
    ...actual,
    loadedLib: () => ({ isExtensionExposed: () => state.extExposed }) as never,
    startPlatform: async () => { state.extExposed ||= state.exposedByStart },
  }
})

// the early request leaves through a frame, which only a browser has
vi.mock('../../../src/frame/ask-frame', () => ({ askThroughFrame: (url: string, init: RequestInit) => fetch(url, init) }))

vi.mock('../../../src/frame/known-player', () => ({
  knownPlayer: () => state.knownPlayer,
  loadKnownPlayer: async (id: string) => state.knownPlayerParts?.(id),
}))

vi.mock('../../../src/frame/egress', () => ({
  egressFetch: vi.fn((url: string, init: RequestInit) => {
    state.egressCalls.push({ url, init })
    return Promise.resolve(state.egressResponder?.(url, init) ?? new Response(null))
  }),
  // the extension goes by none
  leaveServer: async () => {
    if (!state.extExposed) state.recovery.push('another server')
    return !state.extExposed
  },
}))

vi.mock('../../../src/frame/botguard', () => ({
  awaitWarmPoTokenSession: vi.fn(async () => true),
  clearStoredToken: vi.fn(),
  clearStoredTokens: vi.fn(),
  hasLivePoTokenSession: vi.fn(() => state.hasLiveSession),
  mintPoToken: vi.fn(async () => 'token'),
  recoverPoTokenSession: vi.fn(async () => { state.recovery.push('new check') }),
  resetPoTokenSession: vi.fn(async () => {}),
  warmPoTokenSession: vi.fn(),
}))

vi.mock('youtubei.js/web', async (importOriginal) => {
  const actual = await importOriginal<typeof import('youtubei.js/web')>()
  const makePlayer = (id: string) => ({
    player_id: id,
    signature_timestamp: 20788,
    decipher: async (url: string) => `${url}&player=${id}`,
  })
  const context = {
    client: { visitorData: 'visitor-catalog', clientVersion: '2.20260618.05.00', clientName: 'WEB', osName: 'X11', osVersion: '', userAgent: 'agent' },
  }
  return {
    ...actual,
    Innertube: {
      create: async () => ({
        session: { context, player: makePlayer('fallback_iframe') },
        actions: {
          session: {},
          execute: async (endpoint: string, payload: Record<string, unknown>) => {
            state.actionsCalls.push([endpoint, payload])
            if (state.actionsResponder) return state.actionsResponder(endpoint, payload)
            return { data: {} }
          },
        },
      }),
    },
    Player: {
      create: async (_cache: unknown, fetchFn: ((input: string) => Promise<Response>) | undefined, _token: unknown, id = 'fallback_iframe') => {
        state.playerCreates.push(id)
        if (state.baseJsBody !== undefined && typeof fetchFn === 'function') {
          await fetchFn(`https://www.youtube.com/s/player/${id}/player_es6_tcl.vflset/en_US/base.js`)
        }
        if (state.baseJsFetchBarrier) await state.baseJsFetchBarrier()
        return makePlayer(id)
      },
    },
  }
})

const VIDEO = '01HtjRF8I7E'
const SECOND_VIDEO = 'dQw4w9WgXcQ'
const PLAYER_ID = '05692067'
// how YouTube names its player to any site
const iframeApi = () => new Response(String.raw`var scriptUrl = 'https:\/\/www.youtube.com\/s\/player\/${PLAYER_ID}\/www-widgetapi.vflset\/www-widgetapi.js';`)

const okPlayerPayload = (videoId = VIDEO) => ({
  playabilityStatus: { status: 'OK' },
  videoDetails: { videoId, title: 'Fast Video', lengthSeconds: '120', isLive: false },
  streamingData: {
    serverAbrStreamingUrl: `https://rr1.googlevideo.com/videoplayback?v=${videoId}`,
    adaptiveFormats: [
      { itag: 399, mimeType: 'video/mp4; codecs="av01.0.08M.08"', bitrate: 2_000_000, width: 1_920, height: 1_080, qualityLabel: '1080p', approxDurationMs: '120000', initRange: { start: '0', end: '700' }, indexRange: { start: '701', end: '1400' } },
      { itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, audioQuality: 'AUDIO_QUALITY_MEDIUM', approxDurationMs: '120000', initRange: { start: '0', end: '265' }, indexRange: { start: '266', end: '900' } },
    ],
  },
  playerConfig: { mediaCommonConfig: { mediaUstreamerRequestConfig: { videoPlaybackUstreamerConfig: 'config' } } },
  endscreen: {
    endscreenRenderer: {
      elements: [
        {
          endscreenElementRenderer: {
            style: 'VIDEO',
            left: 0.1,
            top: 0.1,
            width: 0.2,
            aspectRatio: 1.77,
            startMs: '1000',
            endMs: '5000',
            title: { simpleText: 'Next Video' },
            endpoint: { watchEndpoint: { videoId: 'end-1' } },
          },
        },
      ],
    },
  },
})

const okWatchHtml = (
  videoId = VIDEO,
  withPlayerJs: boolean | { playerJsUrl?: string, sts?: number, payload?: Record<string, unknown> } = true,
) => {
  const options = typeof withPlayerJs === 'boolean'
    ? (withPlayerJs ? { playerJsUrl: `\\/s\\/player\\/${PLAYER_ID}\\/player_ias.vflset\\/en_US\\/base.js` } : {})
    : withPlayerJs
  let html = watchPage(options.playerJsUrl ? { playerJsUrl: options.playerJsUrl } : {})
  // behind the player's address, as on YouTube's own page
  if (options.sts !== undefined) html = html.replace('});</script>', `,"STS":${options.sts}});</script>`)
  return html.replace(
    /var ytInitialPlayerResponse = \{[^;]*\};/,
    `var ytInitialPlayerResponse = ${JSON.stringify(options.payload ?? okPlayerPayload(videoId))};`,
  )
}

const createStorage = () => {
  const store = new Map<string, string>()
  return {
    store,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  }
}

const wireDirectRealmFetch = async () => {
  const { realm } = await import('../../../src/frame/realm')
  const { createCatalogLane, createYoutubeFetch } = await import('../../../src/frame/lanes')
  const catalog = createCatalogLane({
    extFetch: async (url, req) => {
      const response = await fetch(url, {
        method: req.method,
        headers: req.headers,
        body: req.body ?? undefined,
      })
      return {
        status: response.status,
        statusText: response.statusText,
        headers: [...response.headers] as [string, string][],
        body: response.body,
      }
    },
    relayFetch: async () => ({ status: 500, statusText: '', headers: [], body: null }),
  })
  realm.fetch = createYoutubeFetch({
    signedIn: false,
    direct: (input, init) => fetch(input, init),
    catalog,
    session: async () => { throw new Error('unexpected session lane') },
    media: async () => new Response(null),
    report: () => {},
  })
}

describe('fast signed-out /youtubei/v1/player open and warm-reload prefetch', () => {
  let storage: ReturnType<typeof createStorage>

  beforeEach(() => {
    vi.resetModules()
    // a player is good for three weeks from its own day
    vi.setSystemTime(new Date('2026-12-05'))
    state.extExposed = true
    state.exposedByStart = false
    state.hasLiveSession = false
    state.recovery = []
    state.playerCreates = []
    state.baseJsBody = undefined
    state.baseJsFetchBarrier = undefined
    state.knownPlayer = undefined
    state.knownPlayerParts = undefined
    state.egressCalls = []
    state.egressResponder = undefined
    state.fetchCalls = []
    state.fetchResponder = undefined
    state.actionsCalls = []
    state.actionsResponder = undefined
    storage = createStorage()
    vi.stubGlobal('localStorage', storage)
    vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      state.fetchCalls.push({ url, init })
      if (state.fetchResponder) return state.fetchResponder(url, init)
      if (url === PLAYER_ENDPOINT) {
        return new Response(JSON.stringify(okPlayerPayload(VIDEO)), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(okWatchHtml(VIDEO))
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it.each(['LOGIN_REQUIRED', undefined])('distinguishes an explicit player status from a missing result (%s)', async (status) => {
    await wireDirectRealmFetch()
    const { getSabrSource } = await import('../../../src/frame/innertube')
    const payload = { playabilityStatus: { status, reason: 'Sign in to watch this video' } }
    state.fetchResponder = () => new Response(okWatchHtml(VIDEO, { payload }))
    const failure = await getSabrSource(VIDEO).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    if (status) {
      expect(playbackRefusal(failure)).toMatchObject({ status, title: payload.playabilityStatus.reason, final: false })
    } else {
      expect(playbackRefusal(failure)).toBeUndefined()
    }
    expect(state.fetchCalls.some(call => call.url.includes('/videoplayback'))).toBe(false)
  })

  it.each(['direct', 'prefetched', 'watch page'])('keeps a sign-in requirement confirmed by the watch page (%s)', async path => {
    await wireDirectRealmFetch()
    if (path !== 'watch page') writeLastPlayer(PLAYER_ID, 20788, true)
    const { getSabrSource, prefetchInitialPlayerResponse } = await import('../../../src/frame/innertube')
    const payload = { playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' } }
    state.fetchResponder = url => url === PLAYER_ENDPOINT
      ? Response.json(payload)
      : new Response(okWatchHtml(VIDEO, { payload }))
    if (path === 'prefetched') await prefetchInitialPlayerResponse(VIDEO, undefined, false, { fastOnly: true })
    const failure = await getSabrSource(VIDEO).catch((error: unknown) => error)
    expect(playbackRefusal(failure)).toMatchObject({
      status: 'LOGIN_REQUIRED', title: payload.playabilityStatus.reason, signIn: true, manualRetry: true, final: false,
    })
    expect(state.fetchCalls.filter(c => c.url === PLAYER_ENDPOINT)).toHaveLength(path === 'watch page' ? 0 : 1)
    expect(state.fetchCalls.filter(c => c.url.includes('/watch'))).toHaveLength(1)
    expect(state.recovery).toEqual([])

    // On a later open the answer can change. No old refusal should survive in either prefetch cache.
    state.fetchResponder = url => url === PLAYER_ENDPOINT ? Response.json(okPlayerPayload()) : new Response(okWatchHtml())
    expect((await getSabrSource(VIDEO)).videoId).toBe(VIDEO)
  })

  it.each(['extension', 'This computer', 'prefetched'])('uses the same video when its public watch page explicitly allows playback (%s)', async path => {
    state.extExposed = path !== 'This computer'
    writeLastPlayer(PLAYER_ID, 20788, state.extExposed)
    const { getSabrSource, prefetchInitialPlayerResponse } = await import('../../../src/frame/innertube')
    const { toResponse } = await import('../../../src/frame/lanes')
    const answer = (text: string) => toResponse({ status: 200, statusText: 'OK', headers: [], body: new Response(text).body, fromDevice: state.extExposed ? undefined : true })
    const quick = () => answer(JSON.stringify({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to watch' } }))
    state.egressResponder = quick
    state.fetchResponder = url => url === PLAYER_ENDPOINT ? quick() : answer(okWatchHtml(VIDEO))
    if (path === 'prefetched') await prefetchInitialPlayerResponse(VIDEO, undefined, false, { fastOnly: true })
    const source = await getSabrSource(VIDEO)
    expect(source.videoId).toBe(VIDEO)
    expect(source.startupLogin).toMatchObject({ status: 'LOGIN_REQUIRED', manualRetry: true, signIn: true })
    expect(state.fetchCalls.filter(c => c.url.includes('/watch'))).toHaveLength(1)
    expect([...state.fetchCalls, ...state.egressCalls].filter(c => c.url === PLAYER_ENDPOINT)).toHaveLength(1)
    expect(state.recovery).toEqual([])
  })

  it('keeps the device prompt when the extension hands the watch page to a named server', async () => {
    writeLastPlayer(PLAYER_ID, 20788, true)
    const { getSabrSource } = await import('../../../src/frame/innertube')
    const { toResponse } = await import('../../../src/frame/lanes')
    state.fetchResponder = url => url === PLAYER_ENDPOINT
      ? Response.json({ playabilityStatus: { status: 'LOGIN_REQUIRED' } })
      : toResponse({ status: 200, statusText: 'OK', headers: [], body: new Response(okWatchHtml()).body, fromDevice: false })
    const outcome = await getSabrSource(VIDEO).then(() => undefined, playbackRefusal)
    expect(outcome).toMatchObject({ status: 'LOGIN_REQUIRED', manualRetry: true })
    expect(state.fetchCalls.filter(call => call.url.includes('/watch'))).toHaveLength(1)
    expect(state.recovery).toEqual([])
  })

  it('stops a stalled watch page and shows the sign-in request without restarting', async () => {
    writeLastPlayer(PLAYER_ID, 20788, true)
    const { getSabrSource } = await import('../../../src/frame/innertube')
    const cancelled = vi.fn()
    const started = Promise.withResolvers<void>()
    state.fetchResponder = url => {
      if (url === PLAYER_ENDPOINT) return Response.json({ playabilityStatus: { status: 'LOGIN_REQUIRED' } })
      if (!url.includes('/watch')) return iframeApi()
      started.resolve()
      return new Response(new ReadableStream({ cancel: cancelled }))
    }
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    const result = vi.fn()
    void getSabrSource(VIDEO).then(() => undefined, playbackRefusal).then(result)
    await started.promise
    expect(state.fetchCalls.filter(call => call.url === PLAYER_ENDPOINT)).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(11_999)
    expect(result).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(result).toHaveBeenCalledWith(expect.objectContaining({ status: 'LOGIN_REQUIRED', manualRetry: true }))
    expect(cancelled).toHaveBeenCalledOnce()
    expect(state.fetchCalls.filter(call => call.url.includes('/watch'))).toHaveLength(1)
  })

  it.each(['download', 'refresh'] as const)('does not check a public page for a %s after a sign-in request', async purpose => {
    writeLastPlayer(PLAYER_ID, 20788, true)
    const { getSabrSource } = await import('../../../src/frame/innertube')
    state.fetchResponder = () => Response.json({ playabilityStatus: { status: 'LOGIN_REQUIRED' } })
    const error = await getSabrSource(VIDEO, undefined, purpose).catch((e: unknown) => e)
    expect(playbackRefusal(error)?.manualRetry).toBe(true)
    expect(state.fetchCalls.some(call => call.url.includes('/watch'))).toBe(false)
  })

  it.each(['private', 'age', 'wrong video', 'no page', 'no media', 'members only'])('does not start from an unconfirmed page (%s)', async kind => {
    writeLastPlayer(PLAYER_ID, 20788, true)
    const { getSabrSource } = await import('../../../src/frame/innertube')
    const reply = { status: 'LOGIN_REQUIRED', reason: 'Sign in to watch' }
    if (kind === 'private') reply.reason = 'Private video'
    if (kind === 'age') Object.assign(reply, { desktopLegacyAgeGateReason: 1 })
    state.fetchResponder = url => {
      if (url === PLAYER_ENDPOINT) return Response.json({ playabilityStatus: reply })
      if (kind === 'no page') return new Response(null, { status: 403 })
      const payload = kind === 'members only' ? { playabilityStatus: { status: 'UNPLAYABLE', reason: 'Members only' } }
        : kind === 'no media' ? { playabilityStatus: { status: 'OK' }, videoDetails: { videoId: VIDEO } }
          : okPlayerPayload(kind === 'wrong video' ? SECOND_VIDEO : VIDEO)
      return new Response(okWatchHtml(VIDEO, { payload }))
    }
    const error = await getSabrSource(VIDEO).catch((e: unknown) => e)
    const refusal = playbackRefusal(error)
    const restricted = kind === 'private' || kind === 'age'
    expect(state.fetchCalls.filter(call => call.url.includes('/watch'))).toHaveLength(restricted ? 0 : 1)
    expect(refusal?.final).toBe(restricted || kind === 'members only')
    if (kind === 'members only') expect(refusal?.title).toBe('Members only')
    expect(state.recovery).toEqual([])
  })

  it.each(['player', 'prefetch', 'watch page', 'status'])('keeps a sign-in request over This computer without the extension (%s)', async path => {
    state.extExposed = false
    const { toResponse } = await import('../../../src/frame/lanes')
    const { askRefusal, getSabrSource, prefetchInitialPlayerResponse } = await import('../../../src/frame/innertube')
    const login = { playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to watch this video' } }
    const here = (body: string) => toResponse({ status: 200, statusText: 'OK', headers: [], body: new Response(body).body, fromDevice: true })
    if (path !== 'watch page') writeLastPlayer(PLAYER_ID, 20788, false)
    state.egressResponder = () => path === 'watch page' ? Response.json(okPlayerPayload()) : here(JSON.stringify(login))
    state.fetchResponder = url => url.includes('/watch')
      ? here(okWatchHtml(VIDEO, { payload: login }))
      : iframeApi()
    if (path === 'prefetch') await prefetchInitialPlayerResponse(VIDEO, undefined, false, { fastOnly: true })
    const refusal = path === 'status' ? await askRefusal(VIDEO) : await getSabrSource(VIDEO).then(() => undefined, playbackRefusal)
    expect(refusal).toMatchObject({ status: 'LOGIN_REQUIRED', signIn: true, manualRetry: true, final: false })
    expect(state.recovery).toEqual([])
    expect(state.fetchCalls.filter(c => c.url.includes('/watch'))).toHaveLength(path === 'status' ? 0 : 1)
    expect(state.egressCalls.filter(c => c.url.startsWith(PLAYER_ENDPOINT))).toHaveLength(path === 'watch page' ? 0 : 1)
  })

  it.each([
    { reason: 'Private video' },
    { reason: 'Sign in to confirm your age', desktopLegacyAgeGateReason: 1 },
  ])('keeps a final refusal on This computer ($reason)', async details => {
    state.extExposed = false
    const { toResponse } = await import('../../../src/frame/lanes')
    const { askRefusal } = await import('../../../src/frame/innertube')
    const body = Response.json({ playabilityStatus: { status: 'LOGIN_REQUIRED', ...details } }).body
    state.egressResponder = () => toResponse({ status: 200, statusText: 'OK', headers: [], body, fromDevice: true })
    const refusal = await askRefusal(VIDEO)
    expect(refusal?.final).toBe(true)
    expect(refusal?.manualRetry).toBeUndefined()
  })

  it('uses /watch on cold load, persists LAST_PLAYER_KEY, then uses ad-free direct /player on SPA navs', async () => {
    await wireDirectRealmFetch()
    const { getSabrSource } = await import('../../../src/frame/innertube')
    expect(readLastPlayer()).toBeUndefined()

    // Cold load goes via /watch HTML and records playerId + signatureTimestamp.
    const cold = await getSabrSource(VIDEO)
    expect(cold.streamingUrl).toContain(`player=${PLAYER_ID}`)
    expect(readLastPlayer()).toEqual({ playerId: PLAYER_ID, signatureTimestamp: 20788, directSafe: true })
    expect(state.playerCreates).toEqual([PLAYER_ID])
    expect(state.fetchCalls.filter((c) => c.url.includes('/watch'))).toHaveLength(1)
    expect(state.fetchCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(0)

    // Subsequent SPA nav without card playerParams takes direct /player without visitorData or params.
    state.fetchCalls.length = 0
    state.hasLiveSession = true
    state.fetchResponder = (url) => {
      if (url === PLAYER_ENDPOINT) {
        return new Response(JSON.stringify(okPlayerPayload(SECOND_VIDEO)), { status: 200 })
      }
      throw new Error(`unexpected watch read: ${url}`)
    }

    const spa = await getSabrSource(SECOND_VIDEO)
    expect(spa.videoId).toBe(SECOND_VIDEO)
    expect(spa.playerParams).toBeUndefined()
    expect(spa.endScreen).toEqual([expect.objectContaining({ kind: 'video', videoId: 'end-1', title: 'Next Video' })])
    expect(spa.streamingUrl).toContain(`player=${PLAYER_ID}`)
    expect(state.playerCreates).toEqual([PLAYER_ID])
    expect(state.fetchCalls.some((c) => c.url.includes('/watch'))).toBe(false)
    const playerReq = state.fetchCalls.find((c) => c.url === PLAYER_ENDPOINT)
    expect(playerReq).toBeDefined()
    expect(new Headers(playerReq!.init?.headers).get('x-goog-visitor-id')).toBeNull()
    expect(playerReq!.init?.credentials).toBe('omit')
    const sent = JSON.parse(playerReq!.init?.body as string) as Record<string, unknown> & {
      context: { client: { visitorData?: string, hl?: string } }
      playbackContext: { contentPlaybackContext: { signatureTimestamp: number } }
    }
    expect(sent.context.client.visitorData).toBeUndefined()
    expect(sent.context.client.hl).toBe('en')
    expect(sent.params).toBeUndefined()
    expect(sent.playbackContext.contentPlaybackContext.signatureTimestamp).toBe(20788)
  })

  it('reuses armEarlyPlayerPrefetch on warm reload, and warms BotGuard off critical path when needed', async () => {
    writeLastPlayer(PLAYER_ID, 20788, true)
    const { armEarlyPlayerPrefetch } = await import('../../../src/engine/platform')
    armEarlyPlayerPrefetch(VIDEO, 20788)

    expect(state.fetchCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(1)

    await wireDirectRealmFetch()
    const { getSabrSource } = await import('../../../src/frame/innertube')
    state.hasLiveSession = false
    const source = await getSabrSource(VIDEO)

    expect(source.streamingUrl).toContain(`player=${PLAYER_ID}`)
    expect(state.playerCreates).toEqual([PLAYER_ID])
    // Only the single armed /player request ran, no second /player or /watch playback read!
    expect(state.fetchCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(1)
    expect(state.fetchCalls.some((c) => c.url.includes('/watch'))).toBe(false)
    // Because hasLivePoTokenSession was false, background warmChallengePage hit a page of youtube.com for ytAtN.
    await vi.waitFor(() => {
      expect(state.fetchCalls.some((c) => c.url === 'https://www.youtube.com/embed/')).toBe(true)
    })

    // Once BotGuard already has a live session, a subsequent fast open triggers zero challenge HTML fetches.
    state.fetchCalls.length = 0
    state.hasLiveSession = true
    await getSabrSource(SECOND_VIDEO)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(state.fetchCalls.some((c) => c.url === 'https://www.youtube.com/embed/')).toBe(false)
  })

  it('takes that early answer too where the extension shows only once the platform is up, as in Firefox', async () => {
    state.extExposed = false
    state.exposedByStart = true
    writeLastPlayer(PLAYER_ID, 20788, true)
    const { armEarlyPlayerPrefetch } = await import('../../../src/engine/platform')
    armEarlyPlayerPrefetch(VIDEO, 20788)
    await wireDirectRealmFetch()
    const { getSabrSource } = await import('../../../src/frame/innertube')
    state.hasLiveSession = true
    expect((await getSabrSource(VIDEO)).streamingUrl).toContain(`player=${PLAYER_ID}`)
    expect(state.fetchCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(1)
    expect(state.egressCalls.some((c) => c.url === PLAYER_ENDPOINT)).toBe(false)
  })

  it('asks /player again through the extension when the early request got no answer, and reads no watch page', async () => {
    writeLastPlayer(PLAYER_ID, 20788, true)
    const { armEarlyPlayerPrefetch } = await import('../../../src/engine/platform')
    let refused = true
    state.fetchResponder = (url) => {
      if (url !== PLAYER_ENDPOINT) return new Response(okWatchHtml(VIDEO))
      if (!refused) return new Response(JSON.stringify(okPlayerPayload(VIDEO)), { status: 200 })
      refused = false
      throw new TypeError('Failed to fetch')
    }
    armEarlyPlayerPrefetch(VIDEO, 20788)
    const { getSabrSource } = await import('../../../src/frame/innertube')
    state.hasLiveSession = true
    expect((await getSabrSource(VIDEO)).streamingUrl).toContain(`player=${PLAYER_ID}`)
    expect(state.fetchCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(2)
    expect(state.fetchCalls.some((c) => c.url.includes('/watch'))).toBe(false)
  })

  it("opens the tunnels to YouTube's check with the first video, once, but neither with the extension nor while a slow line is busy", async () => {
    const tunnels = () => state.egressCalls.map(({ url }) => url).filter(url => url.endsWith('/generate_204'))
    await wireDirectRealmFetch()
    const { prefetchInitialPlayerResponse, warmPlaybackResources } = await import('../../../src/frame/innertube')
    const { freeLine, noteStart } = await import('../../../src/engine/slow-start')
    await prefetchInitialPlayerResponse(VIDEO)
    state.extExposed = false
    vi.stubGlobal('document', { documentElement: { dataset: {} } })
    noteStart(3_400)
    await prefetchInitialPlayerResponse(VIDEO, 'card-1')
    expect(tunnels()).toEqual([])
    // a list has the one that a video starts with opened ahead, and the check waits
    warmPlaybackResources()
    expect(tunnels()).toEqual(['https://www.youtube.com/generate_204'])
    state.extExposed = true
    warmPlaybackResources()
    expect(tunnels()).toHaveLength(1)
    state.extExposed = false
    state.egressCalls.length = 0

    freeLine()
    await prefetchInitialPlayerResponse(VIDEO, 'card-2')
    const open = tunnels()
    expect(open).toEqual(expect.arrayContaining(['https://www.google.com/generate_204', 'https://www.youtube.com/generate_204']))
    expect(open).toHaveLength(3)
    await prefetchInitialPlayerResponse(VIDEO, 'card-3')
    expect(tunnels()).toEqual(open)
  })

  it('routes /player over WebVPN egressFetch and discards direct armEarlyPlayerPrefetch when extension is not exposed', async () => {
    state.extExposed = false
    writeLastPlayer(PLAYER_ID, 20788, true)

    let earlyCancelled = false
    const { armEarlyPlayerPrefetch } = await import('../../../src/engine/platform')
    state.fetchResponder = (url) => url === PLAYER_ENDPOINT
      ? new Response(new ReadableStream({
          start(controller) { controller.enqueue(new TextEncoder().encode(JSON.stringify(okPlayerPayload(VIDEO)))) },
          cancel() { earlyCancelled = true },
        }), { status: 200 })
      : new Response(okWatchHtml(VIDEO))

    armEarlyPlayerPrefetch(VIDEO, 20788)
    state.egressResponder = (url) => url === PLAYER_ENDPOINT
      ? new Response(JSON.stringify(okPlayerPayload(VIDEO)), { status: 200 })
      : new Response(null)

    const { getSabrSource } = await import('../../../src/frame/innertube')
    state.hasLiveSession = true
    const source = await getSabrSource(VIDEO)

    expect(source.streamingUrl).toContain(`player=${PLAYER_ID}`)
    expect(state.egressCalls.some((c) => c.url === PLAYER_ENDPOINT)).toBe(true)
    const egressPlayer = state.egressCalls.find((c) => c.url === PLAYER_ENDPOINT)!
    expect((egressPlayer.init.headers as Record<string, string>)['x-goog-visitor-id']).toBeUndefined()
    await vi.waitFor(() => expect(earlyCancelled).toBe(true))
  })

  it('falls back to /watch when /player errors or refuses, clearLastPlayer runs, or forceWatchPage is set', async () => {
    state.extExposed = false
    const { getSabrSource } = await import('../../../src/frame/innertube')
    state.fetchResponder = () => new Response(okWatchHtml(VIDEO, false))

    // 1. HTTP 400 on /player clears stale hint and falls back to /watch.
    writeLastPlayer(PLAYER_ID, 20788, true)
    state.egressResponder = (url) => url === PLAYER_ENDPOINT ? new Response('bad request', { status: 400 }) : new Response(null)
    await getSabrSource(SECOND_VIDEO)
    expect(state.fetchCalls.filter((c) => c.url.includes(`/watch?v=${SECOND_VIDEO}`))).toHaveLength(1)
    expect(readLastPlayer()).toBeUndefined()

    // 2. HTTP 200 UNPLAYABLE keeps LAST_PLAYER_KEY and falls back to /watch.
    writeLastPlayer(PLAYER_ID, 20788, true)
    state.fetchCalls.length = 0
    state.fetchResponder = () => new Response(okWatchHtml(VIDEO, true))
    state.egressResponder = (url) => url === PLAYER_ENDPOINT
      ? new Response(JSON.stringify({ playabilityStatus: { status: 'UNPLAYABLE' } }), { status: 200 })
      : new Response(null)
    await getSabrSource(VIDEO)
    expect(readLastPlayer()).toBeDefined()
    expect(state.fetchCalls.filter((c) => c.url.includes(`/watch?v=${VIDEO}`))).toHaveLength(1)

    // 3. forceWatchPage = true bypasses fast /player completely even with memory + storage hint present.
    state.egressCalls.length = 0
    state.fetchCalls.length = 0
    state.egressResponder = (url) => url === PLAYER_ENDPOINT
      ? new Response(JSON.stringify(okPlayerPayload(VIDEO)), { status: 200 })
      : new Response(null)
    await getSabrSource(VIDEO, undefined, 'fresh')
    expect(state.egressCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(0)
    expect(state.fetchCalls.filter((c) => c.url.includes(`v=${VIDEO}`))).toHaveLength(1)

    // 4. clearLastPlayer() clears both disk and in-memory hint (used by playback.ts refreshSession).
    clearLastPlayer()
    state.egressCalls.length = 0
    state.fetchCalls.length = 0
    await getSabrSource(SECOND_VIDEO)
    expect(state.egressCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(0)
    expect(state.fetchCalls.filter((c) => c.url.includes(`v=${SECOND_VIDEO}`))).toHaveLength(1)
  })

  describe('with the player that FTube came with', () => {
    const SHIPPED = { playerId: '4c4e7363', signatureTimestamp: 20790 }
    const shipped = { player_id: SHIPPED.playerId, signature_timestamp: SHIPPED.signatureTimestamp, decipher: async (url: string) => `${url}&player=${SHIPPED.playerId}` }
    const askedFor = () => state.egressCalls.filter(({ url }) => url === PLAYER_ENDPOINT).map(({ init }) =>
      (JSON.parse(new TextDecoder().decode(init.body as ArrayBuffer)) as { playbackContext: { contentPlaybackContext: { signatureTimestamp: number } } }).playbackContext.contentPlaybackContext.signatureTimestamp)
    const pagesRead = () => state.fetchCalls.map(({ url }) => url).filter(url => url.startsWith('https://www.youtube.com/watch'))

    beforeEach(() => {
      state.extExposed = false
      state.knownPlayer = SHIPPED
      state.knownPlayerParts = async (id) => id === SHIPPED.playerId ? shipped : undefined
      state.egressResponder = url => url === PLAYER_ENDPOINT ? Response.json(okPlayerPayload(VIDEO)) : new Response(null)
    })

    it('asks for a first video while that player is on its way, and loads no other for the next', async () => {
      const { promise: parts, resolve: arrive } = Promise.withResolvers<unknown>()
      state.knownPlayerParts = () => parts
      const { getSabrSource } = await import('../../../src/frame/innertube')
      const source = getSabrSource(VIDEO)
      await vi.waitFor(() => expect(askedFor()).toEqual([SHIPPED.signatureTimestamp]))
      arrive(shipped)
      expect((await source).streamingUrl).toContain(`player=${SHIPPED.playerId}`)

      await vi.waitFor(() => expect(state.fetchCalls.map(({ url }) => url)).toContain('https://www.youtube.com/embed/'))
      expect((await getSabrSource(SECOND_VIDEO)).streamingUrl).toContain(`player=${SHIPPED.playerId}`)
      expect(pagesRead()).toEqual([])
      expect(state.playerCreates).toEqual([])
    })

    it('loads the whole of that player where YouTube does not give its parts', async () => {
      state.knownPlayerParts = async () => { throw new Error('no part') }
      const { getSabrSource } = await import('../../../src/frame/innertube')
      expect((await getSabrSource(VIDEO)).streamingUrl).toContain(`player=${SHIPPED.playerId}`)
      expect(state.playerCreates).toEqual([SHIPPED.playerId])
      expect(pagesRead()).toEqual([])
    })

    it('loads it again with the press where it did not come while the pointer rested on the card', async () => {
      state.knownPlayerParts = undefined
      state.baseJsFetchBarrier = async () => { throw new Error('the connection is gone') }
      const { getSabrSource, prefetchInitialPlayerResponse } = await import('../../../src/frame/innertube')
      expect(await prefetchInitialPlayerResponse(VIDEO, 'card', false, { fastOnly: true })).toBeDefined()
      await new Promise(resolve => setTimeout(resolve, 10))
      state.baseJsFetchBarrier = undefined
      expect((await getSabrSource(VIDEO, 'card')).streamingUrl).toContain(`player=${SHIPPED.playerId}`)
      expect(askedFor()).toEqual([SHIPPED.signatureTimestamp])
    })

    it('uses no answer that comes after YouTube refused its player for another video', async () => {
      const { promise: answer, resolve: arrive } = Promise.withResolvers<Response>()
      state.egressResponder = url => url === PLAYER_ENDPOINT ? answer : new Response(null)
      const { prefetchInitialPlayerResponse } = await import('../../../src/frame/innertube')
      const { clearLastPlayer: refuse } = await import('../../../src/engine/last-player')
      const pending = prefetchInitialPlayerResponse(VIDEO, 'card', false, { fastOnly: true })
      await vi.waitFor(() => expect(askedFor()).toHaveLength(1))
      refuse()
      arrive(Response.json(okPlayerPayload(VIDEO)))
      expect(await pending).toBeUndefined()
      expect(readLastPlayer()).toBeUndefined()
    })

    it('reads the page of the check at once for a video that waits for it, and not where the watch page brings it (APP-2504)', async () => {
      const { warmForLateStart } = await import('../../../src/frame/innertube')
      state.knownPlayer = undefined
      warmForLateStart()
      await new Promise(resolve => setTimeout(resolve, 10))
      expect(state.fetchCalls).toEqual([])
      state.knownPlayer = SHIPPED
      warmForLateStart()
      await vi.waitFor(() => expect(state.fetchCalls.map(({ url }) => url)).toEqual(['https://www.youtube.com/embed/']))
    })

    it("reads a page of YouTube's with the first video also while a check from before an engine restart still counts", async () => {
      state.hasLiveSession = true
      const { getSabrSource } = await import('../../../src/frame/innertube')
      await getSabrSource(VIDEO)
      await vi.waitFor(() => expect(state.fetchCalls.map(({ url }) => url)).toContain('https://www.youtube.com/embed/'))
    })

    it("takes the watch page's player once YouTube refused that one, also where it arrives only then", async () => {
      const { promise: parts, resolve: arrive } = Promise.withResolvers<unknown>()
      state.knownPlayerParts = async (id) => id === SHIPPED.playerId ? parts : undefined
      state.fetchResponder = () => new Response(okWatchHtml(VIDEO, true))
      state.egressResponder = url => new Response(null, { status: url === PLAYER_ENDPOINT ? 400 : 200 })
      const { getSabrSource } = await import('../../../src/frame/innertube')
      expect((await getSabrSource(VIDEO)).streamingUrl).toContain(`player=${PLAYER_ID}`)
      expect(askedFor()).toEqual([SHIPPED.signatureTimestamp])
      expect(pagesRead()).toHaveLength(1)
      arrive(shipped)
      await new Promise(resolve => setTimeout(resolve, 10))
      expect(readLastPlayer()).toMatchObject({ playerId: PLAYER_ID })
    })

    it.each([
      ['that player', SHIPPED, SHIPPED.playerId],
      ["YouTube's own once that one is too old", undefined, PLAYER_ID],
    ])('has %s ready while a visitor looks for a video', async (_, known, playerId) => {
      state.knownPlayer = known
      const { warmPlaybackResources } = await import('../../../src/frame/innertube')
      warmPlaybackResources()
      await vi.waitFor(() => expect(readLastPlayer()).toMatchObject({ playerId }))
      expect(state.playerCreates).toEqual(known ? [] : [PLAYER_ID])
    })

    it('leaves the page of the check for later while a slow line is busy with the video', async () => {
      const { getSabrSource } = await import('../../../src/frame/innertube')
      const { noteStart } = await import('../../../src/engine/slow-start')
      vi.stubGlobal('document', { documentElement: { dataset: {} } })
      noteStart(3_400)
      await getSabrSource(VIDEO)
      await new Promise(resolve => setTimeout(resolve, 10))
      expect(state.fetchCalls.map(({ url }) => url)).not.toContain('https://www.youtube.com/embed/')
    })

    it('asks with it when the pointer rests on a card', async () => {
      const { prefetchInitialPlayerResponse } = await import('../../../src/frame/innertube')
      expect(await prefetchInitialPlayerResponse(VIDEO, 'card', false, { fastOnly: true })).toBeDefined()
      expect(askedFor()).toEqual([SHIPPED.signatureTimestamp])
    })

    it("builds the player that this browser has at the engine's start, and loads none", async () => {
      const { initInnertube } = await import('../../../src/frame/innertube')
      initInnertube()
      await new Promise(resolve => setTimeout(resolve, 10))
      expect(readLastPlayer()).toBeUndefined()
      writeLastPlayer(PLAYER_ID, 20788, true)
      initInnertube()
      await vi.waitFor(() => expect(state.playerCreates).toEqual([PLAYER_ID]))
    })
  })

  it('starts a first video from /player when YouTube refuses its watch page, and the next one with no page at all (APP-2260)', async () => {
    state.extExposed = false
    // the relay holds a refused /iframe_api too, which only a request of its own gets past
    state.fetchResponder = (url, init) => url.endsWith('/iframe_api') && new Headers(init?.headers).has('x-fkn-nonce')
      ? iframeApi()
      : new Response(null, { status: 302, headers: { location: 'https://www.google.com/sorry/index' } })
    state.egressResponder = (url) => url === PLAYER_ENDPOINT ? Response.json(okPlayerPayload(VIDEO)) : new Response(null)
    const { getSabrSource } = await import('../../../src/frame/innertube')
    const source = await getSabrSource(VIDEO)
    expect(source.streamingUrl).toContain(`player=${PLAYER_ID}`)
    // youtubei.js would search the whole program on the page to learn its id
    expect(state.playerCreates).toEqual([PLAYER_ID])
    const asked = state.egressCalls.find(({ url }) => url === PLAYER_ENDPOINT)!.init.body as ArrayBuffer
    expect(JSON.parse(new TextDecoder().decode(asked))).toMatchObject({ videoId: VIDEO, playbackContext: { contentPlaybackContext: { signatureTimestamp: 20788 } } })

    state.fetchCalls.length = 0
    state.hasLiveSession = true
    expect((await getSabrSource(SECOND_VIDEO)).streamingUrl).toContain(`player=${PLAYER_ID}`)
    expect(state.fetchCalls).toEqual([])
  })

  it('says when a stream that has not begun does from /player alone, signed in too', async () => {
    writeLastPlayer(PLAYER_ID, 20788, true)
    state.extExposed = false
    const coming = {
      playabilityStatus: {
        status: 'LIVE_STREAM_OFFLINE',
        reason: 'This live event will begin in 2 days.',
        liveStreamability: { liveStreamabilityRenderer: { offlineSlate: { liveStreamOfflineSlateRenderer: { mainText: { runs: [{ text: 'Live in ' }, { text: '2 days' }] } } } } },
      },
    }
    state.egressResponder = () => Response.json(coming)
    state.actionsResponder = async () => ({ data: coming })
    const { getSabrSource } = await import('../../../src/frame/innertube')
    const { realm } = await import('../../../src/frame/realm')
    for (const cookie of [undefined, 'SAPISID=signed-in']) {
      realm.cookie = cookie
      const failure = await getSabrSource(VIDEO).catch((error: unknown) => error)
      expect(playbackRefusal(failure)).toMatchObject({ status: 'LIVE_STREAM_OFFLINE', title: 'Live in 2 days' })
    }
    expect(state.egressCalls.filter(({ url }) => url === PLAYER_ENDPOINT)).toHaveLength(1)
    expect(state.actionsCalls).toHaveLength(1)
    expect(state.fetchCalls.filter(({ url }) => url.includes('/watch'))).toEqual([])
  })

  it('asks for the reason alone where a video is not opened, the way the video would come', async () => {
    writeLastPlayer(PLAYER_ID, 20788, true)
    state.extExposed = false
    const answers = [
      { playabilityStatus: { status: 'UNPLAYABLE', reason: 'This live stream recording is not available.' } },
      { playabilityStatus: { status: 'OK' } },
      { error: { code: 429 } },
    ]
    state.egressResponder = () => Response.json(answers.shift())
    const { askRefusal } = await import('../../../src/frame/innertube')
    expect(await askRefusal(VIDEO)).toMatchObject({ title: 'This live stream recording is not available.', final: true })
    expect(await askRefusal(VIDEO)).toBeUndefined()
    // neither that it plays nor that it does not
    await expect(askRefusal(VIDEO)).rejects.toThrow('missing its playback status')
    expect(state.egressCalls.map(({ url }) => url)).toEqual(Array(3).fill(`${PLAYER_ENDPOINT}&$fields=playabilityStatus`))
    expect(state.fetchCalls).toEqual([])

    const { realm } = await import('../../../src/frame/realm')
    realm.cookie = 'SAPISID=signed-in'
    state.actionsResponder = async () => ({ data: { playabilityStatus: { status: 'ERROR', reason: 'This video is unavailable' } } })
    expect(await askRefusal(VIDEO)).toMatchObject({ title: 'This video is unavailable', final: true })
    expect(state.actionsCalls).toMatchObject([['/player', { videoId: VIDEO, playbackContext: { contentPlaybackContext: { signatureTimestamp: 20788 } } }]])
    expect(state.egressCalls).toHaveLength(3)
  })

  it('reads YouTube\'s own length of a video beside the one of its stream', async () => {
    writeLastPlayer(PLAYER_ID, 20788, true)
    const microformat = { playerMicroformatRenderer: { lengthSeconds: '121' } }
    const { getSabrSource } = await import('../../../src/frame/innertube')
    state.fetchResponder = () => Response.json({ ...okPlayerPayload(VIDEO), microformat })
    expect(await getSabrSource(VIDEO)).toMatchObject({ durationMs: 120_000, lengthSeconds: 121 })
    state.fetchResponder = () => Response.json(okPlayerPayload(SECOND_VIDEO))
    expect((await getSabrSource(SECOND_VIDEO)).lengthSeconds).toBeUndefined()
  })

  it.each([[302, true], [404, false]])('keeps the watch page\'s own error (%i) when /player gives nothing that plays either (APP-2260)', async (status, asks) => {
    state.extExposed = false
    state.fetchResponder = (url) => url.includes('/watch') ? new Response(null, { status }) : iframeApi()
    state.egressResponder = () => Response.json({ playabilityStatus: { status: 'LOGIN_REQUIRED' } })
    const { getSabrSource } = await import('../../../src/frame/innertube')
    await expect(getSabrSource(VIDEO)).rejects.toThrow(`youtube: the watch page returned ${status}`)
    // a video that does not exist needs no second question
    expect(state.egressCalls.some(({ url }) => url === PLAYER_ENDPOINT)).toBe(asks)
  })

  describe('YouTube that refuses one of FKN\'s servers (APP-2508)', () => {
    const botCheck = { playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you\u2019re not a bot' } }
    const byAnother = () => state.recovery.includes('another server')

    it('waits for the viewer when both the page and the final status require sign-in', async () => {
      state.extExposed = false
      state.fetchResponder = url => url.includes('/watch') ? new Response(okWatchHtml(VIDEO, { payload: botCheck })) : iframeApi()
      state.egressResponder = () => Response.json(botCheck)
      const { getSabrSource } = await import('../../../src/frame/innertube')
      const answer = await getSabrSource(VIDEO).then(() => undefined, playbackRefusal)
      expect(answer).toMatchObject({
        status: 'LOGIN_REQUIRED', title: botCheck.playabilityStatus.reason, manualRetry: true, signIn: true, final: false,
      })
      state.fetchResponder = () => new Response(okWatchHtml(VIDEO))
      state.egressResponder = () => Response.json(okPlayerPayload(VIDEO))
      expect((await getSabrSource(VIDEO)).videoId).toBe(VIDEO)
    })

    it('keeps an age restriction from the status check even if the page gave a general sign-in prompt', async () => {
      state.extExposed = false
      state.fetchResponder = url => url.includes('/watch') ? new Response(okWatchHtml(VIDEO, { payload: botCheck })) : iframeApi()
      state.egressResponder = () => Response.json({
        playabilityStatus: { status: 'LOGIN_REQUIRED', desktopLegacyAgeGateReason: 1, reason: 'Sign in to confirm your age' },
      })
      const { getSabrSource } = await import('../../../src/frame/innertube')
      const answer = await getSabrSource(VIDEO).then(() => undefined, playbackRefusal)
      expect(answer).toMatchObject({ title: 'Sign in to confirm your age', final: true })
      expect(answer?.manualRetry).toBeUndefined()
    })

    it('keeps automatic recovery when the last status cannot confirm the sign-in prompt', async () => {
      state.extExposed = false
      state.fetchResponder = url => url.includes('/watch') ? new Response(okWatchHtml(VIDEO, { payload: botCheck })) : iframeApi()
      state.egressResponder = url => Response.json(url.includes('$fields=playabilityStatus') ? {} : botCheck)
      const { getSabrSource } = await import('../../../src/frame/innertube')
      const answer = await getSabrSource(VIDEO).then(() => undefined, playbackRefusal)
      expect(answer).toMatchObject({ status: 'LOGIN_REQUIRED', final: false })
      expect(answer?.manualRetry).toBeUndefined()
    })

    it.each([
      ['its page sends elsewhere', () => new Response(null, { status: 302 })],
      ['its page wants a sign-in', () => new Response(okWatchHtml(VIDEO, { payload: botCheck }))],
    ])('starts the video by another where %s and /player wants a sign-in', async (_case, page) => {
      state.extExposed = false
      state.fetchResponder = (url) => url.includes('/watch') ? page() : iframeApi()
      state.egressResponder = () => Response.json(byAnother() ? okPlayerPayload(VIDEO) : botCheck)
      const { getSabrSource } = await import('../../../src/frame/innertube')
      expect((await getSabrSource(VIDEO)).streamingUrl).toContain(`player=${PLAYER_ID}`)
      expect(state.recovery).toEqual(['another server'])
    })

    it('stays with it while /player starts the video', async () => {
      state.extExposed = false
      state.fetchResponder = (url) => url.includes('/watch') ? new Response(okWatchHtml(VIDEO, { payload: botCheck })) : iframeApi()
      state.egressResponder = () => Response.json(okPlayerPayload(VIDEO))
      const { getSabrSource } = await import('../../../src/frame/innertube')
      expect((await getSabrSource(VIDEO)).streamingUrl).toContain(`player=${PLAYER_ID}`)
      expect(state.recovery).toEqual([])
    })

    it('asks no other for somebody signed in, whom YouTube knows', async () => {
      state.extExposed = false
      const { realm } = await import('../../../src/frame/realm')
      realm.cookie = 'SAPISID=signed-in'
      state.fetchResponder = (url) => url.includes('/watch') ? new Response(null, { status: 302 }) : iframeApi()
      state.actionsResponder = async () => ({ data: botCheck })
      const { getSabrSource } = await import('../../../src/frame/innertube')
      await expect(getSabrSource(VIDEO)).rejects.toThrow('youtube: the watch page returned 302')
      expect(state.recovery).toEqual([])
    })

    it('has a stream that was refused twice come by another, which is there before the new check', async () => {
      state.extExposed = false
      state.fetchResponder = () => new Response(okWatchHtml(VIDEO))
      const { getSabrSource } = await import('../../../src/frame/innertube')
      const source = await getSabrSource(VIDEO)
      expect(state.recovery).toEqual([])
      await source.recoverMint()
      expect(state.recovery).toEqual(['another server', 'new check'])
    })
  })

  it('says why a video does not play when YouTube refuses its watch page, and /player has the last word (APP-2449)', async () => {
    state.extExposed = false
    state.fetchResponder = (url) => new Response(null, { status: url.includes('/watch') ? 302 : 200 })
    const errorScreen = { playerErrorMessageRenderer: { subreason: { simpleText: 'This video has been removed by the uploader' } } }
    state.egressResponder = () => Response.json({ playabilityStatus: { status: 'UNPLAYABLE', reason: 'Video unavailable', errorScreen } })
    const { getSabrSource } = await import('../../../src/frame/innertube')
    const failure = await getSabrSource(VIDEO).catch((error: unknown) => error)
    expect(playbackRefusal(failure)).toMatchObject({
      title: 'Video unavailable', description: 'This video has been removed by the uploader', final: true,
    })
  })

  describe('a video that YouTube refuses for where FKN\'s server is', () => {
    const refused = (title: string, content: string) => ({
      playabilityStatus: {
        status: 'UNPLAYABLE',
        reason: title,
        errorScreen: { playerInterstitialRenderer: { content: { interstitialViewModel: { title: { content: title }, description: { content } } } } },
      },
    })
    const COUNTRY = 'The uploader has not made this video available in your country'
    const country = refused('Video unavailable', COUNTRY)
    const vpn = refused('Unavailable with a VPN or proxy', 'This channel doesn\'t make regionally-restricted content available when a VPN or proxy is turned on.')
    const botCheck = { playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you\u2019re not a bot' } }
    const ours = { status: 'UNPLAYABLE', title: NOT_IN_FTUBE, final: true }
    const asked = () => state.fetchCalls.filter(({ url }) => url.startsWith(PLAYER_ENDPOINT))

    const refusals = async (atFkn: unknown) => {
      writeLastPlayer(PLAYER_ID, 20788, true)
      state.egressResponder = () => Response.json(atFkn)
      state.actionsResponder = async () => ({ data: atFkn })
      const { askRefusal, getSabrSource } = await import('../../../src/frame/innertube')
      return [playbackRefusal(await getSabrSource(VIDEO).catch((error: unknown) => error)), await askRefusal(VIDEO)]
    }

    it.each([
      ['it plays here', country, () => Response.json({ playabilityStatus: { status: 'OK' } }), ours],
      ['it plays here, and the address there is taken for a VPN\'s', vpn, () => Response.json({ playabilityStatus: { status: 'OK' } }), ours],
      ['this browser is asked for a sign-in', country, () => Response.json(botCheck), ours],
      ['this browser gets nearly no video', country, () => Response.json(refused('Video unavailable', 'This content isn\u2019t available.')), ours],
      ['this browser gets no answer', country, () => { throw new TypeError('Failed to fetch') }, ours],
      ['it does not play here either', country, () => Response.json(country), { title: 'Video unavailable', description: COUNTRY, final: true }],
    ])('says so where %s, and reads no watch page', async (_case, atFkn, here, says) => {
      state.extExposed = false
      state.fetchResponder = (url) => url.startsWith(PLAYER_ENDPOINT) ? here() : new Response(okWatchHtml(VIDEO))
      expect(await refusals(atFkn)).toEqual([expect.objectContaining(says), expect.objectContaining(says)])
      expect(asked().map(({ url }) => url)).toEqual(Array(2).fill(`${PLAYER_ENDPOINT}&$fields=playabilityStatus`))
      expect(asked().map(({ init }) => JSON.parse(init!.body as string))).toMatchObject(Array(2).fill({ videoId: VIDEO }))
      expect(state.fetchCalls.filter(({ url }) => url.includes('/watch'))).toEqual([])
    })

    it('keeps YouTube\'s words with the extension, which asks from here, and asks nothing more', async () => {
      state.fetchResponder = (url) => Response.json(url.startsWith(PLAYER_ENDPOINT) ? country : {})
      expect(await refusals(country)).toMatchObject([{ description: COUNTRY }, { description: COUNTRY }])
      expect(asked().map(({ url }) => url)).toEqual([PLAYER_ENDPOINT])
    })

    it('asks this browser nothing while YouTube leaves its requests without an answer', async () => {
      state.extExposed = false
      localStorage.setItem('yt-client:direct-skip-until', String(Date.now() + 60_000))
      expect(await refusals(country)).toMatchObject([ours, ours])
      expect(asked()).toEqual([])
    })

    it.each([[false, undefined], [true, undefined], [true, 'browser']])('asks this browser nothing for an account (extension: %s, session: %s)', async (extension, source) => {
      state.extExposed = extension
      if (source) localStorage.setItem('yt-client:auth-source', source)
      const { realm } = await import('../../../src/frame/realm')
      realm.cookie = 'SAPISID=signed-in'
      // the browser's own session is asked from here, FKN's from its server also with the extension
      const says = source ? { description: COUNTRY } : ours
      expect(await refusals(country)).toMatchObject([says, says])
      expect(asked()).toEqual([])
    })
  })

  it('asks /player without visitorData or params for a clicked card, and GET /watch with its pp and X-Goog-Visitor-Id where no player is at hand', async () => {
    await wireDirectRealmFetch()
    const { prefetchInitialPlayerResponse, getSabrSource } = await import('../../../src/frame/innertube')

    // Cold card click without a cached player hint reads GET /watch?v=...&pp=... with X-Goog-Visitor-Id.
    state.fetchResponder = () => new Response(okWatchHtml(VIDEO, false))
    await prefetchInitialPlayerResponse(VIDEO, 'card-pp-token')
    const coldCard = await getSabrSource(VIDEO, 'card-pp-token')
    expect(coldCard.playerParams).toBe('card-pp-token')
    expect(state.fetchCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(0)
    const cardWatch = state.fetchCalls.filter((c) => c.url.includes(`v=${VIDEO}&pp=card-pp-token`))
    expect(cardWatch).toHaveLength(1)
    const headers = cardWatch[0]!.init?.headers as Record<string, string> | Headers | undefined
    const visitor = headers instanceof Headers
      ? headers.get('X-Goog-Visitor-Id')
      : headers?.['X-Goog-Visitor-Id'] ?? headers?.['x-goog-visitor-id']
    expect(visitor).toBe('visitor-catalog')

    // Warm card click with a cached player hint uses fast ad-free /player instead of /watch?v=...&pp=...
    writeLastPlayer(PLAYER_ID, 20788, true)
    state.fetchCalls.length = 0
    state.hasLiveSession = true
    state.fetchResponder = (url) => {
      if (url === PLAYER_ENDPOINT) {
        return new Response(JSON.stringify(okPlayerPayload(SECOND_VIDEO)), { status: 200 })
      }
      throw new Error(`unexpected watch read: ${url}`)
    }
    await prefetchInitialPlayerResponse(SECOND_VIDEO, 'card-pp-token')
    const warmCard = await getSabrSource(SECOND_VIDEO, 'card-pp-token')
    expect(warmCard.playerParams).toBeUndefined()
    expect(warmCard.endScreen).toEqual([expect.objectContaining({ kind: 'video', videoId: 'end-1', title: 'Next Video' })])
    expect(state.fetchCalls.some((c) => c.url.includes('/watch'))).toBe(false)
    const playerReq = state.fetchCalls.find((c) => c.url === PLAYER_ENDPOINT)
    expect(playerReq).toBeDefined()
    expect(new Headers(playerReq!.init?.headers).get('x-goog-visitor-id')).toBeNull()
    const sent = JSON.parse(playerReq!.init?.body as string) as Record<string, unknown> & {
      context: { client: { visitorData?: string } }
    }
    expect(sent.context.client.visitorData).toBeUndefined()
    expect(sent.params).toBeUndefined()
  })

  it('uses session-lane /player on signed-in warm opens, skips duplicate trackingAnswer on brand channels, and falls back to /watch on refusal', async () => {
    const { realm } = await import('../../../src/frame/realm')
    realm.cookie = 'SAPISID=signed-in'
    storage.setItem('yt-client:channel', '104999')
    writeLastPlayer(PLAYER_ID, 20788, true)
    state.hasLiveSession = true
    state.actionsResponder = async () => ({
      data: {
        ...okPlayerPayload(VIDEO),
        playbackTracking: {
          videostatsPlaybackUrl: { baseUrl: 'https://s.youtube.com/api/stats/playback?docid=fast' },
          videostatsWatchtimeUrl: { baseUrl: 'https://s.youtube.com/api/stats/watchtime?docid=fast' },
        },
      },
    })
    state.fetchResponder = () => new Response(okWatchHtml(VIDEO, true))

    const { getSabrSource } = await import('../../../src/frame/innertube')
    const fast = await getSabrSource(VIDEO, 'card-pp-token')
    fast.registerPlayback?.()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(fast.streamingUrl).toContain(`player=${PLAYER_ID}`)
    expect(fast.playerParams).toBeUndefined()
    expect(state.fetchCalls.some((c) => c.url.includes('/watch'))).toBe(false)
    expect(state.egressCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(0)
    expect(state.actionsCalls).toEqual([[
      '/player',
      {
        videoId: VIDEO,
        racyCheckOk: true,
        contentCheckOk: true,
        playbackContext: { contentPlaybackContext: { signatureTimestamp: 20788 } },
      },
    ]])
    expect(state.fetchCalls.some((c) => c.url.includes('/api/stats/playback'))).toBe(true)

    // Non-playable /player response falls back cleanly to /watch.
    state.actionsCalls.length = 0
    state.fetchCalls.length = 0
    state.actionsResponder = async () => ({ data: { playabilityStatus: { status: 'UNPLAYABLE' } } })
    const fallback = await getSabrSource(SECOND_VIDEO)
    expect(fallback.streamingUrl).toContain(`player=${PLAYER_ID}`)
    expect(state.fetchCalls.filter((c) => c.url.includes(`/watch?v=${SECOND_VIDEO}`))).toHaveLength(1)
  })

  it('recovers immediately to STS-matched /player when cold /watch streams player_es6_tcl before ytInitialPlayerResponse finishes', async () => {
    await wireDirectRealmFetch()
    const html = okWatchHtml(VIDEO, {
      playerJsUrl: `\\/s\\/player\\/${PLAYER_ID}\\/player_es6_tcl.vflset\\/en_US\\/base.js`,
      sts: 20788001,
      payload: {
        ...okPlayerPayload(VIDEO),
        streamingData: {
          serverAbrStreamingUrl: `https://rr1.googlevideo.com/videoplayback?v=${VIDEO}&from=tcl`,
          adaptiveFormats: okPlayerPayload(VIDEO).streamingData.adaptiveFormats,
        },
      },
    })
    const marker = 'var ytInitialPlayerResponse'
    const splitAt = html.indexOf(marker)
    let sendSecondChunk!: () => void
    state.fetchResponder = (url) => {
      if (url.includes('/watch')) {
        return new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(html.slice(0, splitAt)))
            sendSecondChunk = () => {
              controller.enqueue(new TextEncoder().encode(html.slice(splitAt)))
              controller.close()
            }
          },
        }))
      }
      if (url === PLAYER_ENDPOINT) {
        return new Response(JSON.stringify({
          ...okPlayerPayload(VIDEO),
          streamingData: {
            serverAbrStreamingUrl: `https://rr1.googlevideo.com/videoplayback?v=${VIDEO}&from=sts20788`,
            adaptiveFormats: okPlayerPayload(VIDEO).streamingData.adaptiveFormats,
          },
        }), { status: 200 })
      }
      return new Response(null)
    }

    const { getSabrSource } = await import('../../../src/frame/innertube')
    const { takePageChallenge } = await import('../../../src/frame/watch-page')
    const challengePromise = takePageChallenge()
    // Resolves even before ytInitialPlayerResponse arrives in the second chunk!
    const source = await getSabrSource(VIDEO, 'card-pp-token')
    expect(source.streamingUrl).toContain('from=sts20788')
    expect(source.streamingUrl).not.toContain('from=tcl')
    expect(source.streamingUrl).toContain(`player=${PLAYER_ID}`)
    expect(source.playerParams).toBeUndefined()
    const playerReq = state.fetchCalls.find((c) => c.url === PLAYER_ENDPOINT)!
    expect(new Headers(playerReq.init?.headers).get('x-goog-visitor-id')).toBeNull()
    const sent = JSON.parse(playerReq.init?.body as string) as { playbackContext: { contentPlaybackContext: { signatureTimestamp: number } }, context: { client: { visitorData?: string } } }
    expect(sent.playbackContext.contentPlaybackContext.signatureTimestamp).toBe(20788)
    expect(sent.context.client.visitorData).toBeUndefined()

    sendSecondChunk()
    const challenge = await challengePromise
    expect(challenge.program).toBeDefined()
  })

  it('recovers non-tcl /watch STS mismatches, preserves /watch refusals when /player refuses, and recovers signed-in cold /watch tcl', async () => {
    await wireDirectRealmFetch()
    const { getSabrSource } = await import('../../../src/frame/innertube')

    // 1. Standard player_es6.vflset carrying mismatched STS 20788001 swaps via Place B.
    state.fetchResponder = (url) => {
      if (url.includes('/watch')) {
        return new Response(okWatchHtml(VIDEO, {
          playerJsUrl: `\\/s\\/player\\/${PLAYER_ID}\\/player_es6.vflset\\/en_US\\/base.js`,
          sts: 20788001,
          payload: {
            ...okPlayerPayload(VIDEO),
            streamingData: {
              serverAbrStreamingUrl: `https://rr1.googlevideo.com/videoplayback?v=${VIDEO}&from=watch`,
              adaptiveFormats: okPlayerPayload(VIDEO).streamingData.adaptiveFormats,
            },
          },
        }))
      }
      if (url === PLAYER_ENDPOINT) {
        return new Response(JSON.stringify({
          ...okPlayerPayload(VIDEO),
          streamingData: {
            serverAbrStreamingUrl: `https://rr1.googlevideo.com/videoplayback?v=${VIDEO}&from=sts_place_b`,
            adaptiveFormats: okPlayerPayload(VIDEO).streamingData.adaptiveFormats,
          },
        }), { status: 200 })
      }
      return new Response(null)
    }
    const mismatched = await getSabrSource(VIDEO, undefined, 'fresh')
    expect(mismatched.streamingUrl).toContain('from=sts_place_b')

    // 2. When /player returns UNPLAYABLE on a _tcl page, preserve the watch refusal card without duplicate Place B calls.
    state.fetchCalls.length = 0
    state.fetchResponder = (url) => {
      if (url.includes('/watch')) {
        return new Response(okWatchHtml(SECOND_VIDEO, {
          playerJsUrl: `\\/s\\/player\\/${PLAYER_ID}\\/player_es6_tcl.vflset\\/en_US\\/base.js`,
          sts: 20788001,
          payload: { playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm your age' } },
        }))
      }
      if (url === PLAYER_ENDPOINT) {
        return new Response(JSON.stringify({ playabilityStatus: { status: 'UNPLAYABLE' } }), { status: 200 })
      }
      return new Response(null)
    }
    await expect(getSabrSource(SECOND_VIDEO, undefined, 'fresh')).rejects.toThrow('Sign in to confirm your age')
    expect(state.fetchCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(1)

    // 3. Signed-in cold /watch _tcl recovers via session actions.execute rather than signed-out PLAYER_ENDPOINT.
    const { realm } = await import('../../../src/frame/realm')
    realm.cookie = 'SAPISID=signed-in'
    clearLastPlayer()
    state.actionsCalls.length = 0
    state.fetchCalls.length = 0
    state.egressCalls.length = 0
    state.actionsResponder = async () => ({
      data: {
        ...okPlayerPayload(VIDEO),
        streamingData: {
          serverAbrStreamingUrl: `https://rr1.googlevideo.com/videoplayback?v=${VIDEO}&from=signed_in_tcl`,
          adaptiveFormats: okPlayerPayload(VIDEO).streamingData.adaptiveFormats,
        },
      },
    })
    state.fetchResponder = () => new Response(okWatchHtml(VIDEO, {
      playerJsUrl: `\\/s\\/player\\/${PLAYER_ID}\\/player_es6_tcl.vflset\\/en_US\\/base.js`,
      sts: 20788001,
    }))
    const signedInRecovered = await getSabrSource(VIDEO)
    expect(signedInRecovered.streamingUrl).toContain('from=signed_in_tcl')
    expect(state.egressCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(0)
    expect(state.actionsCalls.some(([ep]) => ep === '/player')).toBe(true)
  })

  it('preserves LAST_PLAYER_KEY on transient /player statuses (429, 503) and clears on 400/403/404 or clearLastPlayer even when storage throws', async () => {
    state.extExposed = false
    writeLastPlayer(PLAYER_ID, 20788, true)
    const { getSabrSource } = await import('../../../src/frame/innertube')

    // 429 and 503 fall back to /watch while keeping LAST_PLAYER_KEY intact.
    for (const transientStatus of [429, 503]) {
      writeLastPlayer(PLAYER_ID, 20788, true)
      state.fetchCalls.length = 0
      state.fetchResponder = () => new Response(okWatchHtml(VIDEO, true))
      state.egressResponder = (url) => url === PLAYER_ENDPOINT ? new Response('busy', { status: transientStatus }) : new Response(null)
      await getSabrSource(VIDEO)
      expect(readLastPlayer()).toBeDefined()
      expect(state.fetchCalls.filter((c) => c.url.includes(`/watch?v=${VIDEO}`))).toHaveLength(1)
    }

    // 400, 403, and 404 clear both disk and in-memory hints (page without PLAYER_JS_URL won't immediately re-seed it).
    for (const staleStatus of [400, 403, 404]) {
      writeLastPlayer(PLAYER_ID, 20788, true)
      state.fetchCalls.length = 0
      state.fetchResponder = () => new Response(okWatchHtml(SECOND_VIDEO, false))
      state.egressResponder = (url) => url === PLAYER_ENDPOINT ? new Response('stale', { status: staleStatus }) : new Response(null)
      await getSabrSource(SECOND_VIDEO)
      expect(readLastPlayer()).toBeUndefined()
      expect(state.fetchCalls.filter((c) => c.url.includes(`/watch?v=${SECOND_VIDEO}`))).toHaveLength(1)
    }

    // Even when localStorage throws, clearLastPlayer invalidates the in-memory lastResolvedPlayer hint.
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('storage blocked') },
      setItem: () => { throw new Error('storage blocked') },
      removeItem: () => { throw new Error('storage blocked') },
    })
    state.fetchCalls.length = 0
    state.egressCalls.length = 0
    state.fetchResponder = () => new Response(okWatchHtml(VIDEO, true))
    state.egressResponder = (url) => url === PLAYER_ENDPOINT ? new Response(JSON.stringify(okPlayerPayload(VIDEO)), { status: 200 }) : new Response(null)

    await getSabrSource(VIDEO)
    expect(state.egressCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(0)
    await getSabrSource(SECOND_VIDEO)
    expect(state.egressCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(1)

    const { clearLastPlayer: clearActiveHint } = await import('../../../src/engine/last-player')
    clearActiveHint()
    state.egressCalls.length = 0
    state.fetchCalls.length = 0
    await getSabrSource(VIDEO)
    expect(state.egressCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(0)
    expect(state.fetchCalls.filter((c) => c.url.includes(`/watch?v=${VIDEO}`))).toHaveLength(1)
  })

  it.each([
    [20788001, ['player:20788', 'media:rr20788', 'base.js']],
    [20777001, ['player:20777', 'media:rr20777', 'base.js', 'player:20788', 'media:rr20788']],
  ])('asks /player and opens its media connection while the player is on its way, with the timestamp the page gives (%i), and again only where the player says another', async (sts, order) => {
    const steps: string[] = []
    const { promise: arrival, resolve: arrive } = Promise.withResolvers<void>()
    state.extExposed = false
    state.baseJsBody = 'var cfg={signatureTimestamp:20788};'
    state.fetchResponder = async (url) => {
      if (url.includes('/watch')) {
        const html = okWatchHtml(VIDEO, { playerJsUrl: `\\/s\\/player\\/${PLAYER_ID}\\/player_es6_tcl.vflset\\/en_US\\/base.js`, sts })
        const between = html.indexOf('"STS"')
        return streamed([html.slice(0, between), html.slice(between)])
      }
      if (!url.includes('/base.js')) return new Response(null)
      await arrival
      steps.push('base.js')
      return new Response(state.baseJsBody)
    }
    state.egressResponder = (url, init) => {
      const [host] = new URL(url).hostname.split('.')
      if (url.includes('.googlevideo.com')) steps.push(`media:${host}`)
      if (url !== PLAYER_ENDPOINT) return new Response(null)
      const { playbackContext } = JSON.parse(new TextDecoder().decode(init.body as ArrayBuffer)) as { playbackContext: { contentPlaybackContext: { signatureTimestamp: number } } }
      const asked = playbackContext.contentPlaybackContext.signatureTimestamp
      steps.push(`player:${asked}`)
      const answer = okPlayerPayload(VIDEO)
      return new Response(JSON.stringify({ ...answer, streamingData: { ...answer.streamingData, serverAbrStreamingUrl: `https://rr${asked}.googlevideo.com/videoplayback?id=1` } }))
    }

    const { getSabrSource } = await import('../../../src/frame/innertube')
    const source = getSabrSource(VIDEO)
    await vi.waitFor(() => expect(steps).toHaveLength(2))
    arrive()
    expect((await source).streamingUrl).toContain('https://rr20788.googlevideo.com/')
    expect(steps).toEqual(order)
  })

  it('starts STS-matched /player from base.js regex before Player.create finishes, reuses fastOnly hover cache, defers registration when requested, and blocks cold mint past 50s', async () => {
    const { mintPoToken } = await import('../../../src/frame/botguard')
    vi.mocked(mintPoToken).mockClear()

    // 1. Parallel STS /player dispatch from base.js before Player.create resolves.
    let finishPlayerCreate!: () => void
    const events: string[] = []
    state.extExposed = false
    state.baseJsBody = 'var cfg={signatureTimestamp:20788};'
    state.baseJsFetchBarrier = () => new Promise<void>((resolve) => {
      finishPlayerCreate = () => {
        events.push('player-resolved')
        resolve()
      }
    })
    state.egressResponder = (url, init) => {
      if (url === PLAYER_ENDPOINT) {
        const rawBody = typeof init?.body === 'string'
          ? init.body
          : new TextDecoder().decode(init?.body as ArrayBuffer)
        const body = JSON.parse(rawBody || '{}') as { playbackContext?: { contentPlaybackContext?: { signatureTimestamp?: number } } }
        events.push(`player:${body.playbackContext?.contentPlaybackContext?.signatureTimestamp}`)
        setTimeout(() => finishPlayerCreate(), 0)
        return new Response(JSON.stringify(okPlayerPayload(VIDEO)), { status: 200 })
      }
      return new Response(null)
    }
    state.fetchResponder = (url) => {
      if (url.includes('/watch')) {
        return new Response(okWatchHtml(VIDEO, {
          playerJsUrl: `\\/s\\/player\\/${PLAYER_ID}\\/player_es6_tcl.vflset\\/en_US\\/base.js`,
          sts: 20788,
        }))
      }
      if (url.includes('/base.js')) {
        return new Response(state.baseJsBody, { status: 200 })
      }
      return new Response(null)
    }

    const { getSabrSource, prefetchInitialPlayerResponse, resetInnertubeState } = await import('../../../src/frame/innertube')
    resetInnertubeState()
    await getSabrSource(VIDEO, undefined, 'fresh')
    expect(events).toEqual(['player:20788', 'player-resolved'])

    // Wrong tentative regex STS does not win early before Player.create confirms signature_timestamp.
    resetInnertubeState()
    state.baseJsBody = 'var cfg={signatureTimestamp:20799};'
    let finishMismatchCreate!: () => void
    state.baseJsFetchBarrier = () => new Promise<void>((resolve) => {
      finishMismatchCreate = resolve
    })
    state.egressResponder = (url, init) => {
      if (url === PLAYER_ENDPOINT) {
        const rawBody = typeof init?.body === 'string'
          ? init.body
          : new TextDecoder().decode(init?.body as ArrayBuffer)
        const body = JSON.parse(rawBody || '{}') as { playbackContext?: { contentPlaybackContext?: { signatureTimestamp?: number } } }
        const sts = body.playbackContext?.contentPlaybackContext?.signatureTimestamp
        if (sts === 20799) setTimeout(() => finishMismatchCreate(), 0)
        return new Response(JSON.stringify({
          ...okPlayerPayload(VIDEO),
          streamingData: {
            serverAbrStreamingUrl: `https://rr1.googlevideo.com/videoplayback?v=${VIDEO}&sts=${sts}`,
            adaptiveFormats: okPlayerPayload(VIDEO).streamingData.adaptiveFormats,
          },
        }), { status: 200 })
      }
      return new Response(null)
    }
    const verifiedSource = await getSabrSource(VIDEO, undefined, 'fresh')
    expect(verifiedSource.streamingUrl).toContain('sts=20788')

    // 2. fastOnly returns undefined with no hint, and reuses fastResponseCache when hint exists.
    clearLastPlayer()
    resetInnertubeState()
    state.baseJsBody = undefined
    state.baseJsFetchBarrier = undefined
    state.fetchResponder = () => new Response(null)
    state.egressResponder = undefined
    state.egressCalls.length = 0
    state.fetchCalls.length = 0
    expect(await prefetchInitialPlayerResponse(SECOND_VIDEO, 'params-hover', false, { fastOnly: true })).toBeUndefined()
    expect(state.egressCalls).toHaveLength(0)

    state.extExposed = true
    writeLastPlayer(PLAYER_ID, 20788, true)
    state.fetchResponder = (url) => url === PLAYER_ENDPOINT
      ? new Response(JSON.stringify({
          ...okPlayerPayload(SECOND_VIDEO),
          playbackTracking: {
            videostatsPlaybackUrl: { baseUrl: 'https://s.youtube.com/api/stats/playback' },
            videostatsWatchtimeUrl: { baseUrl: 'https://s.youtube.com/api/stats/watchtime' },
          },
        }), { status: 200 })
      : new Response(null)
    await wireDirectRealmFetch()
    const fastHit = await prefetchInitialPlayerResponse(SECOND_VIDEO, 'params-hover', false, { fastOnly: true })
    expect(fastHit).toBeDefined()
    expect(state.fetchCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(1)

    const deferredSource = await getSabrSource(SECOND_VIDEO, 'params-hover')
    expect(state.fetchCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(1)
    expect(state.fetchCalls.filter((c) => c.url.includes('/api/stats/playback'))).toHaveLength(0)

    // 3. a source is reported when it is played, not when it is read.
    deferredSource.registerPlayback?.()
    await vi.waitFor(() => {
      expect(state.fetchCalls.filter((c) => c.url.includes('/api/stats/playback'))).toHaveLength(1)
    })

    // 4. mintWithKind disables allowColdStart when startTimeMs exceeds COLD_START_MAX_MS.
    deferredSource.enableColdStart?.()
    await deferredSource.mintWithKind?.({ startTimeMs: 60_000 })
    expect(vi.mocked(mintPoToken).mock.calls.at(-1)?.[1]?.allowColdStart).toBe(false)
    await deferredSource.mintWithKind?.({ startTimeMs: 0 })
    expect(vi.mocked(mintPoToken).mock.calls.at(-1)?.[1]?.allowColdStart).toBe(true)
  })
})
