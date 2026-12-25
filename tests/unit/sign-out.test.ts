import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { AUTH_SOURCE_KEY, AUTH_USER_KEY, CHANNEL_KEY, FOLLOW_KEY, SIGNED_IN_KEY } from '../../src/engine/signed-in'
import { BRAND_PAGE_ID } from './fixtures/accounts-list'

const calls: string[] = []
const resetIdentity = vi.fn(async () => { calls.push('reset identity') })
const flagAtReset: (string | null)[] = []
const resetEngine = vi.fn(() => {
  calls.push('reset engine')
  flagAtReset.push(localStorage.getItem(SIGNED_IN_KEY))
})
const stopAgentHost = vi.fn(() => { calls.push('detach the page') })
const iframe = { remove: () => { calls.push('remove the frame') } }
const clearCookies = vi.fn(async () => { calls.push('clear cookies') })
const attachFrame = vi.fn(async (options: { cookies: string }) => {
  calls.push(`attach ${options.cookies}`)
  return { clearCookies }
})

vi.mock('../../src/components/ui/toast', () => ({ showToast: vi.fn(), dismissToast: vi.fn(), TOAST_DISMISS_MS: 5_000 }))
vi.mock('../../src/engine/client', () => ({ startEngine: async () => ({ resetIdentity }), resetEngine }))
vi.mock('../../src/engine/agent-host', () => ({
  mountHiddenFrame: () => iframe,
  stopAgentHost,
  isAgentAwaitingConsent: () => false,
  getAgentState: () => 'idle',
  onAgentState: () => () => {},
}))
vi.mock('../../src/engine/platform', () => ({
  startPlatform: async () => ({}),
  loadedLib: () => ({
    attachFrame,
    isLocatorInvalid: () => false,
    isLocatorUnsupported: () => false,
    isPermissionDenied: () => false,
  }),
}))

type Listener = (event: { data: unknown }) => void

// every module instance is a tab: a message reaches every other instance's channel of that name, a task later
const channels = new Set<{ name: string, listeners: Set<Listener> }>()
class FakeBroadcastChannel {
  readonly listeners = new Set<Listener>()
  constructor(readonly name: string) {
    channels.add(this)
  }
  addEventListener(_type: string, listener: Listener) {
    this.listeners.add(listener)
  }
  postMessage(data: unknown) {
    for (const channel of channels) {
      if (channel === this || channel.name !== this.name) continue
      setTimeout(() => { for (const listener of channel.listeners) listener({ data }) })
    }
  }
}

const install = () => {
  const stored: Record<string, string> = { [SIGNED_IN_KEY]: '1', [AUTH_USER_KEY]: '2', [CHANNEL_KEY]: BRAND_PAGE_ID }
  const assign = vi.fn((path: string) => { calls.push(`go to ${path}`) })
  const reload = vi.fn(() => { calls.push('reload') })
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored[key] ?? null,
    setItem: (key: string, value: string) => { stored[key] = value },
    removeItem: (key: string) => { delete stored[key] },
  })
  vi.stubGlobal('location', { origin: 'https://youtube.fkn.app', pathname: '/', assign, reload })
  vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel)
  vi.stubGlobal('window', new EventTarget())
  return { stored, assign, reload }
}

describe('signing out', () => {
  beforeEach(() => {
    vi.resetModules()
    calls.length = 0
    flagAtReset.length = 0
    channels.clear()
    attachFrame.mockClear()
    clearCookies.mockReset()
    clearCookies.mockImplementation(async () => { calls.push('clear cookies') })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("resets the engine and detaches the FKN page before clearing both of FKN's jars, then loads every tab again", async () => {
    const { stored, reload } = install()
    let followAtAttach: string | undefined
    attachFrame.mockImplementationOnce(async (options: { cookies: string }) => {
      calls.push(`attach ${options.cookies}`)
      followAtAttach = stored[FOLLOW_KEY]
      return { clearCookies }
    })
    const tab = await import('../../src/sign-in')
    vi.resetModules()
    await import('../../src/sign-in')
    await tab.signOut()
    expect(calls).toEqual([
      'reset identity', 'reset engine', 'detach the page',
      // the one every fkn.app app shares, then the session's own
      'attach persistent', 'clear cookies', 'remove the frame', 'attach synced', 'clear cookies', 'remove the frame',
      'go to /',
    ])
    for (const cookies of ['persistent', 'synced']) {
      expect(attachFrame).toHaveBeenCalledWith({ iframe, cookies, domains: ['www.youtube.com', 'accounts.google.com'] })
    }
    expect(stored[SIGNED_IN_KEY]).toBeUndefined()
    // no sign-in comes here by itself after that, also where the tab closes before the jars are empty
    expect(followAtAttach).toBe('off')
    expect(stored[FOLLOW_KEY]).toBe('off')
    expect(stored[AUTH_USER_KEY]).toBeUndefined()
    expect(stored[CHANNEL_KEY]).toBeUndefined()
    // the other tab loads again too
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  })

  it('every other tab resets its engine and detaches its FKN page before the jar is cleared', async () => {
    const { reload } = install()
    // an attach takes longer than a message to the other tabs
    attachFrame.mockImplementationOnce(async (options: { cookies: string }) => {
      calls.push(`attach ${options.cookies}`)
      await new Promise((resolve) => setTimeout(resolve, 20))
      return { clearCookies }
    })
    const tab = await import('../../src/sign-in')
    vi.resetModules()
    await import('../../src/sign-in')
    await tab.signOut()
    const beforeClear = calls.slice(0, calls.indexOf('clear cookies'))
    expect(beforeClear.filter((call) => call === 'reset engine')).toHaveLength(2)
    expect(beforeClear.filter((call) => call === 'detach the page')).toHaveLength(2)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  })

  it.each(['persistent', 'synced'])('a clear that fails rejects, loads nothing again and keeps the tab signed in (%s)', async (jar) => {
    const { stored, assign } = install()
    if (jar === 'synced') clearCookies.mockResolvedValueOnce(undefined)
    clearCookies.mockRejectedValueOnce(new Error('frame.clearCookies: the render proxy did not answer within 30000ms'))
    const { signOut } = await import('../../src/sign-in')
    await expect(signOut()).rejects.toThrow(/did not answer/)
    expect(calls.filter(call => call.startsWith('attach')).at(-1)).toBe(`attach ${jar}`)
    expect(calls).toContain('remove the frame')
    expect(assign).not.toHaveBeenCalled()
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(stored[FOLLOW_KEY]).toBeUndefined()
    expect(stored[AUTH_USER_KEY]).toBe('2')
    expect(stored[CHANNEL_KEY]).toBe(BRAND_PAGE_ID)
  })

  it('a clear that fails resets again whatever started signed out meanwhile, once the flag is back', async () => {
    install()
    clearCookies.mockRejectedValueOnce(new Error('frame.clearCookies: the render proxy did not answer within 30000ms'))
    const { signOut } = await import('../../src/sign-in')
    await expect(signOut()).rejects.toThrow(/did not answer/)
    expect(calls.slice(calls.indexOf('attach persistent') + 1)).toEqual(['remove the frame', 'reset engine', 'detach the page'])
    expect(flagAtReset).toEqual([null, '1'])
  })

  it('disconnects locally under browser-session sign-in without clearing FKN cloud cookies', async () => {
    const { stored, reload } = install()
    stored[AUTH_SOURCE_KEY] = 'browser'
    const tab = await import('../../src/sign-in')
    vi.resetModules()
    await import('../../src/sign-in')
    await tab.signOut()
    expect(calls).toEqual(['reset identity', 'reset engine', 'detach the page', 'go to /'])
    expect(attachFrame).not.toHaveBeenCalled()
    expect(clearCookies).not.toHaveBeenCalled()
    expect(stored[SIGNED_IN_KEY]).toBeUndefined()
    expect(stored[AUTH_SOURCE_KEY]).toBeUndefined()
    expect(stored[AUTH_USER_KEY]).toBeUndefined()
    expect(stored[CHANNEL_KEY]).toBeUndefined()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  })

  it.each(['clears', 'fails', 'does not answer'])("clears FTube's own jar beside a session of this browser once the account has a sign-in, and signs out all the same (FKN %s)", async (fkn) => {
    vi.useFakeTimers()
    const { stored } = install()
    stored[AUTH_SOURCE_KEY] = 'browser'
    stored['yt-client:settings'] = JSON.stringify({ youtubeSignIn: true })
    if (fkn === 'fails') clearCookies.mockRejectedValueOnce(new Error('frame.clearCookies: the render proxy did not answer within 30000ms'))
    if (fkn === 'does not answer') clearCookies.mockReturnValueOnce(new Promise(() => {}))
    const { signOut } = await import('../../src/sign-in')
    const done = signOut()
    await vi.advanceTimersByTimeAsync(5_000)
    await done
    expect(calls).toEqual([
      'reset identity', 'reset engine', 'detach the page', 'attach synced',
      ...(fkn === 'clears' ? ['clear cookies', 'remove the frame'] : fkn === 'fails' ? ['remove the frame'] : []),
      'go to /',
    ])
    expect(stored[SIGNED_IN_KEY]).toBeUndefined()
    expect(stored[FOLLOW_KEY]).toBe('off')
  })

  it.each(['cloud', 'browser'])('forgets where videos were left, those that play in any tab too (%s, APP-2137)', async (source) => {
    const { stored, reload } = install()
    stored[AUTH_SOURCE_KEY] = source
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
    const playingTab = async () => {
      vi.resetModules()
      const { signOut } = await import('../../src/sign-in')
      const { keepPlace } = await import('../../src/player/places')
      const video = Object.assign(new EventTarget(), { currentTime: 60, duration: 600 })
      keepPlace(video as unknown as HTMLVideoElement, 'one', () => false)
      return { signOut, video }
    }
    const [tab, other] = [await playingTab(), await playingTab()]
    tab.video.currentTime = 100
    tab.video.dispatchEvent(new Event('pause'))
    expect(JSON.parse(stored['yt-client:places']!)).toEqual([['one', 100, expect.any(Number)]])

    await tab.signOut()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    // both play on until their page goes
    for (const { video } of [tab, other]) video.currentTime = 200
    window.dispatchEvent(new Event('pagehide'))
    expect(stored['yt-client:places']).toBeUndefined()
  })
})

describe('deleting what FTube keeps', () => {
  /** A storage whose items are its own keys, as the browser's are. */
  class Storage {
    [key: string]: unknown
    setItem(key: string, value: string) { this[key] = value }
    getItem(key: string) { return this[key] ?? null }
    removeItem(key: string) { delete this[key] }
  }

  beforeEach(() => {
    vi.resetModules()
    calls.length = 0
    channels.clear()
  })
  afterEach(() => vi.unstubAllGlobals())

  /** One tab per call, each of its own modules, with locks as a browser gives them. */
  const tabs = () => {
    const { assign, reload } = install()
    vi.stubGlobal('Storage', Storage)
    const [local, session] = [new Storage(), new Storage()]
    vi.stubGlobal('localStorage', local)
    vi.stubGlobal('sessionStorage', session)
    let last = Promise.resolve()
    vi.stubGlobal('navigator', { locks: { request: (_name: string, work: () => Promise<void>) => last = last.then(work) } })
    const open = async (nobody = false) => {
      vi.resetModules()
      const { playAsNobody } = await import('../../src/engine/signed-in')
      if (nobody) playAsNobody()
      return import('../../src/sign-in')
    }
    return { local, session, assign, reload, open }
  }

  it('every tab stops and keeps nothing more, and loads again once all of it is gone', async () => {
    const { local, session, assign, reload, open } = tabs()
    const [tab] = [await open(), await open()]
    local.setItem('yt-client:places', '[]')
    session.setItem('yt-client:tab-playback', '{}')
    session.setItem('fkn-src', 'npm:@banou/ftube')
    await tab.forgetInEveryTab(async () => {
      await vi.waitFor(() => expect(calls).toEqual(['reset engine', 'detach the page', 'reset engine', 'detach the page']))
      local.removeItem('yt-client:places')
      // the video that plays in the other tab
      local.setItem('yt-client:places', '[]')
    })
    expect(assign).toHaveBeenCalledWith('/')
    expect(Object.keys(local)).toEqual([])
    // FKN opens FTube's page with it in its own window
    expect(Object.keys(session)).toEqual(['fkn-src'])
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(calls.slice(4).sort()).toEqual(['go to /', 'reload'])
  })

  it.each<[string, (tab: typeof import('../../src/sign-in')) => unknown]>([
    ['the deletion', tab => tab.forgetInEveryTab(async () => {})],
    ['signing out', tab => tab.signOut()],
    ['a switch to another account', tab => tab.switchAccount()],
  ])('after %s the page that was left loads anew, where Back brings it to life again', async (_, leave) => {
    const { reload, open } = tabs()
    await leave(await open())
    expect(calls.at(-1)).toBe('go to /')
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    expect(reload).toHaveBeenCalledOnce()
  })

  it('loads again too where the browser refuses a site its storage, and so the lock', async () => {
    const { assign, open } = tabs()
    vi.stubGlobal('navigator', { locks: { request: () => Promise.reject(new DOMException('Denied', 'SecurityError')) } })
    await (await open()).forgetInEveryTab(async () => {})
    expect(assign).toHaveBeenCalledExactlyOnceWith('/')
  })

  // that it keeps nothing more: tests/browser/own-data.spec.ts, as here all tabs have one storage class
  it('a player that another app shows plays on', async () => {
    const { reload, open } = tabs()
    const [tab] = [await open(), await open(true)]
    calls.length = 0
    await tab.forgetInEveryTab(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
    expect(calls).toEqual(['reset engine', 'detach the page', 'go to /'])
    expect(reload).not.toHaveBeenCalled()
  })
})
