import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { readPageChallenge } from '../../../src/frame/watch-page'
import { GLOBAL_NAME, PROGRAM } from '../engine/agent-fakes'
import { PLAYER_RESPONSE, streamed, watchPage } from './watch-page-fakes'

const CHALLENGE = {
  config: { EVENT_ID: 'event-1', INNERTUBE_CONTEXT_CLIENT_VERSION: '2.20261008.00.00' },
  program: PROGRAM,
  globalName: GLOBAL_NAME,
  interpreterUrl: 'https://www.google.com/js/th/interpreter.js',
}

const WATCH = 'https://www.youtube.com/watch?v=video-1&app=desktop'
const HOME = 'https://www.youtube.com/?app=desktop'
const EMBED = 'https://www.youtube.com/embed/'

const immediate = () => new Promise((resolve) => { setImmediate(resolve) })

describe("a watch page's challenge", () => {
  it('reads the challenge and the first ytcfg of the page', () => {
    expect(readPageChallenge(watchPage())).toEqual(CHALLENGE)
  })

  it('is undefined at every cut of the page before the end of its challenge', () => {
    const page = watchPage()
    const end = page.indexOf('\'});</script>', page.indexOf('window.ytAtN')) + 1
    for (let cut = 0; cut < end; cut++) expect(readPageChallenge(page.slice(0, cut))).toBeUndefined()
    expect(readPageChallenge(page.slice(0, end))).toEqual(CHALLENGE)
  })

  it('throws on a challenge with no program, and on a page with no ytcfg', () => {
    expect(() => readPageChallenge(watchPage().replace(PROGRAM, ''))).toThrow('the watch page\'s challenge is incomplete')
    expect(() => readPageChallenge(watchPage().replace(/ytcfg\.set/g, 'other.set'))).toThrow('the watch page carries no ytcfg')
  })
})

describe('reading a watch page', () => {
  let pages: string[]
  let statuses: number[]
  let fetched: string[]

  beforeEach(() => {
    vi.resetModules()
    pages = []
    statuses = []
    fetched = []
    vi.stubGlobal('fetch', async (url: string) => {
      fetched.push(url)
      const status = statuses.shift()
      if (status !== undefined) return new Response('<html>an error page</html>', { status })
      return streamed([pages.shift() ?? watchPage({ eventId: `event-${fetched.length}` })])
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('answers the player response before the challenge has arrived, and keeps the challenge for the next session', async () => {
    let send: (text: string) => void = () => {}
    let close = () => {}
    vi.stubGlobal('fetch', async () => new Response(new ReadableStream({
      start: (controller) => {
        send = (text) => controller.enqueue(new TextEncoder().encode(text))
        close = () => controller.close()
      },
    })))
    const { fetchPlayerResponse, takePageChallenge } = await import('../../../src/frame/watch-page')
    const page = watchPage()
    const split = page.indexOf('window.ytAtN')
    const player = fetchPlayerResponse('video-1')
    let challenge: unknown
    void takePageChallenge().then((value) => { challenge = value })
    await immediate()
    send(page.slice(0, split))
    expect(await player).toEqual(PLAYER_RESPONSE)
    await immediate()
    expect(challenge).toBeUndefined()
    send(page.slice(split))
    close()
    for (let tries = 0; tries < 50 && challenge === undefined; tries++) await immediate()
    expect(challenge).toEqual(CHALLENGE)
  })

  it('reads a page streamed in chunks of any size', async () => {
    const page = watchPage()
    const chunks: string[] = []
    for (let start = 0; start < page.length; start += 7) chunks.push(page.slice(start, start + 7))
    vi.stubGlobal('fetch', async () => streamed(chunks))
    const { fetchPlayerResponse, takePageChallenge } = await import('../../../src/frame/watch-page')
    await fetchPlayerResponse('video-1')
    expect(await takePageChallenge()).toEqual(CHALLENGE)
  })

  it('reads a page whose response has no body stream', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, body: null, text: async () => watchPage() }))
    const { fetchPlayerResponse, takePageChallenge } = await import('../../../src/frame/watch-page')
    expect(await fetchPlayerResponse('video-1')).toHaveProperty('videoDetails')
    expect(await takePageChallenge()).toEqual(CHALLENGE)
  })

  it("a session that finds the last page taken reads the last video's page again", async () => {
    const { fetchPlayerResponse, takePageChallenge } = await import('../../../src/frame/watch-page')
    await fetchPlayerResponse('video-1')
    expect((await takePageChallenge()).config.EVENT_ID).toBe('event-1')
    expect((await takePageChallenge()).config.EVENT_ID).toBe('event-2')
    expect(fetched).toEqual([WATCH, WATCH])
  })

  it('reads a preview\'s page with its card\'s params as pp, the read a later session makes too', async () => {
    const { fetchPlayerResponse, takePageChallenge } = await import('../../../src/frame/watch-page')
    await fetchPlayerResponse('video-1', undefined, 'YAHIAQGiBhUB+/x=')
    await takePageChallenge()
    await takePageChallenge()
    expect(fetched).toEqual([
      'https://www.youtube.com/watch?v=video-1&pp=YAHIAQGiBhUB%2B%2Fx%3D&app=desktop',
      'https://www.youtube.com/watch?v=video-1&pp=YAHIAQGiBhUB%2B%2Fx%3D&app=desktop',
    ])
  })

  it('reads a page as the visitor it is given, the read a later session makes too', async () => {
    const visitors: (string | null)[] = []
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      visitors.push(new Headers(init?.headers).get('x-goog-visitor-id'))
      return streamed([watchPage()])
    })
    const { fetchPlayerResponse, takePageChallenge } = await import('../../../src/frame/watch-page')
    await fetchPlayerResponse('video-1', Promise.resolve('visitor-1'))
    await takePageChallenge()
    await takePageChallenge()
    expect(visitors).toEqual(['visitor-1', 'visitor-1'])
  })

  it('omits X-Goog-Visitor-Id when no visitor is given, on a later session read too', async () => {
    const visitors: (string | null)[] = []
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      visitors.push(new Headers(init?.headers).get('x-goog-visitor-id'))
      return streamed([watchPage()])
    })
    const { fetchPlayerResponse, takePageChallenge } = await import('../../../src/frame/watch-page')
    await fetchPlayerResponse('video-1')
    await takePageChallenge()
    await takePageChallenge()
    expect(visitors).toEqual([null, null])
  })

  it('takes the page read last, not an earlier one no session took', async () => {
    const { fetchPlayerResponse, takePageChallenge } = await import('../../../src/frame/watch-page')
    await fetchPlayerResponse('video-1')
    await fetchPlayerResponse('video-2')
    expect((await takePageChallenge()).config.EVENT_ID).toBe('event-2')
    expect(fetched).toHaveLength(2)
  })

  it('a session started before any watch page was read waits for the first', async () => {
    const { fetchPlayerResponse, takePageChallenge } = await import('../../../src/frame/watch-page')
    let challenge: unknown
    void takePageChallenge().then((value) => { challenge = value })
    await immediate()
    expect(challenge).toBeUndefined()
    expect(fetched).toEqual([])
    await fetchPlayerResponse('video-1')
    for (let tries = 0; tries < 50 && challenge === undefined; tries++) await immediate()
    expect(challenge).toEqual(CHALLENGE)
    expect(fetched).toHaveLength(1)
  })

  it('a page with no challenge still answers its player response, and a session takes that of an embed', async () => {
    pages.push(watchPage({ challenge: false }))
    const { fetchPlayerResponse, takePageChallenge } = await import('../../../src/frame/watch-page')
    expect(await fetchPlayerResponse('video-1')).toHaveProperty('videoDetails')
    expect((await takePageChallenge()).config.EVENT_ID).toBe('event-2')
    expect(fetched).toEqual([WATCH, EMBED])
  })

  it('a page with no player response fails the video', async () => {
    pages.push('<html></html>')
    const { fetchPlayerResponse } = await import('../../../src/frame/watch-page')
    await expect(fetchPlayerResponse('video-1')).rejects.toThrow('youtube: player response is missing')
  })

  it('asks for Home once the page of an embed was refused, and past what the relay holds (APP-2260)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const asked: [string, string | null][] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const nonce = new Headers(init?.headers).get('x-fkn-nonce')
      asked.push([url, nonce])
      return url === HOME && nonce ? streamed([watchPage()]) : new Response(null, { status: 302 })
    })
    const { takePageChallenge, warmChallengePage } = await import('../../../src/frame/watch-page')
    warmChallengePage()
    await expect(takePageChallenge()).rejects.toThrow('youtube: the watch page returned 302')
    const next = takePageChallenge()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await next).toEqual(CHALLENGE)
    expect(asked).toEqual([[EMBED, null], [HOME, expect.any(String)]])
  })

  it('asks for Home where somebody is signed in', async () => {
    vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'yt-client:signed-in' ? '1' : null })
    const { takePageChallenge, warmChallengePage } = await import('../../../src/frame/watch-page')
    warmChallengePage()
    expect(await takePageChallenge()).toEqual(CHALLENGE)
    expect(fetched).toEqual([HOME])
  })

  it("takes an embed's challenge while YouTube redirects the video's page, as nobody in particular, and asks for that page again next time (APP-2260)", async () => {
    const asked: [string, string | null][] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      asked.push([url, new Headers(init?.headers).get('x-goog-visitor-id')])
      return asked.length === 1 ? new Response(null, { status: 302 }) : streamed([watchPage({ eventId: `event-${asked.length}` })])
    })
    const { fetchPlayerResponse, takePageChallenge } = await import('../../../src/frame/watch-page')
    await expect(fetchPlayerResponse('video-1', Promise.resolve('visitor-1'))).rejects.toThrow('youtube: the watch page returned 302')
    expect((await takePageChallenge()).config.EVENT_ID).toBe('event-2')
    expect((await takePageChallenge()).config.EVENT_ID).toBe('event-3')
    expect(asked).toEqual([[WATCH, 'visitor-1'], [EMBED, null], [WATCH, 'visitor-1']])
  })

  it('fails while YouTube gives neither page, and asks again after 1, 2, 4 and then every 8 seconds (APP-2260)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    statuses.push(302, 403, ...Array<number>(10).fill(302))
    const { fetchPlayerResponse, takePageChallenge } = await import('../../../src/frame/watch-page')
    void fetchPlayerResponse('video-1').catch(() => {})
    await expect(takePageChallenge()).rejects.toThrow('youtube: the watch page returned 403')
    expect(fetched).toEqual([WATCH, EMBED])
    const askAfter = async (seconds: number) => {
      fetched.length = 0
      const answer = takePageChallenge().catch((error: Error) => error.message)
      await vi.advanceTimersByTimeAsync(seconds * 1_000 - 1)
      expect(fetched).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      return answer
    }
    for (const seconds of [1, 2, 4, 8, 8]) expect(await askAfter(seconds)).toBe('youtube: the watch page returned 302')

    // one that came ends the waiting, and the next refusals start over
    expect(await askAfter(8)).toHaveProperty('program')
    statuses.push(302, 302)
    await expect(takePageChallenge()).rejects.toThrow('youtube: the watch page returned 302')
    expect(await askAfter(1)).toHaveProperty('program')
  })

  it.each([429, 500, 503])('reads the page again after a %i, and answers both from the page that follows', async (status) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    statuses.push(status)
    const { fetchPlayerResponse, takePageChallenge } = await import('../../../src/frame/watch-page')
    const player = fetchPlayerResponse('video-1')
    await vi.advanceTimersByTimeAsync(499)
    expect(fetched).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(await player).toHaveProperty('videoDetails')
    expect((await takePageChallenge()).config.EVENT_ID).toBe('event-2')
    expect(fetched).toEqual([WATCH, WATCH])
  })

  it('a status that keeps coming back fails the video with that status after three reads, never as a missing player response', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    statuses.push(429, 429, 429, 429)
    const { fetchPlayerResponse } = await import('../../../src/frame/watch-page')
    const player = fetchPlayerResponse('video-1')
    void player.catch(() => {})
    await vi.advanceTimersByTimeAsync(1_499)
    expect(fetched).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    await expect(player).rejects.toThrow('youtube: the watch page returned 429')
    expect(fetched).toHaveLength(3)
  })

  it.each([
    '/s/player/a5c2aafe/player_ias.vflset/en_US/base.js',
    '\\/s\\/player\\/a5c2aafe\\/player_ias.vflset\\/en_US\\/base.js',
  ])('names the player of a page whose PLAYER_JS_URL is %s', async (playerJsUrl) => {
    pages.push(watchPage({ playerJsUrl }))
    const { fetchPlayerResponse, pagePlayerOf } = await import('../../../src/frame/watch-page')
    expect(pagePlayerOf(await fetchPlayerResponse('video-1'))).toBe('a5c2aafe')
  })

  it('names no player for a page with no PLAYER_JS_URL', async () => {
    const { fetchPlayerResponse, pagePlayerOf } = await import('../../../src/frame/watch-page')
    expect(pagePlayerOf(await fetchPlayerResponse('video-1'))).toBeUndefined()
  })

  it('a status that is neither 429 nor 5xx fails at once, with that status', async () => {
    statuses.push(404)
    const { fetchPlayerResponse } = await import('../../../src/frame/watch-page')
    await expect(fetchPlayerResponse('video-1')).rejects.toThrow('youtube: the watch page returned 404')
    expect(fetched).toHaveLength(1)
  })

  it('resolves the challenge and notifies onPlayerId before ytInitialPlayerResponse arrives when they lead the stream', async () => {
    let send: (text: string) => void = () => {}
    let close = () => {}
    vi.stubGlobal('fetch', async () => new Response(new ReadableStream({
      start: (controller) => {
        send = (text) => controller.enqueue(new TextEncoder().encode(text))
        close = () => controller.close()
      },
    })))
    const { fetchPlayerResponse, takePageChallenge } = await import('../../../src/frame/watch-page')
    const base = watchPage({ playerJsUrl: '\\/s\\/player\\/a5c2aafe\\/player_ias.vflset\\/en_US\\/base.js' })
    const ytcfgEnd = base.indexOf('</script>') + '</script>'.length
    const prStart = base.indexOf('<script>var ytInitialPlayerResponse')
    const prEnd = base.indexOf('</script>', prStart) + '</script>'.length
    const challengePart = base.slice(prEnd)
    const prPart = base.slice(prStart, prEnd)
    const seenPlayers: string[] = []
    let resolvedPlayer = false
    const player = fetchPlayerResponse('video-1', undefined, undefined, (id) => seenPlayers.push(id))
      .then((value) => { resolvedPlayer = true; return value })
    const challengePromise = takePageChallenge()
    await immediate()
    send(base.slice(0, ytcfgEnd) + challengePart)
    expect(await challengePromise).toEqual({
      ...CHALLENGE,
      config: { ...CHALLENGE.config, PLAYER_JS_URL: '/s/player/a5c2aafe/player_ias.vflset/en_US/base.js' },
    })
    expect(seenPlayers).toEqual(['a5c2aafe'])
    expect(resolvedPlayer).toBe(false)
    send(prPart)
    close()
    expect(await player).toHaveProperty('videoDetails')
  })

  it('warmChallengePage reads youtube.com once only before any watch read starts', async () => {
    const { fetchPlayerResponse, takePageChallenge, warmChallengePage } = await import('../../../src/frame/watch-page')
    const seen: string[] = []
    pages.push(watchPage({ playerJsUrl: '/s/player/a5c2aafe/player_es6.vflset/en_US/base.js' }))
    expect(warmChallengePage(Promise.resolve('visitor-1'), (id) => seen.push(id))).toBe(true)
    expect(warmChallengePage(Promise.resolve('visitor-1'))).toBe(false)
    expect(await takePageChallenge()).toEqual({
      ...CHALLENGE,
      config: { ...CHALLENGE.config, PLAYER_JS_URL: '/s/player/a5c2aafe/player_es6.vflset/en_US/base.js' },
    })
    expect(seen).toEqual(['a5c2aafe'])
    expect(fetched).toEqual([EMBED])
    // a later watch read replaces the challenge source
    await fetchPlayerResponse('video-2')
    expect(fetched).toEqual([EMBED, 'https://www.youtube.com/watch?v=video-2&app=desktop'])
  })

  it("reads a page for later only once YouTube's check asks for it", async () => {
    const { takePageChallenge, warmChallengePage } = await import('../../../src/frame/watch-page')
    pages.push(watchPage())
    expect(warmChallengePage(undefined, undefined, true)).toBe(true)
    await immediate()
    expect(fetched).toEqual([])
    expect(await takePageChallenge()).toEqual(CHALLENGE)
    expect(fetched).toEqual([EMBED])
  })

  it('skips null and script assignments before the real ytInitialPlayerResponse across streamed chunks', async () => {
    const realPage = watchPage()
    const prMarker = 'var ytInitialPlayerResponse = '
    const [head, tail] = realPage.split(prMarker) as [string, string]
    const mobilePreamble = 'var ytInitialPlayerResponse = null;//# sourceURL=yt-mweb-initial-player-response.js</script><script>var ytcsi={gt:function(n){return n}};</script><script>'
    const mobilePage = `${head}${mobilePreamble}${prMarker}${tail}`
    const chunks = mobilePage.match(/.{1,19}/gs) ?? [mobilePage]
    vi.stubGlobal('fetch', async () => streamed(chunks))
    const { fetchPlayerResponse } = await import('../../../src/frame/watch-page')
    expect(await fetchPlayerResponse('video-1')).toEqual(PLAYER_RESPONSE)
  })

  it('also parses window["ytInitialPlayerResponse"] assignments', async () => {
    const windowPage = watchPage().replace('var ytInitialPlayerResponse = ', 'window["ytInitialPlayerResponse"] = ')
    vi.stubGlobal('fetch', async () => streamed([windowPage]))
    const { fetchPlayerResponse } = await import('../../../src/frame/watch-page')
    expect(await fetchPlayerResponse('video-1')).toEqual(PLAYER_RESPONSE)
  })

  it('finds markers split across every possible chunk boundary inside incremental markers', async () => {
    const page = watchPage({ playerJsUrl: '/s/player/f1e2d3c4/player_ias.vflset/en_US/base.js' })
    const checks: Array<[string, number]> = [
      ['"PLAYER_JS_URL"', page.indexOf('"PLAYER_JS_URL"')],
      ['var ytInitialPlayerResponse = {', page.indexOf('var ytInitialPlayerResponse = {')],
      ['window.ytAtN({', page.indexOf('window.ytAtN({')],
    ]
    for (const [marker, start] of checks) {
      for (let offset = 1; offset < marker.length; offset += 1) {
        vi.resetModules()
        const splitAt = start + offset
        vi.stubGlobal('fetch', async () => streamed([page.slice(0, splitAt), page.slice(splitAt)]))
        const seen: string[] = []
        const { fetchPlayerResponse, takePageChallenge } = await import('../../../src/frame/watch-page')
        expect(await fetchPlayerResponse('video-1', undefined, undefined, (id) => seen.push(id))).toEqual(PLAYER_RESPONSE)
        expect(seen).toEqual(['f1e2d3c4'])
        expect(await takePageChallenge()).toEqual({
          ...CHALLENGE,
          config: { ...CHALLENGE.config, PLAYER_JS_URL: '/s/player/f1e2d3c4/player_ias.vflset/en_US/base.js' },
        })
      }
    }
  })

  it('skips an incomplete non-JSON ytInitialPlayerResponse block followed by the real block in a later chunk', async () => {
    const realPage = watchPage()
    const prMarker = 'var ytInitialPlayerResponse = '
    const [head, tail] = realPage.split(prMarker) as [string, string]
    const splitFake = `${head}var ytInitialPlayerResponse = {broken js block;`
    const rest = `still broken}${tail.slice(0, 10)}`
    const finalChunk = `${prMarker}${tail}`
    vi.stubGlobal('fetch', async () => streamed([splitFake, rest, finalChunk]))
    const { fetchPlayerResponse } = await import('../../../src/frame/watch-page')
    expect(await fetchPlayerResponse('video-1')).toEqual(PLAYER_RESPONSE)
  })

  it('emits playerId as soon as the early jsUrl chunk arrives before PLAYER_JS_URL or ytInitialPlayerResponse', async () => {
    let send: (text: string) => void = () => {}
    let close = () => {}
    vi.stubGlobal('fetch', async () => new Response(new ReadableStream({
      start: (controller) => {
        send = (text) => controller.enqueue(new TextEncoder().encode(text))
        close = () => controller.close()
      },
    })))
    const { fetchPlayerResponse } = await import('../../../src/frame/watch-page')
    const seen: string[] = []
    const tailPage = watchPage({ playerJsUrl: '/s/player/05692067/player_ias.vflset/en_US/base.js' })
    const headChunk = '<!DOCTYPE html><html><head><script>var cfg={"jsUrl":"/s/player/05692067/player_ias.vflset/ja_JP/base.js"};</script></head>'
    const player = fetchPlayerResponse('video-1', undefined, undefined, (id) => seen.push(id))
    await immediate()
    send(headChunk)
    for (let tries = 0; tries < 50 && seen.length === 0; tries++) await immediate()
    expect(seen).toEqual(['05692067'])
    send(tailPage.slice(tailPage.indexOf('<script>ytcfg.set')))
    close()
    await player
    expect(seen).toEqual(['05692067'])
  })

  it('unblocks a pre-reset takePageChallenge waiter when resetWatchPageState runs before the first watch read', async () => {
    const { fetchPlayerResponse, resetWatchPageState, takePageChallenge } = await import('../../../src/frame/watch-page')
    const pendingChallenge = takePageChallenge()
    resetWatchPageState()
    await fetchPlayerResponse('video-after-reset')
    expect((await pendingChallenge).config.EVENT_ID).toBe('event-1')
    expect(fetched).toEqual(['https://www.youtube.com/watch?v=video-after-reset&app=desktop'])
  })

  it('captures pageJsUrlOf, pageStsOf, and passes jsUrl to onPlayerId even when "STS" spans 7-byte chunks or follows invalid STS values', async () => {
    const padding = 'x'.repeat(96)
    const base = watchPage({ playerJsUrl: '\\/s\\/player\\/05692067\\/player_es6_tcl.vflset\\/en_US\\/base.js' })
      .replace('"INNERTUBE_CONTEXT_CLIENT_VERSION":"2.20261008.00.00"', `"INNERTUBE_CONTEXT_CLIENT_VERSION":"2.20261008.00.00","STS":0,"PAD":"${padding}","STS":20788001`)
    const chunks = base.match(/.{1,7}/gs) ?? [base]
    vi.stubGlobal('fetch', async () => streamed(chunks))
    const { fetchPlayerResponse, pageJsUrlOf, pagePlayerOf, pageStsOf } = await import('../../../src/frame/watch-page')
    const callbacks: Array<[string, string]> = []
    const raw = await fetchPlayerResponse('video-1', undefined, undefined, (id, jsUrl) => callbacks.push([id, jsUrl]))
    expect(callbacks).toEqual([['05692067', '/s/player/05692067/player_es6_tcl.vflset/en_US/base.js']])
    expect(pagePlayerOf(raw)).toBe('05692067')
    expect(pageJsUrlOf(raw)).toBe('/s/player/05692067/player_es6_tcl.vflset/en_US/base.js')
    expect(pageStsOf(raw)).toBe(20788001)
  })
})
