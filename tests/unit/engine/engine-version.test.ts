import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { Platform } from '../../../src/engine/platform'
import type { FrameApi } from '../../../src/frame/protocol'

import { AGENT_UNAVAILABLE } from '../../../src/engine/agent-host'
import { AUTH_SOURCE_KEY, AUTH_USER_KEY, CHANNEL_KEY, SIGNED_IN_KEY } from '../../../src/engine/signed-in'

const frameModule = vi.hoisted(() => ({ created: 0, closed: 0 }))
vi.mock('../../../src/frame/index', () => ({
  createDirectFrameApi: () => {
    frameModule.created += 1
    return {} as FrameApi
  },
  closeEngineSessions: () => {
    frameModule.closed += 1
  },
}))

const innertubeState = vi.hoisted(() => ({ resets: 0 }))
vi.mock('../../../src/frame/innertube', () => ({
  initInnertube: () => {},
  resetInnertubeState: () => {
    innertubeState.resets += 1
  },
}))

const watchPageState = vi.hoisted(() => ({ resets: 0 }))
vi.mock('../../../src/frame/watch-page', () => ({
  resetWatchPageState: () => {
    watchPageState.resets += 1
  },
}))

vi.mock('../../../src/frame/botguard', () => ({
  resetPoTokenSession: async () => {},
}))

const askFrame = vi.hoisted(() => ({
  askThroughFrame: async () => new Response('page of youtube.fkn.app'),
  openAskPage: vi.fn(async () => {}),
}))
vi.mock('../../../src/frame/ask-frame', () => askFrame)

describe('starting the in-process local engine', () => {
  const open: MessagePort[] = []
  let openedEgressPorts = 0

  const fakePlatform = (): Platform => ({
    started: async () => {},
    extFetch: async () => null,
    relayFetch: async () => { throw new Error('nothing is relayed here') },
    openEgressPort: () => {
      openedEgressPorts += 1
      const ch = new MessageChannel()
      open.push(ch.port1, ch.port2)
      return ch.port2
    },
    promptInstall: async () => false,
    browserSession: {} as Platform['browserSession'],
    abortEgress: () => {},
  })

  const fakeAgentHost = (signedIn: boolean) => {
    const ch = new MessageChannel()
    open.push(ch.port1, ch.port2)
    return {
      host: { openBridge: () => ch.port2, stop: () => {}, onInstalled: () => () => {}, isInstalled: () => true, signedIn },
      answerCookie: (answer: (id: number) => { result?: string, error?: string } | undefined) => {
        ch.port1.addEventListener('message', (event) => {
          const request = event.data as { id?: number, method?: string }
          if (request.method !== 'cookie' || typeof request.id !== 'number') return
          const reply = answer(request.id)
          if (reply) ch.port1.postMessage({ id: request.id, ...reply })
        })
        ch.port1.start()
      },
    }
  }

  const installHost = (stored: Record<string, string> = {}) => {
    vi.stubGlobal('document', { documentElement: { dataset: {} } })
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored[key] ?? null,
      removeItem: (key: string) => { delete stored[key] },
    })
    return stored
  }

  beforeEach(() => {
    vi.resetModules()
    vi.stubGlobal('location', { hostname: 'ftube.fkn.app' })
    askFrame.openAskPage.mockClear()
    frameModule.created = 0
    frameModule.closed = 0
    innertubeState.resets = 0
    watchPageState.resets = 0
    openedEgressPorts = 0
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    for (const port of open.splice(0)) port.close()
  })

  it('signed out, starts directly and returns the FrameApi handle', async () => {
    installHost()
    const { host } = fakeAgentHost(false)
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({ platform: fakePlatform(), agentHost: host, direct: true })
    expect(handle.signedIn).toBe(false)
    expect(frameModule.created).toBe(1)
    handle.close()
    expect(frameModule.closed).toBe(1)
  })

  it.each([
    ['https://ftube.fkn.app', 'page of youtube.fkn.app'],
    ['https://youtube.fkn.app', 'own fetch'],
    ['https://06jdlc3z1v7m2dldzfx50mth7p.sdbx.app', 'extension'],
  ])('signed out on %s, asks YouTube for lists by its own way: %s (APP-2310, APP-2332)', async (origin, way) => {
    installHost()
    vi.stubGlobal('location', { origin, hostname: new URL(origin).hostname })
    const direct = vi.fn(async () => new Response('own fetch'))
    vi.stubGlobal('fetch', direct)
    const extFetch = vi.fn(async () => ({ status: 200, statusText: '', headers: [], body: new Response('extension').body }))
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({ platform: { ...fakePlatform(), extFetch }, agentHost: fakeAgentHost(false).host, direct: true })
    const { realm } = await import('../../../src/frame/realm')
    for (const send of [realm.fetch, realm.anonymousFetch]) {
      expect(await (await send('https://www.youtube.com/youtubei/v1/browse', { method: 'POST', body: '{}' })).text()).toBe(way)
      expect(await (await send('https://www.youtube.com/api/timedtext?v=x')).text()).toBe('own fetch')
    }
    handle.close()
  })

  it.each([
    ['https://ftube.fkn.app', false, true, 1],
    ['https://ftube.fkn.app', false, false, 0],
    ['https://ftube.fkn.app', true, true, 0],
    ['https://youtube.fkn.app', false, true, 0],
  ])('opens the page that lists go through ahead of them: on %s, signed in %s, direct %s, %s times', async (origin, signedIn, direct, times) => {
    installHost(signedIn ? { [SIGNED_IN_KEY]: '1' } : {})
    vi.stubGlobal('location', { origin, hostname: new URL(origin).hostname })
    const { host, answerCookie } = fakeAgentHost(signedIn)
    answerCookie(() => ({ result: 'SAPISID=abc/def' }))
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({ platform: fakePlatform(), agentHost: host, direct })
    expect(handle.signedIn).toBe(signedIn)
    expect(askFrame.openAskPage).toHaveBeenCalledTimes(times)
    handle.close()
  })

  it('signed in, boots on the FKN page cookies when they hold a session', async () => {
    const stored = installHost({ [SIGNED_IN_KEY]: '1' })
    const { host, answerCookie } = fakeAgentHost(true)
    answerCookie(() => ({ result: 'PREF=f6=40000000; SAPISID=abc/def' }))
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({ platform: fakePlatform(), agentHost: host, direct: true })
    expect(handle.signedIn).toBe(true)
    const { realm } = await import('../../../src/frame/realm')
    expect(realm.cookie).toBe('PREF=f6=40000000; SAPISID=abc/def')
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    handle.close()
  })

  it('a preference alone does not prove sign-out or grant access', async () => {
    const stored = installHost({ [SIGNED_IN_KEY]: '1' })
    const { host, answerCookie } = fakeAgentHost(true)
    answerCookie(() => ({ result: 'PREF=f6=40000000' }))
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({ platform: fakePlatform(), agentHost: host, direct: true })
    expect(handle.signedIn).toBe(false)
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    handle.close()
  })

  it.each(['', 'PREF=synthetic', 'SAPISID=; PREF=synthetic'])('recovers an already installed cloud page after a late restore from "%s"', async initial => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const stored = installHost({ [SIGNED_IN_KEY]: '1', [CHANNEL_KEY]: '7878', [AUTH_USER_KEY]: '2' })
    const reload = vi.fn()
    vi.stubGlobal('location', { hostname: 'ftube.fkn.app', reload })
    let snapshot = initial
    const agent = await import('../../../src/frame/agent')
    const read = vi.spyOn(agent, 'pageCookie').mockImplementation(async () => snapshot)
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const { realm } = await import('../../../src/frame/realm')
    const pending = startLocalEngine({ platform: fakePlatform(), agentHost: fakeAgentHost(true).host, direct: false })
    await vi.advanceTimersByTimeAsync(1_500)
    const handle = await pending
    try {
      expect(handle.signedIn).toBe(false)
      expect(realm.cookie).toBeUndefined()
      expect(stored).toEqual({ [SIGNED_IN_KEY]: '1', [CHANNEL_KEY]: '7878', [AUTH_USER_KEY]: '2' })
      // The persistent store's final recovery can update the same document around 12 seconds after attachment.
      await vi.advanceTimersByTimeAsync(10_600)
      expect(reload).not.toHaveBeenCalled()
      snapshot = 'SAPISID=synthetic'
      await vi.advanceTimersByTimeAsync(1_500)
      expect(reload).toHaveBeenCalledTimes(1)
      expect(read.mock.calls.length).toBeLessThanOrEqual(6)
      expect(realm.cookie).toBeUndefined()
      expect(stored[SIGNED_IN_KEY]).toBe('1')
    } finally {
      handle.close()
    }
  })

  it('signed in, a page that is unavailable boots signed out and keeps yt-client:signed-in', async () => {
    const stored = installHost({ [SIGNED_IN_KEY]: '1' })
    const { host, answerCookie } = fakeAgentHost(true)
    answerCookie(() => ({ error: AGENT_UNAVAILABLE }))
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({ platform: fakePlatform(), agentHost: host, direct: true })
    expect(handle.signedIn).toBe(false)
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    handle.close()
  })

  it('signed in, a page that never answers boots signed out once its wait runs out, keeping yt-client:signed-in', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const stored = installHost({ [SIGNED_IN_KEY]: '1' })
    const { host, answerCookie } = fakeAgentHost(true)
    const asked: number[] = []
    answerCookie((id) => {
      asked.push(id)
      return undefined
    })
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const pending = startLocalEngine({ platform: fakePlatform(), agentHost: host, direct: true })
    for (let tries = 0; tries < 500 && asked.length === 0; tries++) await new Promise((resolve) => setImmediate(resolve))
    expect(asked).toHaveLength(1)
    let resolved = false
    void pending.then(() => { resolved = true })
    await vi.advanceTimersByTimeAsync(29_999)
    expect(resolved).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const handle = await pending
    expect(handle.signedIn).toBe(false)
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    handle.close()
  })

  it.each(['current', 'replaced'] as const)('applies a delayed account result to its own engine only (%s)', async (owner) => {
    const stored = installHost({ [SIGNED_IN_KEY]: '1' })
    const agent = await import('../../../src/frame/agent')
    const { accountsListAnswer } = await import('../fixtures/accounts-list')
    let finish!: () => void
    const pending = new Promise<void>(resolve => { finish = resolve })
    const reply = vi.spyOn(agent, 'pageFetch').mockImplementation(async () => {
      await pending
      const body = JSON.stringify(accountsListAnswer([], { loggedOut: true }))
      return { status: 200, statusText: 'OK', headers: [], body: new TextEncoder().encode(body).buffer }
    })
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const { realm } = await import('../../../src/frame/realm')
    const boot = async () => {
      const { host, answerCookie } = fakeAgentHost(stored[SIGNED_IN_KEY] === '1')
      answerCookie(() => ({ result: 'PREF=f6=40000000; SAPISID=abc/def' }))
      return startLocalEngine({ platform: fakePlatform(), agentHost: host, direct: false })
    }
    let current = await boot()
    try {
      expect(current.signedIn).toBe(true)
      const lookup = realm.fetch('https://www.youtube.com/youtubei/v1/account/accounts_list', { method: 'POST', body: '{}' })
      await vi.waitFor(() => expect(reply).toHaveBeenCalledOnce())
      if (owner === 'replaced') {
        current.close()
        current = await boot()
      }
      finish()
      await lookup
      // The startup snapshot stays true. Only the active engine may clear the
      // account indication for this page and determine how the next page starts.
      expect(current.signedIn).toBe(true)
      expect(realm.signedOut).toBe(owner === 'current')
      expect(stored[SIGNED_IN_KEY]).toBe(owner === 'current' ? undefined : '1')
      current.close()
      current = await boot()
      expect(current.signedIn).toBe(owner === 'replaced')
    } finally {
      finish()
      current.close()
      reply.mockRestore()
    }
  })

  it('prevents a superseded startLocalEngine generation from mutating globals or tearing down live state', async () => {
    const stored = installHost({ [SIGNED_IN_KEY]: '1' })
    const cookieQueue: string[] = []
    const pendingPorts: { port: MessagePort, id: number }[] = []
    const host = {
      openBridge: () => {
        const ch = new MessageChannel()
        open.push(ch.port1, ch.port2)
        ch.port1.addEventListener('message', (event) => {
          const request = event.data as { id?: number, method?: string }
          if (request.method !== 'cookie' || typeof request.id !== 'number') return
          if (cookieQueue.length > 0) {
            ch.port1.postMessage({ id: request.id, result: cookieQueue.shift() })
          } else {
            pendingPorts.push({ port: ch.port1, id: request.id })
          }
        })
        ch.port1.start()
        return ch.port2
      },
      stop: () => {},
      onInstalled: () => () => {},
      isInstalled: () => true,
      signedIn: true,
    }
    const platform = fakePlatform()
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const { realm } = await import('../../../src/frame/realm')

    let firstCurrent = true
    const first = startLocalEngine({ platform, agentHost: host, direct: true, isCurrent: () => firstCurrent })
    const firstRejection = expect(first).rejects.toThrow('yt-client: engine start superseded')
    await vi.waitFor(() => expect(pendingPorts).toHaveLength(1))

    firstCurrent = false
    cookieQueue.push('PREF=f6=40000000; SAPISID=live/new')
    const secondHandle = await startLocalEngine({ platform, agentHost: host, direct: true, isCurrent: () => true })
    expect(secondHandle.signedIn).toBe(true)
    const liveFetch = realm.fetch
    expect(realm.cookie).toBe('PREF=f6=40000000; SAPISID=live/new')
    expect(stored[SIGNED_IN_KEY]).toBe('1')

    pendingPorts[0]!.port.postMessage({ id: pendingPorts[0]!.id, result: 'PREF=f6=40000000' })
    await firstRejection
    expect(realm.cookie).toBe('PREF=f6=40000000; SAPISID=live/new')
    expect(realm.fetch).toBe(liveFetch)
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(openedEgressPorts).toBe(0)
    expect(frameModule.closed).toBe(0)
    expect(innertubeState.resets).toBe(0)
    expect(watchPageState.resets).toBe(0)

    secondHandle.close()
    expect(frameModule.closed).toBe(1)
    expect(innertubeState.resets).toBe(1)
    expect(watchPageState.resets).toBe(1)
  })

  it('browser-session mode boots from extension cookies, waits for late exposure, retries BackgroundStoppedError, and routes session calls through pageFetch', async () => {
    const stored = installHost({ [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'browser' })
    const { host, answerCookie } = fakeAgentHost(false)
    const agentCookieAsked = vi.fn()
    answerCookie(() => {
      agentCookieAsked()
      return { result: 'SAPISID=wrong' }
    })

    const pageFetch = vi.fn(async (_url: string, _req: unknown) => ({
      status: 200,
      statusText: 'OK',
      headers: [['content-type', 'application/json']] as [string, string][],
      body: new TextEncoder().encode('{"ok":true}').buffer as ArrayBuffer,
    }))
    let exposed = false
    const cookie = vi.fn(async ({ name }: { url: string, name: string }) => {
      if (name === 'LOGIN_INFO') return { name, value: 'login-val' }
      if (name === '__Secure-3PAPISID') return { name, value: 'sec3p/val' }
      return null
    })
    cookie
      .mockRejectedValueOnce(Object.assign(new Error('worker stopped'), { name: 'BackgroundStoppedError' }))
      .mockResolvedValueOnce({ name: 'LOGIN_INFO', value: 'login-val' })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ name: '__Secure-3PAPISID', value: 'sec3p/val' })

    const platform: Platform = {
      ...fakePlatform(),
      browserSession: {
        requestNetwork: async () => [{ allow: true }],
        cookie,
        fetch: async () => new Response(null),
        isExposed: () => exposed,
        waitForExposure: async () => {
          exposed = true
          return true
        },
        isPermissionDenied: (error) => error instanceof Error && error.name === 'PermissionDeniedError',
        isBackgroundStopped: (error) => error instanceof Error && error.name === 'BackgroundStoppedError',
        pageFetch,
      },
    }

    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({ platform, agentHost: host, direct: true })
    expect(handle.signedIn).toBe(true)
    expect(agentCookieAsked).not.toHaveBeenCalled()
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(stored[AUTH_SOURCE_KEY]).toBe('browser')
    const { realm } = await import('../../../src/frame/realm')
    expect(realm.cookie).toBe('SAPISID=sec3p/val')

    const response = await realm.fetch('https://www.youtube.com/youtubei/v1/browse', {
      method: 'POST',
      headers: { authorization: 'SAPISIDHASH 1_x' },
      body: '{}',
    })
    expect(await response.json()).toEqual({ ok: true })
    expect(pageFetch).toHaveBeenCalledOnce()
    handle.close()
  })

  it('browser-session mode keeps the saved choice on incomplete reads, and clears it on PermissionDeniedError', async () => {
    const missingLoginStore = installHost({ [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'browser' })
    const { host } = fakeAgentHost(false)
    const { startLocalEngine } = await import('../../../__yt_engine__/local')

    const missingHandle = await startLocalEngine({
      platform: {
        ...fakePlatform(),
        browserSession: {
          requestNetwork: async () => [{ allow: true }],
          cookie: async ({ name }) => (name === 'SAPISID' ? { name, value: 'only-sapisid' } : null),
          fetch: async () => new Response(null),
          isExposed: () => true,
          waitForExposure: async () => true,
          isPermissionDenied: (error) => error instanceof Error && error.name === 'PermissionDeniedError',
          isBackgroundStopped: () => false,
          pageFetch: async () => ({ status: 200, statusText: 'OK', headers: [], body: new ArrayBuffer(0) }),
        },
      },
      agentHost: host,
      direct: true,
    })
    expect(missingHandle.signedIn).toBe(false)
    expect(missingLoginStore[SIGNED_IN_KEY]).toBe('1')
    expect(missingLoginStore[AUTH_SOURCE_KEY]).toBe('browser')
    missingHandle.close()

    vi.resetModules()
    const deniedStore = installHost({ [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'browser' })
    const { startLocalEngine: startAfterDeny } = await import('../../../__yt_engine__/local')
    const deniedHandle = await startAfterDeny({
      platform: {
        ...fakePlatform(),
        browserSession: {
          requestNetwork: async () => [{ allow: true }],
          cookie: async () => { throw Object.assign(new Error('denied'), { name: 'PermissionDeniedError' }) },
          fetch: async () => new Response(null),
          isExposed: () => true,
          waitForExposure: async () => true,
          isPermissionDenied: (error) => error instanceof Error && error.name === 'PermissionDeniedError',
          isBackgroundStopped: () => false,
          pageFetch: async () => ({ status: 200, statusText: 'OK', headers: [], body: new ArrayBuffer(0) }),
        },
      },
      agentHost: fakeAgentHost(false).host,
      direct: true,
    })
    expect(deniedHandle.signedIn).toBe(false)
    expect(deniedStore[SIGNED_IN_KEY]).toBeUndefined()
    expect(deniedStore[AUTH_SOURCE_KEY]).toBeUndefined()
    deniedHandle.close()

    vi.resetModules()
    const unexposedStore = installHost({ [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'browser' })
    const { startLocalEngine: startUnexposed } = await import('../../../__yt_engine__/local')
    const unexposedHandle = await startUnexposed({
      platform: {
        ...fakePlatform(),
        browserSession: {
          requestNetwork: async () => [{ allow: true }],
          cookie: async () => null,
          fetch: async () => new Response(null),
          isExposed: () => false,
          waitForExposure: async () => false,
          isPermissionDenied: () => false,
          isBackgroundStopped: () => false,
          pageFetch: async () => ({ status: 200, statusText: 'OK', headers: [], body: new ArrayBuffer(0) }),
        },
      },
      agentHost: fakeAgentHost(false).host,
      direct: true,
    })
    expect(unexposedHandle.signedIn).toBe(false)
    expect(unexposedStore[SIGNED_IN_KEY]).toBe('1')
    expect(unexposedStore[AUTH_SOURCE_KEY]).toBe('browser')
    unexposedHandle.close()
  })

  it.each(['empty', 'partial', 'unavailable'] as const)('rechecks a browser snapshot (%s) after restart without asking for permission twice', async initial => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const stored = installHost({ [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'browser', [CHANNEL_KEY]: '42' })
    const reload = vi.fn()
    vi.stubGlobal('location', { hostname: 'ftube.fkn.app', reload })
    let ready = false
    const grant = vi.fn(async () => [{ allow: true }])
    const cookie = vi.fn<Platform['browserSession']['cookie']>(async ({ name }) => {
      if (!ready && initial === 'unavailable') throw new TypeError('unavailable')
      if (name === 'LOGIN_INFO' && (ready || initial === 'partial')) return { name, value: 'synthetic' }
      if (name === 'SAPISID' && ready) return { name, value: 'synthetic' }
      return null
    })
    const platform = fakePlatform()
    platform.browserSession = { ...platform.browserSession, isExposed: () => true, requestNetwork: grant, cookie }
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({ platform, agentHost: fakeAgentHost(false).host, direct: false })
    try {
      expect(handle.signedIn).toBe(false)
      expect(stored[AUTH_SOURCE_KEY]).toBe('browser')
      expect(stored[CHANNEL_KEY]).toBe('42')
      expect(reload).not.toHaveBeenCalled()
      ready = true
      await vi.advanceTimersByTimeAsync(5_000)
      expect(reload).toHaveBeenCalledTimes(1)
      expect(grant).toHaveBeenCalledTimes(1)
      expect(cookie).toHaveBeenCalledTimes(6)
      expect(stored[SIGNED_IN_KEY]).toBe('1')
    } finally {
      handle.close()
    }
  })

  it.each(['empty', 'partial', 'failed', 'revoked'] as const)('distinguishes a cleared browser jar from an incomplete read (%s)', async outcome => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const saved = { [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'browser', [AUTH_USER_KEY]: '1', [CHANNEL_KEY]: '42' }
    const stored = installHost({ ...saved })
    const reload = vi.fn()
    vi.stubGlobal('location', { hostname: 'ftube.fkn.app', reload })
    const grant = vi.fn(async () => [{ allow: true }])
    const denied = new Error('permission revoked')
    let initial = true
    const platform = fakePlatform()
    platform.browserSession = {
      ...platform.browserSession, isExposed: () => true, requestNetwork: grant,
      isPermissionDenied: error => error === denied,
      cookie: async ({ name }) => {
        if (initial) return null
        if (outcome === 'revoked') throw denied
        if (outcome === 'failed') throw new TypeError('unavailable')
        return outcome === 'partial' && name === 'LOGIN_INFO' ? { name, value: 'synthetic' } : null
      },
    }
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({ platform, agentHost: fakeAgentHost(false).host, direct: false })
    try {
      initial = false
      expect(handle.signedIn).toBe(false)
      expect(stored).toEqual(saved)
      await vi.advanceTimersByTimeAsync(12_500)
      expect(stored).toEqual(outcome === 'revoked' ? {} : saved)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(stored).toEqual(outcome === 'revoked' || outcome === 'empty' ? {} : saved)
      expect(grant).toHaveBeenCalledOnce()
      expect(reload).not.toHaveBeenCalled()
    } finally {
      handle.close()
    }
  })

  it('does not let the last empty read from before suspension sign out the returning tab', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const stored = installHost({ [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'browser' })
    const page = new EventTarget()
    vi.stubGlobal('window', page)
    const reload = vi.fn()
    vi.stubGlobal('location', { hostname: 'ftube.fkn.app', reload })
    const late = Promise.withResolvers<void>()
    let state: 'empty' | 'pending' | 'ready' = 'empty'
    const platform = fakePlatform()
    platform.browserSession = {
      ...platform.browserSession, isExposed: () => true, requestNetwork: async () => [{ allow: true }],
      cookie: async ({ name }) => {
        if (state === 'ready') return { name, value: 'synthetic' }
        if (state === 'pending') await late.promise
        return null
      },
    }
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({ platform, agentHost: fakeAgentHost(false).host, direct: false })
    try {
      await vi.advanceTimersByTimeAsync(12_900)
      state = 'pending'
      await vi.advanceTimersByTimeAsync(100)
      page.dispatchEvent(new Event('pageshow'))
      state = 'ready'
      late.resolve()
      await vi.advanceTimersByTimeAsync(1_000)
      expect(stored[SIGNED_IN_KEY]).toBe('1')
      expect(reload).toHaveBeenCalledOnce()
    } finally {
      handle.close()
    }
  })

  it.each(['source', 'channel', 'account', 'close', 'replacement', 'sign-out'] as const)('discards an outstanding browser recovery after %s', async change => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const stored = installHost({ [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'browser', [AUTH_USER_KEY]: '1', [CHANNEL_KEY]: '42' })
    const reload = vi.fn()
    vi.stubGlobal('location', { hostname: 'ftube.fkn.app', reload })
    const platform = fakePlatform()
    const wait = Promise.withResolvers<void>()
    const denied = new Error('late denial')
    let initial = true
    const cookie = vi.fn<Platform['browserSession']['cookie']>(async ({ name }) => {
      if (initial) return null
      await wait.promise
      if (change === 'source' || change === 'channel') throw denied
      return { name, value: 'synthetic' }
    })
    platform.browserSession = {
      ...platform.browserSession, isExposed: () => true, requestNetwork: async () => [{ allow: true }],
      cookie, isPermissionDenied: error => error === denied,
    }
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const start = () => startLocalEngine({ platform, agentHost: fakeAgentHost(false).host, direct: false })
    const handle = await start()
    let next: typeof handle | undefined
    try {
      initial = false
      await vi.advanceTimersByTimeAsync(501)
      expect(cookie).toHaveBeenCalledTimes(6)
      if (change === 'source') delete stored[AUTH_SOURCE_KEY]
      if (change === 'channel') stored[CHANNEL_KEY] = '43'
      if (change === 'account') stored[AUTH_USER_KEY] = '2'
      if (change === 'close') handle.close()
      if (change === 'replacement') {
        initial = true
        next = await start()
      }
      if (change === 'sign-out') delete stored[SIGNED_IN_KEY]
      const expected = { ...stored }
      wait.resolve()
      await vi.advanceTimersByTimeAsync(1_000)
      expect(stored).toEqual(expected)
      expect(reload).not.toHaveBeenCalled()
    } finally {
      wait.resolve()
      handle.close()
      next?.close()
    }
  })

  it('rechecks a late, initially empty extension on wake with its existing grant', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    installHost({ [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'browser' })
    const page = new EventTarget()
    vi.stubGlobal('window', page)
    const reload = vi.fn()
    vi.stubGlobal('location', { hostname: 'ftube.fkn.app', reload })
    let exposed = false
    let ready = false
    const grant = vi.fn(async () => [{ allow: true }])
    const late = Promise.withResolvers<boolean>()
    const platform = fakePlatform()
    platform.browserSession = {
      ...platform.browserSession, isExposed: () => exposed, requestNetwork: grant,
      waitForExposure: async ms => ms === 1_500 ? false : late.promise,
      cookie: async ({ name }) => ready ? { name, value: 'synthetic' } : null,
    }
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({ platform, agentHost: fakeAgentHost(false).host, direct: false })
    try {
      expect(grant).not.toHaveBeenCalled()
      exposed = true
      late.resolve(true)
      await vi.advanceTimersByTimeAsync(600)
      expect(grant).toHaveBeenCalledOnce()
      expect(reload).not.toHaveBeenCalled()
      ready = true
      page.dispatchEvent(new Event('pageshow'))
      await vi.advanceTimersByTimeAsync(30_000)
      expect(grant).toHaveBeenCalledOnce()
      expect(reload).toHaveBeenCalledOnce()
    } finally {
      handle.close()
    }
  })

  it('re-verifies the extension network grant before reading cookies, retries BackgroundStoppedError, and clears auth on deny', async () => {
    const stored = installHost({ [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'browser' })
    const { host } = fakeAgentHost(false)
    const requestNetwork = vi.fn<Platform['browserSession']['requestNetwork']>()
      .mockRejectedValueOnce(Object.assign(new Error('stopped'), { name: 'BackgroundStoppedError' }))
      .mockResolvedValueOnce([{ allow: true }])
    const cookie = vi.fn<Platform['browserSession']['cookie']>(async ({ name }) => {
      if (name === 'LOGIN_INFO') return { name, value: 'login-val' }
      if (name === 'SAPISID') return { name, value: 'sap-val' }
      return null
    })

    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({
      platform: {
        ...fakePlatform(),
        browserSession: {
          requestNetwork,
          cookie,
          fetch: async () => new Response(null),
          isExposed: () => true,
          waitForExposure: async () => true,
          isPermissionDenied: (error) => error instanceof Error && error.name === 'PermissionDeniedError',
          isBackgroundStopped: (error) => error instanceof Error && error.name === 'BackgroundStoppedError',
          pageFetch: async () => ({ status: 200, statusText: 'OK', headers: [], body: new ArrayBuffer(0) }),
        },
      },
      agentHost: host,
      direct: true,
    })
    expect(requestNetwork).toHaveBeenCalledTimes(2)
    expect(requestNetwork).toHaveBeenLastCalledWith(['www.youtube.com'], 'Use your YouTube session on this browser in FTube')
    expect(handle.signedIn).toBe(true)
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    handle.close()

    vi.resetModules()
    const deniedStore = installHost({ [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'browser' })
    const deniedCookie = vi.fn<Platform['browserSession']['cookie']>()
    const { startLocalEngine: startDenied } = await import('../../../__yt_engine__/local')
    const deniedHandle = await startDenied({
      platform: {
        ...fakePlatform(),
        browserSession: {
          requestNetwork: async () => [{ allow: false }],
          cookie: deniedCookie,
          fetch: async () => new Response(null),
          isExposed: () => true,
          waitForExposure: async () => true,
          isPermissionDenied: () => false,
          isBackgroundStopped: () => false,
          pageFetch: async () => ({ status: 200, statusText: 'OK', headers: [], body: new ArrayBuffer(0) }),
        },
      },
      agentHost: fakeAgentHost(false).host,
      direct: true,
    })
    expect(deniedHandle.signedIn).toBe(false)
    expect(deniedCookie).not.toHaveBeenCalled()
    expect(deniedStore[SIGNED_IN_KEY]).toBeUndefined()
    expect(deniedStore[AUTH_SOURCE_KEY]).toBeUndefined()
    deniedHandle.close()
  })

  it('bounds browser-session boot at 30 s, reloads on late allow, and clears auth on late deny', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const reload = vi.fn()
    vi.stubGlobal('location', { hostname: 'ftube.fkn.app', reload })
    const stored = installHost({ [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'browser' })
    let resolveAsk!: (value: { allow: boolean }[]) => void
    const { startLocalEngine } = await import('../../../__yt_engine__/local')

    const pending = startLocalEngine({
      platform: {
        ...fakePlatform(),
        browserSession: {
          requestNetwork: () => new Promise((resolve) => { resolveAsk = resolve }),
          cookie: async ({ name }) => (name === 'LOGIN_INFO' ? { name, value: 'l' } : name === 'SAPISID' ? { name, value: 's' } : null),
          fetch: async () => new Response(null),
          isExposed: () => true,
          waitForExposure: async () => true,
          isPermissionDenied: () => false,
          isBackgroundStopped: () => false,
          pageFetch: async () => ({ status: 200, statusText: 'OK', headers: [], body: new ArrayBuffer(0) }),
        },
      },
      agentHost: fakeAgentHost(false).host,
      direct: true,
    })
    await vi.advanceTimersByTimeAsync(30_000)
    const handle = await pending
    expect(handle.signedIn).toBe(false)
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(stored[AUTH_SOURCE_KEY]).toBe('browser')
    expect(reload).not.toHaveBeenCalled()

    resolveAsk([{ allow: true }])
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    handle.close()

    vi.resetModules()
    const reload2 = vi.fn()
    vi.stubGlobal('location', { hostname: 'ftube.fkn.app', reload: reload2 })
    const stored2 = installHost({ [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'browser' })
    let resolveDeny!: (value: { allow: boolean }[]) => void
    const { startLocalEngine: startSecond } = await import('../../../__yt_engine__/local')
    const pending2 = startSecond({
      platform: {
        ...fakePlatform(),
        browserSession: {
          requestNetwork: () => new Promise((resolve) => { resolveDeny = resolve }),
          cookie: async () => null,
          fetch: async () => new Response(null),
          isExposed: () => true,
          waitForExposure: async () => true,
          isPermissionDenied: () => false,
          isBackgroundStopped: () => false,
          pageFetch: async () => ({ status: 200, statusText: 'OK', headers: [], body: new ArrayBuffer(0) }),
        },
      },
      agentHost: fakeAgentHost(false).host,
      direct: true,
    })
    await vi.advanceTimersByTimeAsync(30_000)
    const handle2 = await pending2
    resolveDeny([{ allow: false }])
    await vi.waitFor(() => expect(stored2[SIGNED_IN_KEY]).toBeUndefined())
    expect(stored2[AUTH_SOURCE_KEY]).toBeUndefined()
    expect(reload2).not.toHaveBeenCalled()
    handle2.close()
  })

  it('recovers browser-session auth via reload when extension exposure arrives late after the 1.5 s boot window', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { hostname: 'ftube.fkn.app', reload })
    const stored = installHost({ [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'browser' })
    let exposed = false
    let resolveLateExposure!: (value: boolean) => void
    let waitCalls = 0
    const { startLocalEngine } = await import('../../../__yt_engine__/local')

    const handle = await startLocalEngine({
      platform: {
        ...fakePlatform(),
        browserSession: {
          requestNetwork: async () => [{ allow: true }],
          cookie: async ({ name }) => (name === 'LOGIN_INFO' ? { name, value: 'l' } : name === 'SAPISID' ? { name, value: 's' } : null),
          fetch: async () => new Response(null),
          isExposed: () => exposed,
          waitForExposure: async () => {
            waitCalls += 1
            if (waitCalls === 1) return false
            return await new Promise<boolean>((resolve) => { resolveLateExposure = resolve })
          },
          isPermissionDenied: () => false,
          isBackgroundStopped: () => false,
          pageFetch: async () => ({ status: 200, statusText: 'OK', headers: [], body: new ArrayBuffer(0) }),
        },
      },
      agentHost: fakeAgentHost(false).host,
      direct: true,
    })
    expect(handle.signedIn).toBe(false)
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(waitCalls).toBe(2)

    exposed = true
    resolveLateExposure(true)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    handle.close()
  })

  it('clears browser-session auth when a mid-session pageFetch throws PermissionDeniedError', async () => {
    const stored = installHost({ [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'browser' })
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({
      platform: {
        ...fakePlatform(),
        browserSession: {
          requestNetwork: async () => [{ allow: true }],
          cookie: async ({ name }) => (name === 'LOGIN_INFO' ? { name, value: 'l' } : name === 'SAPISID' ? { name, value: 's' } : null),
          fetch: async () => new Response(null),
          isExposed: () => true,
          waitForExposure: async () => true,
          isPermissionDenied: (error) => error instanceof Error && error.name === 'PermissionDeniedError',
          isBackgroundStopped: () => false,
          pageFetch: async () => { throw Object.assign(new Error('revoked'), { name: 'PermissionDeniedError' }) },
        },
      },
      agentHost: fakeAgentHost(false).host,
      direct: true,
    })
    expect(handle.signedIn).toBe(true)
    const { realm } = await import('../../../src/frame/realm')
    await expect(realm.fetch('https://www.youtube.com/youtubei/v1/browse', { method: 'POST', body: '{}' })).rejects.toThrow('revoked')
    expect(realm.signedOut).toBe(true)
    expect(stored[SIGNED_IN_KEY]).toBeUndefined()
    expect(stored[AUTH_SOURCE_KEY]).toBeUndefined()
    handle.close()
  })

  it('skips browser-session reads cleanly while keeping stored flags when the extension is outdated', async () => {
    const stored = installHost({ [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'browser' })
    const requestNetwork = vi.fn()
    const cookie = vi.fn()
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({
      platform: {
        ...fakePlatform(),
        browserSession: {
          requestNetwork,
          cookie,
          fetch: async () => new Response(null),
          isExposed: () => true,
          isOutdated: () => true,
          isUsable: () => false,
          waitForExposure: async () => false,
          isPermissionDenied: () => false,
          isBackgroundStopped: () => false,
          pageFetch: async () => ({ status: 200, statusText: 'OK', headers: [], body: new ArrayBuffer(0) }),
        } as Platform['browserSession'],
      },
      agentHost: fakeAgentHost(false).host,
      direct: true,
    })
    expect(handle.signedIn).toBe(false)
    expect(requestNetwork).not.toHaveBeenCalled()
    expect(cookie).not.toHaveBeenCalled()
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(stored[AUTH_SOURCE_KEY]).toBe('browser')
    handle.close()
  })
})
