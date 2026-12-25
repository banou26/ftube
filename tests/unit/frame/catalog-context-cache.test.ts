import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { AUTH_USER_KEY, CHANNEL_KEY } from '../../../src/engine/signed-in'
import { WEB_APP_SWITCHES, WEB_CLIENT_VERSION } from '../../../src/sources/youtube/client-version'

type CreateCall = {
  retrieve_player?: boolean
  generate_session_locally?: boolean
  retrieve_innertube_config?: boolean
  visitor_data?: string
  user_agent?: string
  fail_fast?: boolean
}

const youtube = vi.hoisted(() => ({
  createCalls: [] as CreateCall[],
  configVersion: '2.20261008.00.00',
  visitorFromServer: 'server-visitor-1',
  refuses: false,
  answer: undefined as Promise<void> | undefined,
  clients: [] as { session: { context: { client: Record<string, unknown> }, api_key?: string, config_data?: string } }[],
}))

vi.mock('youtubei.js/web', () => ({
  Constants: { CLIENTS: { WEB: { VERSION: '' } }, CLIENT_NAME_IDS: { WEB: '1' } },
  Platform: { shim: {} },
  Player: {
    create: async (_cache: unknown, _fetch: unknown, _token: unknown, id: string) => ({
      player_id: id,
      signature_timestamp: 20774,
      decipher: async (url: string) => url,
    }),
  },
  UniversalCache: class {},
  Utils: { generateRandomString: () => 'nonce' },
  YT: { VideoInfo: class { constructor() { return {} } } },
  Innertube: {
    create: async (options: CreateCall & { lang?: string, fetch?: typeof fetch }) => {
      youtube.createCalls.push({
        retrieve_player: options.retrieve_player,
        generate_session_locally: options.generate_session_locally,
        retrieve_innertube_config: options.retrieve_innertube_config,
        visitor_data: options.visitor_data,
        user_agent: options.user_agent,
      })
      if (!options.generate_session_locally) await youtube.answer
      // the library makes up what YouTube refused, unless it is told to fail
      if (!options.generate_session_locally && youtube.refuses && options.fail_fast) throw new Error('Failed to retrieve session data: 429')
      const context = {
        client: {
          visitorData: options.generate_session_locally || youtube.refuses
            ? (options.visitor_data ?? 'local-visitor')
            : youtube.visitorFromServer,
          clientVersion: options.retrieve_innertube_config
            ? youtube.configVersion
            : '2.20260101.00.00',
          clientName: 'WEB',
          hl: options.retrieve_innertube_config ? 'fr' : 'en',
          gl: options.retrieve_innertube_config ? 'JP' : 'US',
          remoteHost: options.retrieve_innertube_config ? '1.2.3.4' : undefined,
          configInfo: options.retrieve_innertube_config ? { appInstallData: 'cfg' } : undefined,
          rolloutToken: options.retrieve_innertube_config ? 'rollout-1' : undefined,
          deviceExperimentId: options.retrieve_innertube_config ? 'exp-1' : undefined,
          osName: 'X11',
          osVersion: '',
          userAgent: options.user_agent ?? 'MockAgent/1.0',
        },
      }
      const client = {
        session: {
          context,
          api_key: options.retrieve_innertube_config ? 'api-key-1' : undefined,
          config_data: options.retrieve_innertube_config ? 'cfg-data-1' : undefined,
        },
        actions: { execute: async () => ({ success: true, status_code: 200, data: {} }) },
      }
      youtube.clients.push(client)
      return client
    },
  },
}))

vi.mock('../../../src/frame/botguard', () => ({
  awaitWarmPoTokenSession: vi.fn(),
  clearStoredToken: vi.fn(),
  clearStoredTokens: vi.fn(),
  hasLivePoTokenSession: vi.fn(),
  mintPoToken: vi.fn(),
  recoverPoTokenSession: vi.fn(),
  resetPoTokenSession: vi.fn(),
  warmPoTokenSession: vi.fn(),
}))

vi.mock('../../../src/frame/egress', () => ({ egressFetch: vi.fn() }))

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('catalog context localStorage cache', () => {
  let storage: Map<string, string>
  let queuedIdle: (() => void)[]

  beforeEach(() => {
    vi.resetModules()
    youtube.createCalls = []
    youtube.clients = []
    youtube.configVersion = '2.20261008.00.00'
    youtube.visitorFromServer = 'server-visitor-1'
    youtube.refuses = false
    youtube.answer = undefined
    storage = new Map<string, string>()
    queuedIdle = []
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
      removeItem: (key: string) => { storage.delete(key) },
    })
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => {
      queuedIdle.push(cb)
      return queuedIdle.length
    })
    vi.stubGlobal('fetch', async () => new Response(''))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('persists and validates the identity of the cached catalog context, whatever its age, and keeps an account\'s beside nobody\'s', async () => {
    const mod = await import('../../../src/frame/innertube')
    await settle()
    const now = Date.now()

    const base = {
      v: 1 as const,
      hl: 'en',
      signedIn: true,
      authUser: '1',
      channel: '12345',
      visitorData: 'visitor-abc',
      clientVersion: '2.20261008.00.00',
      gl: 'JP',
      savedAt: now - 1_000,
    }
    mod.writeCachedCatalogContext(base)

    expect(mod.readCachedCatalogContext({ hl: 'en', signedIn: true, authUser: '1', channel: '12345' }, now)).toEqual(base)
    expect(mod.readCachedCatalogContext({ hl: 'ja', signedIn: true, authUser: '1', channel: '12345' }, now)).toBeUndefined()
    expect(mod.readCachedCatalogContext({ hl: 'en', signedIn: false }, now)).toBeUndefined()
    expect(mod.readCachedCatalogContext({ hl: 'en', signedIn: true, authUser: '2', channel: '12345' }, now)).toBeUndefined()
    expect(mod.readCachedCatalogContext({ hl: 'en', signedIn: true, authUser: '1', channel: '99999' }, now)).toBeUndefined()
    expect(mod.readCachedCatalogContext({ hl: 'en', signedIn: true, authUser: '1', channel: '12345' }, base.savedAt + 90 * 24 * 60 * 60 * 1000)).toEqual(base)
    expect(mod.readCachedCatalogContext({ hl: 'en', signedIn: true, authUser: '1', channel: '12345' }, base.savedAt - 1)).toBeUndefined()

    const nobody = { v: 1 as const, hl: 'en', signedIn: false, visitorData: 'visitor-abc', clientVersion: '2.20261008.00.00', savedAt: now - 1_000 }
    mod.writeCachedCatalogContext(nobody)
    expect(mod.readCachedCatalogContext({ hl: 'en', signedIn: false }, now)).toEqual(nobody)
    expect(mod.readCachedCatalogContext({ hl: 'en', signedIn: true, authUser: '1', channel: '12345' }, now)).toEqual(base)
  })

  it('does not call Innertube.create or warmPoTokenSession on module import alone', async () => {
    const botguard = await import('../../../src/frame/botguard')
    const mod = await import('../../../src/frame/innertube')
    await settle()
    expect(youtube.createCalls).toHaveLength(0)
    expect(botguard.warmPoTokenSession).not.toHaveBeenCalled()
    mod.initInnertube()
    await settle()
    expect(youtube.createCalls).not.toHaveLength(0)
  })

  it("asks at once with a session of its own on a first visit, one that names no country, until YouTube's is there", async () => {
    const { VISITOR_DATA_KEY } = await import('../../../src/frame/identity')
    const { realm } = await import('../../../src/frame/realm')
    const read: (string | null)[] = []
    realm.fetch = async (_input, init) => {
      read.push(new Headers(init?.headers).get('X-Goog-Visitor-Id'))
      return new Response('')
    }
    const { promise, resolve: answer } = Promise.withResolvers<void>()
    youtube.answer = promise
    const mod = await import('../../../src/frame/innertube')
    const client = (await mod.catalogInnertube()).session.context.client as unknown as Record<string, unknown>
    expect(youtube.createCalls).toEqual([
      expect.objectContaining({ generate_session_locally: true, retrieve_innertube_config: false, visitor_data: undefined }),
      expect.objectContaining({ generate_session_locally: false, retrieve_innertube_config: true, visitor_data: undefined }),
    ])
    expect(client).toMatchObject({ visitorData: 'local-visitor', configInfo: { appInstallData: WEB_APP_SWITCHES } })
    expect(client).not.toHaveProperty('gl')
    expect(storage.has(VISITOR_DATA_KEY)).toBe(false)
    expect(mod.pendingOwnSession()).toBeDefined()

    // what a visitor watches counts for the one that their page was read as
    mod.warmPlaybackResources()
    await settle()
    expect(read).toEqual([])
    answer()
    await settle()
    expect(client).toMatchObject({ visitorData: 'server-visitor-1', clientVersion: '2.20261008.00.00', configInfo: { appInstallData: 'cfg' } })
    expect(client, "the country of FKN's relay").not.toHaveProperty('gl')
    expect(client.remoteHost, "the address of FKN's relay").toBeUndefined()
    expect(storage.get(VISITOR_DATA_KEY)).toBe('server-visitor-1')
    expect(mod.pendingOwnSession()).toBeUndefined()
    expect(read).toEqual(['server-visitor-1'])
    expect(await mod.catalogInnertube()).toBe(youtube.clients[0])
  })

  it('keeps nothing of a session that YouTube refused', async () => {
    const { realm } = await import('../../../src/frame/realm')
    const read: (string | null)[] = []
    realm.fetch = async (_input, init) => {
      read.push(new Headers(init?.headers).get('X-Goog-Visitor-Id'))
      return new Response('')
    }
    youtube.refuses = true
    const mod = await import('../../../src/frame/innertube')
    await mod.catalogInnertube()
    mod.warmPlaybackResources()
    await settle()
    expect(storage.size).toBe(0)
    expect(read).toEqual(['local-visitor'])
  })

  it('sanitizes canary clientVersion values when applying cached context', async () => {
    const mod = await import('../../../src/frame/innertube')
    mod.initInnertube()
    await settle()
    const client = youtube.clients[0]!
    mod.applyCachedCatalogContext(client as never, {
      v: 1,
      hl: 'en',
      signedIn: false,
      visitorData: 'visitor-sanitized',
      clientVersion: '2.20261008.00.00-canary-exp',
      gl: 'JP',
      savedAt: Date.now(),
    })
    expect(client.session.context.client.clientVersion).toBe(WEB_CLIENT_VERSION)

    mod.applyCachedCatalogContext(client as never, {
      v: 1,
      hl: 'en',
      signedIn: false,
      visitorData: 'visitor-suffix',
      clientVersion: 'canary-prefix-2.20261111.01.02',
      savedAt: Date.now(),
    })
    expect(client.session.context.client.clientVersion).toBe('2.20261111.01.02')
  })

  it('names the country and address that YouTube saw for an account', async () => {
    const mod = await import('../../../src/frame/innertube')
    mod.initInnertube()
    await settle()
    const client = youtube.clients[0]!
    mod.applyCachedCatalogContext(client as never, {
      v: 1,
      hl: 'en',
      signedIn: true,
      visitorData: 'visitor-of-account',
      clientVersion: '2.20261008.00.00',
      gl: 'JP',
      remoteHost: '192.0.2.1',
      savedAt: Date.now(),
    })
    expect(client.session.context.client).toMatchObject({ gl: 'JP', remoteHost: '192.0.2.1' })
  })

  it('hydrates locally when fresh and visitorData matches, skipping /sw.js_data and /config', async () => {
    const { VISITOR_DATA_KEY } = await import('../../../src/frame/identity')
    storage.set(VISITOR_DATA_KEY, 'cached-visitor-1')
    storage.set('yt-client:catalog-context:v1', JSON.stringify({
      v: 1,
      hl: 'en',
      signedIn: false,
      visitorData: 'cached-visitor-1',
      clientVersion: '2.20261008.00.00',
      gl: 'US',
      configData: 'cfg-cached',
      apiKey: 'key-cached',
      userAgent: 'CachedUA/2.0',
      savedAt: Date.now() - 1_000,
    }))

    const mod = await import('../../../src/frame/innertube')
    mod.initInnertube()
    await settle()

    expect(youtube.createCalls).toEqual([{
      retrieve_player: false,
      generate_session_locally: true,
      retrieve_innertube_config: false,
      visitor_data: 'cached-visitor-1',
      user_agent: 'CachedUA/2.0',
    }])
    expect(queuedIdle).toHaveLength(0)
    expect(youtube.clients[0]!.session.context.client).not.toHaveProperty('gl')
    expect(youtube.clients[0]!.session.config_data).toBe('cfg-cached')
    expect(youtube.clients[0]!.session.api_key).toBe('key-cached')
  })

  it.each([
    ['an hour', 61 * 60 * 1000],
    ['a month', 31 * 24 * 60 * 60 * 1000],
  ])('hydrates locally from a context older than %s and runs idle refresh', async (_name, age) => {
    const { VISITOR_DATA_KEY } = await import('../../../src/frame/identity')
    storage.set(VISITOR_DATA_KEY, 'cached-visitor-old')
    storage.set('yt-client:catalog-context:v1', JSON.stringify({
      v: 1,
      hl: 'en',
      signedIn: false,
      visitorData: 'cached-visitor-old',
      clientVersion: '2.20261008.00.00',
      savedAt: Date.now() - age,
    }))

    youtube.visitorFromServer = 'refreshed-visitor-2'
    youtube.configVersion = '2.20261205.00.00'
    const mod = await import('../../../src/frame/innertube')
    mod.initInnertube()
    await settle()

    expect(youtube.createCalls).toHaveLength(1)
    expect(youtube.createCalls[0]!.generate_session_locally).toBe(true)
    expect(youtube.createCalls[0]!.retrieve_innertube_config).toBe(false)
    expect(queuedIdle).toHaveLength(1)

    queuedIdle.shift()!()
    await settle()

    expect(youtube.createCalls).toHaveLength(2)
    expect(youtube.createCalls[1]!.generate_session_locally).toBe(false)
    expect(youtube.createCalls[1]!.retrieve_innertube_config).toBe(true)
    // Preserve live visitorData across background config refresh so minted tokens remain consistent.
    expect(youtube.clients[0]!.session.context.client.visitorData).toBe('cached-visitor-old')
    expect(storage.get(VISITOR_DATA_KEY)).toBe('cached-visitor-old')
    expect(youtube.clients[0]!.session.context.client.clientVersion).toBe('2.20261205.00.00')
  })

  it('drops background refresh writeback when resetIdentity clears VISITOR_DATA_KEY in flight', async () => {
    const { catalogContextKey, VISITOR_DATA_KEY } = await import('../../../src/frame/identity')
    storage.set(VISITOR_DATA_KEY, 'cached-visitor-stale')
    storage.set(catalogContextKey(false), JSON.stringify({
      v: 1,
      hl: 'en',
      signedIn: false,
      visitorData: 'cached-visitor-stale',
      clientVersion: '2.20261008.00.00',
      savedAt: Date.now() - (61 * 60 * 1000),
    }))

    youtube.visitorFromServer = 'stale-refresh-visitor'
    youtube.configVersion = '2.20261205.00.00'
    const mod = await import('../../../src/frame/innertube')
    mod.initInnertube()
    await settle()

    expect(queuedIdle).toHaveLength(1)
    storage.delete(VISITOR_DATA_KEY)
    storage.delete(catalogContextKey(false))

    queuedIdle.shift()!()
    await settle()

    expect(storage.get(VISITOR_DATA_KEY)).toBeUndefined()
    expect(storage.get(catalogContextKey(false))).toBeUndefined()
    expect(youtube.clients[0]!.session.context.client.visitorData).toBe('cached-visitor-stale')
  })

  it('loads a page anew that Back brings to life once another tab made this browser another visitor', async () => {
    const { VISITOR_DATA_KEY } = await import('../../../src/frame/identity')
    const reload = vi.fn()
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('location', { reload })
    await import('../../../src/frame/innertube')
    const leave = () => window.dispatchEvent(new Event('pagehide'))
    const show = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }))

    storage.set(VISITOR_DATA_KEY, 'visitor-1')
    show(false)
    leave()
    show(true)
    expect(reload).not.toHaveBeenCalled()
    leave()
    storage.delete(VISITOR_DATA_KEY)
    show(true)
    expect(reload).toHaveBeenCalledOnce()
  })

  it('bypasses cache when VISITOR_DATA_KEY differs or auth account changes', async () => {
    const { VISITOR_DATA_KEY } = await import('../../../src/frame/identity')
    storage.set(VISITOR_DATA_KEY, 'new-visitor-id')
    storage.set('yt-client:catalog-context:v1', JSON.stringify({
      v: 1,
      hl: 'en',
      signedIn: false,
      visitorData: 'stale-visitor-id',
      clientVersion: '2.20261008.00.00',
      savedAt: Date.now() - 1_000,
    }))

    const mod = await import('../../../src/frame/innertube')
    mod.initInnertube()
    await settle()

    expect(youtube.createCalls).toEqual([
      expect.objectContaining({ generate_session_locally: true, visitor_data: 'new-visitor-id' }),
      expect.objectContaining({ generate_session_locally: false, retrieve_innertube_config: true, visitor_data: 'new-visitor-id' }),
    ])
    expect(youtube.clients[0]!.session.context.client.visitorData).toBe('new-visitor-id')
    expect(storage.get(VISITOR_DATA_KEY)).toBe('new-visitor-id')

    // Switching signed-in account misses signed-out cache too.
    const { realm } = await import('../../../src/frame/realm')
    realm.cookie = 'SAPISID=abc'
    storage.set(AUTH_USER_KEY, '2')
    storage.set(CHANNEL_KEY, '987654')
    mod.resetInnertubeState()
    await mod.catalogInnertube()
    expect(youtube.createCalls.slice(2)).toEqual([
      expect.objectContaining({ generate_session_locally: false, retrieve_innertube_config: true }),
    ])
    const { catalogContextKey } = await import('../../../src/frame/identity')
    const saved = JSON.parse(storage.get(catalogContextKey(true))!) as { signedIn: boolean, authUser?: string, channel?: string }
    expect(saved).toMatchObject({ signedIn: true, authUser: '2', channel: '987654' })
  })
})
