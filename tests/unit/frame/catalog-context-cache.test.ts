import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { AUTH_USER_KEY, CHANNEL_KEY } from '../../../src/engine/signed-in'
import { WEB_CLIENT_VERSION } from '../../../src/sources/youtube/client-version'

type CreateCall = {
  retrieve_player?: boolean
  generate_session_locally?: boolean
  retrieve_innertube_config?: boolean
  visitor_data?: string
  user_agent?: string
}

const youtube = vi.hoisted(() => ({
  createCalls: [] as CreateCall[],
  configVersion: '2.20261008.00.00',
  visitorFromServer: 'server-visitor-1',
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
      const context = {
        client: {
          visitorData: options.generate_session_locally
            ? (options.visitor_data ?? 'local-visitor')
            : youtube.visitorFromServer,
          clientVersion: options.retrieve_innertube_config
            ? youtube.configVersion
            : '2.20260101.00.00',
          clientName: 'WEB',
          hl: options.retrieve_innertube_config ? 'fr' : 'en',
          gl: options.retrieve_innertube_config ? 'US' : undefined,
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

  it('persists and validates identity/TTL of the cached catalog context, and keeps an account\'s beside nobody\'s', async () => {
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
    expect(mod.readCachedCatalogContext({ hl: 'en', signedIn: true, authUser: '1', channel: '12345' }, base.savedAt + mod.CATALOG_CONTEXT_TTL_MS)).toBeUndefined()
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
    expect(youtube.createCalls).toHaveLength(1)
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
    expect(youtube.clients[0]!.session.config_data).toBe('cfg-cached')
    expect(youtube.clients[0]!.session.api_key).toBe('key-cached')
  })

  it('hydrates locally past CATALOG_CONTEXT_REFRESH_MS and runs idle refresh', async () => {
    const { VISITOR_DATA_KEY } = await import('../../../src/frame/identity')
    storage.set(VISITOR_DATA_KEY, 'cached-visitor-old')
    storage.set('yt-client:catalog-context:v1', JSON.stringify({
      v: 1,
      hl: 'en',
      signedIn: false,
      visitorData: 'cached-visitor-old',
      clientVersion: '2.20261008.00.00',
      savedAt: Date.now() - (61 * 60 * 1000),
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

    expect(youtube.createCalls[0]).toMatchObject({
      generate_session_locally: false,
      retrieve_innertube_config: true,
      visitor_data: 'new-visitor-id',
    })

    // Switching signed-in account misses signed-out cache too.
    const { realm } = await import('../../../src/frame/realm')
    realm.cookie = 'SAPISID=abc'
    storage.set(AUTH_USER_KEY, '2')
    storage.set(CHANNEL_KEY, '987654')
    mod.resetInnertubeState()
    await mod.catalogInnertube()
    expect(youtube.createCalls[1]).toMatchObject({
      generate_session_locally: false,
      retrieve_innertube_config: true,
    })
    const { catalogContextKey } = await import('../../../src/frame/identity')
    const saved = JSON.parse(storage.get(catalogContextKey(true))!) as { signedIn: boolean, authUser?: string, channel?: string }
    expect(saved).toMatchObject({ signedIn: true, authUser: '2', channel: '987654' })
  })
})
