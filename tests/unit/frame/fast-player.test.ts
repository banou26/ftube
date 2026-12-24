import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { clearLastPlayer, PLAYER_ENDPOINT, readLastPlayer, writeLastPlayer } from '../../../src/engine/last-player'
import { playbackRefusal } from '../../../src/frame/protocol'
import { streamed, watchPage } from './watch-page-fakes'

const state = vi.hoisted(() => ({
  extExposed: true,
  hasLiveSession: false,
  playerCreates: [] as string[],
  baseJsBody: undefined as string | undefined,
  baseJsFetchBarrier: undefined as (() => Promise<void>) | undefined,
  fromCacheCalls: [] as string[],
  cachedPlayer: undefined as { player_id: string, signature_timestamp: number, decipher: (url: string) => Promise<string> } | null | undefined,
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
  }
})

vi.mock('../../../src/frame/egress', () => ({
  egressFetch: vi.fn((url: string, init: RequestInit) => {
    state.egressCalls.push({ url, init })
    return Promise.resolve(state.egressResponder?.(url, init) ?? new Response(null))
  }),
}))

vi.mock('../../../src/frame/botguard', () => ({
  awaitWarmPoTokenSession: vi.fn(async () => true),
  clearStoredToken: vi.fn(),
  clearStoredTokens: vi.fn(),
  hasLivePoTokenSession: vi.fn(() => state.hasLiveSession),
  mintPoToken: vi.fn(async () => 'token'),
  recoverPoTokenSession: vi.fn(async () => {}),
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
      create: async (_cache: unknown, fetchFn: ((input: string) => Promise<Response>) | undefined, _token: unknown, given?: string) => {
        // without an id, youtubei.js takes the player that /iframe_api names
        if (!given && !(await fetchFn!('https://www.youtube.com/iframe_api')).ok) throw new Error('Failed to get player id')
        const id = given ?? 'fallback_iframe'
        state.playerCreates.push(id)
        if (state.baseJsBody !== undefined && typeof fetchFn === 'function') {
          await fetchFn(`https://www.youtube.com/s/player/${id}/player_es6_tcl.vflset/en_US/base.js`)
        }
        if (state.baseJsFetchBarrier) await state.baseJsFetchBarrier()
        return makePlayer(id)
      },
      fromCache: async (_cache: unknown, id: string) => {
        state.fromCacheCalls.push(id)
        return state.cachedPlayer === undefined ? makePlayer(id) : state.cachedPlayer
      },
    },
  }
})

const VIDEO = '01HtjRF8I7E'
const SECOND_VIDEO = 'dQw4w9WgXcQ'
const PLAYER_ID = '05692067'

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
    state.extExposed = true
    state.hasLiveSession = false
    state.playerCreates = []
    state.baseJsBody = undefined
    state.baseJsFetchBarrier = undefined
    state.fromCacheCalls = []
    state.cachedPlayer = undefined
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

  it('reuses armEarlyPlayerPrefetch and Player.fromCache on warm reload, and warms BotGuard off critical path when needed', async () => {
    writeLastPlayer(PLAYER_ID, 20788, true)
    const { armEarlyPlayerPrefetch } = await import('../../../src/engine/platform')
    armEarlyPlayerPrefetch(VIDEO, 20788)

    expect(state.fetchCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(1)

    await wireDirectRealmFetch()
    const { getSabrSource } = await import('../../../src/frame/innertube')
    state.hasLiveSession = false
    const source = await getSabrSource(VIDEO)

    expect(source.streamingUrl).toContain(`player=${PLAYER_ID}`)
    expect(state.fromCacheCalls).toEqual([PLAYER_ID])
    expect(state.playerCreates).toEqual([])
    // Only the single armed /player request ran, no second /player or /watch playback read!
    expect(state.fetchCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(1)
    expect(state.fetchCalls.some((c) => c.url.includes('/watch'))).toBe(false)
    // Because hasLivePoTokenSession was false, background warmChallengePage hit youtube.com home HTML for ytAtN.
    await vi.waitFor(() => {
      expect(state.fetchCalls.some((c) => c.url === 'https://www.youtube.com/?app=desktop')).toBe(true)
    })

    // Once BotGuard already has a live session, a subsequent fast open triggers zero challenge HTML fetches.
    state.fetchCalls.length = 0
    state.hasLiveSession = true
    await getSabrSource(SECOND_VIDEO)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(state.fetchCalls.some((c) => c.url === 'https://www.youtube.com/?app=desktop')).toBe(false)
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
    const { prefetchInitialPlayerResponse } = await import('../../../src/frame/innertube')
    const { freeLine, noteStart } = await import('../../../src/engine/slow-start')
    await prefetchInitialPlayerResponse(VIDEO)
    state.extExposed = false
    noteStart(3_400)
    await prefetchInitialPlayerResponse(VIDEO, 'card-1')
    expect(tunnels()).toEqual([])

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

  it('falls back to /watch when Player.fromCache misses, /player errors or refuses, clearLastPlayer runs, or forceWatchPage is set', async () => {
    state.extExposed = false
    writeLastPlayer(PLAYER_ID, 20788, true)

    // 1. IndexedDB cache miss clears LAST_PLAYER_KEY and falls back to /watch.
    state.cachedPlayer = null
    const { getSabrSource } = await import('../../../src/frame/innertube')
    state.fetchResponder = () => new Response(okWatchHtml(VIDEO, false))
    await getSabrSource(VIDEO)
    expect(state.fetchCalls.filter((c) => c.url.includes('/watch'))).toHaveLength(1)
    expect(readLastPlayer()).toBeUndefined()

    // 2. HTTP 400 on /player clears stale hint and falls back to /watch.
    writeLastPlayer(PLAYER_ID, 20788, true)
    state.fetchCalls.length = 0
    state.cachedPlayer = undefined
    state.egressResponder = (url) => url === PLAYER_ENDPOINT ? new Response('bad request', { status: 400 }) : new Response(null)
    await getSabrSource(SECOND_VIDEO)
    expect(state.fetchCalls.filter((c) => c.url.includes(`/watch?v=${SECOND_VIDEO}`))).toHaveLength(1)
    expect(readLastPlayer()).toBeUndefined()

    // 3. HTTP 200 UNPLAYABLE keeps LAST_PLAYER_KEY and falls back to /watch.
    writeLastPlayer(PLAYER_ID, 20788, true)
    state.fetchCalls.length = 0
    state.fetchResponder = () => new Response(okWatchHtml(VIDEO, true))
    state.egressResponder = (url) => url === PLAYER_ENDPOINT
      ? new Response(JSON.stringify({ playabilityStatus: { status: 'UNPLAYABLE' } }), { status: 200 })
      : new Response(null)
    await getSabrSource(VIDEO)
    expect(readLastPlayer()).toBeDefined()
    expect(state.fetchCalls.filter((c) => c.url.includes(`/watch?v=${VIDEO}`))).toHaveLength(1)

    // 4. forceWatchPage = true bypasses fast /player completely even with memory + storage hint present.
    state.egressCalls.length = 0
    state.fetchCalls.length = 0
    state.egressResponder = (url) => url === PLAYER_ENDPOINT
      ? new Response(JSON.stringify(okPlayerPayload(VIDEO)), { status: 200 })
      : new Response(null)
    await getSabrSource(VIDEO, undefined, false, undefined, true)
    expect(state.egressCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(0)
    expect(state.fetchCalls.filter((c) => c.url.includes(`v=${VIDEO}`))).toHaveLength(1)

    // 5. clearLastPlayer() clears both disk and in-memory hint (used by playback.ts refreshSession).
    clearLastPlayer()
    state.egressCalls.length = 0
    state.fetchCalls.length = 0
    await getSabrSource(SECOND_VIDEO)
    expect(state.egressCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(0)
    expect(state.fetchCalls.filter((c) => c.url.includes(`v=${SECOND_VIDEO}`))).toHaveLength(1)
  })

  it('starts a first video from /player when YouTube refuses its watch page, and the next one with no page at all (APP-2260)', async () => {
    state.extExposed = false
    // the relay holds a refused /iframe_api too, which only a request of its own gets past
    state.fetchResponder = (url, init) => url.endsWith('/iframe_api') && new Headers(init?.headers).has('x-fkn-nonce')
      ? new Response()
      : new Response(null, { status: 302, headers: { location: 'https://www.google.com/sorry/index' } })
    state.egressResponder = (url) => url === PLAYER_ENDPOINT ? Response.json(okPlayerPayload(VIDEO)) : new Response(null)
    const { getSabrSource } = await import('../../../src/frame/innertube')
    const source = await getSabrSource(VIDEO)
    expect(source.streamingUrl).toContain('player=fallback_iframe')
    const asked = state.egressCalls.find(({ url }) => url === PLAYER_ENDPOINT)!.init.body as ArrayBuffer
    expect(JSON.parse(new TextDecoder().decode(asked))).toMatchObject({ videoId: VIDEO, playbackContext: { contentPlaybackContext: { signatureTimestamp: 20788 } } })

    state.fetchCalls.length = 0
    state.hasLiveSession = true
    expect((await getSabrSource(SECOND_VIDEO)).streamingUrl).toContain('player=fallback_iframe')
    expect(state.fetchCalls).toEqual([])
  })

  it.each([[302, true], [404, false]])('keeps the watch page\'s own error (%i) when /player gives nothing that plays either (APP-2260)', async (status, asks) => {
    state.extExposed = false
    state.fetchResponder = (url) => new Response(null, { status: url.includes('/watch') ? status : 200 })
    state.egressResponder = () => Response.json({ playabilityStatus: { status: 'LOGIN_REQUIRED' } })
    const { getSabrSource } = await import('../../../src/frame/innertube')
    await expect(getSabrSource(VIDEO)).rejects.toThrow(`youtube: the watch page returned ${status}`)
    // a video that does not exist needs no second question
    expect(state.egressCalls.some(({ url }) => url === PLAYER_ENDPOINT)).toBe(asks)
  })

  it('uses fast /player without visitorData or params on warm card clicks, while cold card clicks keep GET /watch with pp and X-Goog-Visitor-Id', async () => {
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
    const mismatched = await getSabrSource(VIDEO, undefined, false, undefined, true)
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
    await expect(getSabrSource(SECOND_VIDEO, undefined, false, undefined, true)).rejects.toThrow('Sign in to confirm your age')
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
    await getSabrSource(VIDEO, undefined, false, undefined, true)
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
    const verifiedSource = await getSabrSource(VIDEO, undefined, false, undefined, true)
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

    const deferredSource = await getSabrSource(SECOND_VIDEO, 'params-hover', false, undefined, false, true)
    expect(state.fetchCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(1)
    expect(state.fetchCalls.filter((c) => c.url.includes('/api/stats/playback'))).toHaveLength(0)

    // 3. deferred registration fires exactly once when triggered explicitly.
    deferredSource.registerPlayback?.()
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
