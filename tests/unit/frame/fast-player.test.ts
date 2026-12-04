import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { clearLastPlayer, PLAYER_ENDPOINT, readLastPlayer, writeLastPlayer } from '../../../src/engine/last-player'
import { watchPage } from './watch-page-fakes'

const state = vi.hoisted(() => ({
  extExposed: true,
  hasLiveSession: false,
  playerCreates: [] as string[],
  fromCacheCalls: [] as string[],
  cachedPlayer: undefined as { player_id: string, signature_timestamp: number, decipher: (url: string) => Promise<string> } | null | undefined,
  egressCalls: [] as { url: string, init: RequestInit }[],
  egressResponder: undefined as ((url: string, init: RequestInit) => Response | Promise<Response>) | undefined,
  fetchCalls: [] as { url: string, init?: RequestInit }[],
  fetchResponder: undefined as ((url: string, init?: RequestInit) => Response | Promise<Response>) | undefined,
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
        actions: { session: {}, execute: async () => ({ data: {} }) },
      }),
    },
    Player: {
      create: async (_cache: unknown, _fetch: unknown, _token: unknown, id: string) => {
        state.playerCreates.push(id)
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

const okWatchHtml = (videoId = VIDEO, withPlayerJs = true) =>
  watchPage(
    withPlayerJs
      ? { playerJsUrl: `\\/s\\/player\\/${PLAYER_ID}\\/player_ias.vflset\\/en_US\\/base.js` }
      : {},
  ).replace(
    /var ytInitialPlayerResponse = \{[^;]*\};/,
    `var ytInitialPlayerResponse = ${JSON.stringify(okPlayerPayload(videoId))};`,
  )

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
    state.fromCacheCalls = []
    state.cachedPlayer = undefined
    state.egressCalls = []
    state.egressResponder = undefined
    state.fetchCalls = []
    state.fetchResponder = undefined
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

  it('falls back to /watch when Player.fromCache misses, /player errors or refuses, clearLastPlayer runs, forceWatchPage is set, or signed in', async () => {
    state.extExposed = false
    writeLastPlayer(PLAYER_ID, 20788, true)
    const { getSabrSource } = await import('../../../src/frame/innertube')

    // 1. IndexedDB cache miss clears LAST_PLAYER_KEY and falls back to /watch.
    state.cachedPlayer = null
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

    // 6. Signed-in mode bypasses fast /player completely.
    const { realm } = await import('../../../src/frame/realm')
    realm.cookie = 'SAPISID=signed-in'
    state.egressCalls.length = 0
    state.fetchCalls.length = 0
    await getSabrSource(VIDEO)
    expect(state.egressCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(0)
    expect(state.fetchCalls.filter((c) => c.url.includes(`v=${VIDEO}`))).toHaveLength(1)
  })

  it('skips fast /player when card playerParams are present so GET /watch carries pp and X-Goog-Visitor-Id', async () => {
    state.extExposed = false
    writeLastPlayer(PLAYER_ID, 20788, true)
    state.egressCalls.length = 0
    state.fetchCalls.length = 0
    state.egressResponder = (url) => url === PLAYER_ENDPOINT
      ? new Response(JSON.stringify(okPlayerPayload(VIDEO)), { status: 200 })
      : new Response(null)
    state.fetchResponder = () => new Response(okWatchHtml(VIDEO, true))

    const { prefetchInitialPlayerResponse, getSabrSource } = await import('../../../src/frame/innertube')
    await prefetchInitialPlayerResponse(VIDEO, 'card-pp-token')
    const source = await getSabrSource(VIDEO, 'card-pp-token')

    expect(source.playerParams).toBe('card-pp-token')
    expect(state.egressCalls.filter((c) => c.url === PLAYER_ENDPOINT)).toHaveLength(0)
    const cardWatch = state.fetchCalls.filter((c) => c.url.includes(`v=${VIDEO}&pp=card-pp-token`))
    expect(cardWatch).toHaveLength(1)
    const headers = cardWatch[0]!.init?.headers as Record<string, string> | Headers | undefined
    const visitor = headers instanceof Headers
      ? headers.get('X-Goog-Visitor-Id')
      : headers?.['X-Goog-Visitor-Id'] ?? headers?.['x-goog-visitor-id']
    expect(visitor).toBe('visitor-catalog')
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
})
