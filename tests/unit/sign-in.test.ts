import { GOOGLE_REJECTED_BROWSER_SELECTORS } from '@banou/fkn-3p-auth/google'
import { isTerminalError } from '@fkn/lib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { AUTH_SOURCE_KEY, AUTH_USER_KEY, CHANNEL_KEY, SIGNED_IN_KEY } from '../../src/engine/signed-in'
import scramjetSignInStub from '../../public/__yt_scramjet__/signin.html?raw'
import { BRAND_PAGE_ID } from './fixtures/accounts-list'

const calls: string[] = []
const clickReasons: { selector: string, reason?: string }[] = []
const styleTags: string[] = []
const showToast = vi.fn()
const dismissToast = vi.fn()
const agentHostState = vi.hoisted(() => ({
  awaitingConsent: false,
  installed: false,
  state: 'idle' as 'idle' | 'attaching' | 'ready' | 'failed' | 'stopped',
  stateListeners: new Set<(state: 'idle' | 'attaching' | 'ready' | 'failed' | 'stopped') => void>(),
  emitState(next: 'idle' | 'attaching' | 'ready' | 'failed' | 'stopped') {
    agentHostState.state = next
    if (next === 'ready') agentHostState.installed = true
    if (next !== 'attaching') agentHostState.awaitingConsent = false
    for (const listener of Array.from(agentHostState.stateListeners)) listener(next)
  },
  reset() {
    agentHostState.awaitingConsent = false
    agentHostState.installed = false
    agentHostState.state = 'idle'
    agentHostState.stateListeners.clear()
  },
}))
// it records itself only after a real wait, or a reload announced before the reset would still read as after it
const resetIdentity = vi.fn(async () => {
  await new Promise((resolve) => setTimeout(resolve, 5))
  calls.push('reset')
})
const startEngine = vi.fn(async () => ({ resetIdentity }))
const resetEngine = vi.fn()

type Options = Record<string, unknown>
type DocListener = (event: { origin: string }) => void

// "Sign in" on youtube.com and on the You tab of m.youtube.com
const SIGN_IN = 'ytd-masthead ytd-button-renderer a, ytm-promo .sign-in-link a'
const { marker: REFUSED, retry: TRY_AGAIN } = GOOGLE_REJECTED_BROWSER_SELECTORS

const createFakeFrame = () => {
  const page: {
    avatar: boolean
    mobileAvatar: boolean
    mobileSearch: boolean
    guideSignedIn: boolean
    link: boolean
    mobileYouTab: boolean
    rejectedMarker: boolean
    rejectedRetry: boolean
    locatorCountError: Error | undefined
    clickError: Error | undefined
  } = {
    avatar: false,
    mobileAvatar: false,
    mobileSearch: false,
    guideSignedIn: false,
    link: true,
    mobileYouTab: false,
    rejectedMarker: false,
    rejectedRetry: false,
    locatorCountError: undefined,
    clickError: undefined,
  }
  const docListeners = new Set<DocListener>()

  const countFor = (selector: string) => {
    if (selector.includes('#avatar-btn')) {
      if (page.avatar || (page.mobileAvatar && selector.includes('[role="tab"].pivot-you img'))) return 1
      // the button that filters a search there has the class of the button with the picture
      if (page.mobileSearch && selector.includes('.topbar-menu-button-avatar-button')) return 1
      if (page.guideSignedIn && selector.includes('ytd-guide-subscriptions-section-renderer')) return 1
      return 0
    }
    if (selector.includes('pivot-you')) return page.mobileYouTab ? 1 : 0
    if (selector.includes('ytd-masthead ytd-button-renderer a')) return page.link ? 1 : 0
    if (selector === REFUSED) return page.rejectedMarker ? 1 : 0
    if (selector === TRY_AGAIN) return page.rejectedRetry ? 1 : 0
    return 0
  }

  const base = {
    page,
    backend: () => 'cloud' as const,
    requestPermissions: vi.fn(async (_requests: unknown[], _scope: { hosts: string[] }) => [{ allow: true }]),
    goto: vi.fn(async (url: string, options: { waitUntil: string }) => { calls.push(`goto ${url} ${options.waitUntil}`) }),
    on: (event: string, listener: DocListener, options?: { signal?: AbortSignal }) => {
      if (event !== 'document') return
      docListeners.add(listener)
      options?.signal?.addEventListener('abort', () => { docListeners.delete(listener) }, { once: true })
    },
    emitDocument: (origin: string) => {
      for (const listener of docListeners) listener({ origin })
    },
    addStyleTag: vi.fn(async ({ content }: { content: string }) => {
      styleTags.push(content)
      calls.push('style')
    }),
    evaluate: vi.fn(async () => {
      throw new Error('evaluate must not be requested on sign-in frames')
    }),
    // whoever may ask by a text, or by a piece of a link or a label, can read the page
    locator: (selector: string) => {
      if (/[*^$|~]=/.test(selector)) throw new Error(`asks by a piece: ${selector}`)
      const count = async () => {
        if (page.locatorCountError) throw page.locatorCountError
        return countFor(selector)
      }
      const handle = {
        count,
        click: vi.fn(async (options?: { reason?: string }) => {
          clickReasons.push({ selector, reason: options?.reason })
          calls.push(`click ${selector}`)
          if (page.clickError) throw page.clickError
        }),
        getByText: (text: string) => { throw new Error(`asks by a text: ${text}`) },
        first: () => handle,
      }
      return handle
    },
  }
  return base
}

// youtube.com in FKN's window: its header shows the Sign in link until the person signed in, then the avatar
const fakeLogin = () => {
  let end = () => {}
  const base = createFakeFrame()
  return {
    ...base,
    close: vi.fn(async () => {
      calls.push('close')
      end()
    }),
    closed: new Promise<void>((resolve) => { end = resolve }),
    end: () => end(),
  }
}

type Login = ReturnType<typeof fakeLogin>

const blocked = () => Object.assign(new Error('window.open returned null'), { name: 'FrameWindowBlockedError' })
const refused = () => Object.assign(new Error('the window refused to attach'), { name: 'FrameWindowRefusedError' })

const requestPermissions = vi.fn<(items: unknown[]) => Promise<{ allow: boolean }[]>>(async () => [{ allow: true }])
const getCookie = vi.fn<(details: { url: string, name: string }) => Promise<{ name: string, value: string } | null>>(async () => null)
const extFetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => new Response('{}', { status: 200 }))

const lib = vi.hoisted(() => ({
  attachFrame: vi.fn<(options: Record<string, unknown>) => Promise<unknown>>(),
  isLocatorInvalid: () => false,
  isLocatorUnsupported: vi.fn<(error: unknown) => boolean>(() => false),
  isPermissionDenied: vi.fn<(error: unknown) => boolean>(() => false),
  isLocatorDenied: vi.fn<(error: unknown) => boolean>(() => false),
  isBackgroundStopped: vi.fn<(error: unknown) => boolean>((error) => error instanceof Error && error.name === 'BackgroundStoppedError'),
  isExtensionExposed: vi.fn(() => false),
  readExtensionHandshake: vi.fn<() => { status: 'absent' | 'outdated' | 'ok', abi?: number, required?: number }>(() => ({ status: 'absent' })),
  loaded: true,
}))

vi.mock('../../src/components/ui/toast', () => ({ showToast, dismissToast, TOAST_DISMISS_MS: 5_000 }))
vi.mock('../../src/engine/client', () => ({ startEngine, resetEngine: () => resetEngine() }))
vi.mock('../../src/engine/agent-host', () => ({
  mountHiddenFrame: () => ({ remove: () => {} }),
  stopAgentHost: () => {},
  isAgentAwaitingConsent: () => agentHostState.awaitingConsent,
  isAgentInstalled: () => agentHostState.installed,
  getAgentState: () => agentHostState.state,
  onAgentState: (listener: (state: 'idle' | 'attaching' | 'ready' | 'failed' | 'stopped') => void) => {
    agentHostState.stateListeners.add(listener)
    return () => { agentHostState.stateListeners.delete(listener) }
  },
}))
const startPlatform = vi.fn(async () => ({}))
vi.mock('../../src/engine/platform', () => ({
  startPlatform,
  loadedLib: () => (lib.loaded ? { ...lib, isTerminalError, extension: { permissions: { request: requestPermissions }, cookies: { get: getCookie }, fetch: extFetch } } : undefined),
}))

type Listener = (event: { data: unknown }) => void

// every module instance is a tab: a message reaches every other instance's channel of that name, a task later, as the real one does
const channels = new Set<{ name: string, listeners: Set<Listener> }>()
class FakeBroadcastChannel {
  readonly listeners = new Set<Listener>()
  constructor(readonly name: string) {
    channels.add(this)
  }
  addEventListener(_type: string, listener: Listener) {
    this.listeners.add(listener)
  }
  removeEventListener(_type: string, listener: Listener) {
    this.listeners.delete(listener)
  }
  postMessage(data: unknown) {
    for (const channel of channels) {
      if (channel === this || channel.name !== this.name) continue
      setTimeout(() => { for (const listener of channel.listeners) listener({ data }) })
    }
  }
}

// each click attaches the next of `windows`, and the last one from then on
const install = (...windows: (Login | Error)[]) => {
  const stored: Record<string, string> = {}
  lib.attachFrame.mockImplementation(async () => {
    const next = windows.length > 1 ? windows.shift()! : windows[0]!
    if (next instanceof Error) throw next
    return next
  })
  const reload = vi.fn(() => { calls.push('reload') })
  const assign = vi.fn()
  const location = { origin: 'https://youtube.fkn.app', pathname: '/watch', reload, assign }
  vi.stubGlobal('location', location)
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored[key] ?? null,
    setItem: (key: string, value: string) => {
      calls.push(`store ${key}`)
      stored[key] = value
    },
    removeItem: (key: string) => { delete stored[key] },
  })
  vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel)
  vi.stubGlobal('window', new EventTarget())
  return { reload, assign, location, stored }
}

// the window's poll runs once a second; this moves it on by that much
const poll = async (times = 1) => {
  for (let index = 0; index < times; index++) await vi.advanceTimersByTimeAsync(1_000)
}

describe('the sign-in window', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    calls.length = 0
    clickReasons.length = 0
    styleTags.length = 0
    channels.clear()
    showToast.mockClear()
    dismissToast.mockClear()
    agentHostState.reset()
    resetIdentity.mockClear()
    startPlatform.mockClear()
    lib.attachFrame.mockReset()
    lib.isLocatorUnsupported.mockReset().mockReturnValue(false)
    lib.isPermissionDenied.mockReset().mockReturnValue(false)
    lib.isLocatorDenied.mockReset().mockReturnValue(false)
    lib.isExtensionExposed.mockReset().mockReturnValue(false)
    lib.readExtensionHandshake.mockReset().mockReturnValue({ status: 'absent' })
    requestPermissions.mockReset().mockResolvedValue([{ allow: true }])
    getCookie.mockReset().mockResolvedValue(null)
    extFetch.mockReset().mockImplementation(async () => new Response('{}', { status: 200 }))
    lib.loaded = true
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('opens inside the click and asks for both permissions together, with code limited to the YouTube player host', async () => {
    const login = fakeLogin()
    const answer = Promise.withResolvers<{ allow: boolean }[]>()
    login.requestPermissions.mockReturnValueOnce(answer.promise)
    install(login)
    const { signIn } = await import('../../src/sign-in')
    signIn()
    expect(lib.attachFrame).toHaveBeenCalledOnce()
    const [options] = lib.attachFrame.mock.calls[0]! as [Options]
    expect(options).toEqual({
      window: {},
      domains: ['www.youtube.com', 'm.youtube.com', 'accounts.google.com'],
      cookies: 'synced',
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(login.requestPermissions.mock.calls).toEqual([
      [[{ category: 'interaction', reason: 'Use your YouTube account in FTube' }], { hosts: options.domains }],
      [[{ category: 'evaluation', reason: 'Play videos with your YouTube account' }], { hosts: ['www.youtube.com'] }],
    ])
    expect(login.goto).not.toHaveBeenCalled()
    answer.resolve([{ allow: true }])
    await vi.advanceTimersByTimeAsync(0)
    expect(login.goto).toHaveBeenCalledOnce()
    login.end()
  })

  it.each([0, 1])('stops before navigation when permission %i is declined', async (index) => {
    const login = fakeLogin()
    if (index) login.requestPermissions.mockResolvedValueOnce([{ allow: true }])
    login.requestPermissions.mockResolvedValueOnce([{ allow: false }])
    const { reload } = install(login)
    const { signIn } = await import('../../src/sign-in')
    signIn()
    await poll()
    expect(login.goto).not.toHaveBeenCalled()
    expect(login.close).toHaveBeenCalledOnce()
    expect(reload).not.toHaveBeenCalled()
    expect(showToast).toHaveBeenCalledWith('Sign-in permission was declined.', expect.objectContaining({ label: 'Try again' }))
  })

  it('stops waiting for permissions when the window closes', async () => {
    const login = fakeLogin()
    login.requestPermissions.mockReturnValue(new Promise(() => {}))
    install(login)
    const { openSignInWindow } = await import('../../src/sign-in')
    const opened = openSignInWindow()
    await vi.advanceTimersByTimeAsync(0)
    login.end()
    await expect(opened).resolves.toBe('closed')
    expect(login.goto).not.toHaveBeenCalled()
  })

  it("opens youtube.com at commit, clicks its own Sign in link once, and is done when youtube.com shows the avatar: closed first, then signed in", async () => {
    const login = fakeLogin()
    const { reload, stored } = install(login)
    const { signIn } = await import('../../src/sign-in')
    signIn()
    await poll(3)
    expect(calls).toEqual(['goto https://www.youtube.com/?app=desktop commit', `click ${SIGN_IN}`])
    expect(clickReasons).toEqual([{ selector: SIGN_IN, reason: 'Use your YouTube account in FTube' }])
    // Google's pages: nothing there reads as signed in, however long they take
    login.page.link = false
    await poll(5)
    expect(reload).not.toHaveBeenCalled()
    login.page.avatar = true
    await poll(1)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(calls.slice(2)).toEqual(['close', `store ${SIGNED_IN_KEY}`, `store ${AUTH_SOURCE_KEY}`, 'reset', 'reload'])
    expect(stored[SIGNED_IN_KEY]).toBe('1')
  })

  it('covers only the initial YouTube pages while opening Google sign-in', async () => {
    const login = fakeLogin()
    install(login)
    const { openSignInWindow } = await import('../../src/sign-in')
    const opened = openSignInWindow()
    await vi.advanceTimersByTimeAsync(0)
    const navigate = async (origin: string) => {
      login.emitDocument(origin)
      await vi.advanceTimersByTimeAsync(0)
    }
    for (const origin of ['https://www.youtube.com', 'https://m.youtube.com']) {
      await navigate(origin)
      expect(styleTags.at(-1)).toContain('Opening Google sign-in')
    }
    await navigate('https://accounts.google.com')
    await navigate('https://www.youtube.com')
    expect(styleTags.filter(css => css.includes('Opening Google sign-in'))).toHaveLength(2)
    expect(login.evaluate).not.toHaveBeenCalled()
    login.end()
    await expect(opened).resolves.toBe('closed')
  })

  it('keeps going when the loading style is unavailable', async () => {
    const login = fakeLogin()
    login.addStyleTag.mockRejectedValueOnce(new Error('No style'))
    install(login)
    const { openSignInWindow } = await import('../../src/sign-in')
    const opened = openSignInWindow()
    await vi.advanceTimersByTimeAsync(0)
    login.emitDocument('https://www.youtube.com')
    await poll()
    expect(login.addStyleTag).toHaveBeenCalledOnce()
    expect(calls).toContain(`click ${SIGN_IN}`)
    login.end()
    await expect(opened).resolves.toBe('closed')
  })

  it.each(['https://m.youtube.com', ''])('opens the mobile You tab, clicks Sign in once, and waits for the avatar (origin %j)', async (origin) => {
    const login = fakeLogin()
    login.page.link = false
    login.page.mobileYouTab = true
    const { reload, stored } = install(login)
    const { signIn } = await import('../../src/sign-in')
    signIn()
    await vi.advanceTimersByTimeAsync(0)
    if (origin) login.emitDocument(origin)
    await poll(2)
    expect(calls.filter(call => call.startsWith('click '))).toEqual(['click [role="tab"].pivot-you'])
    // the You tab shows Sign in, and is not pressed again
    login.page.link = true
    await poll(2)
    expect(clickReasons).toEqual([
      { selector: '[role="tab"].pivot-you', reason: 'Use your YouTube account in FTube' },
      { selector: SIGN_IN, reason: 'Use your YouTube account in FTube' },
    ])
    login.page.link = false
    // a search there, still signed out
    login.page.mobileSearch = true
    await poll(3)
    expect(login.close).not.toHaveBeenCalled()
    login.page.mobileSearch = false
    login.page.mobileAvatar = true
    await poll(1)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(stored[SIGNED_IN_KEY]).toBe('1')
  })

  it('hides rejected-browser notice on accounts.google.com and clicks Try again', async () => {
    const login = fakeLogin()
    const { reload, stored } = install(login)
    const { signIn } = await import('../../src/sign-in')
    signIn()
    await poll(1)
    login.page.link = false
    login.page.rejectedMarker = true
    login.page.rejectedRetry = true
    login.emitDocument('https://accounts.google.com')
    // hidden before anybody could look at it, not at the next poll
    await vi.advanceTimersByTimeAsync(0)
    expect(styleTags).toHaveLength(1)
    expect(styleTags[0]).toContain(REFUSED)
    await poll(1)
    expect(calls).toContain(`click ${TRY_AGAIN}`)
    login.page.rejectedMarker = false
    login.page.rejectedRetry = false
    login.page.avatar = true
    login.emitDocument('https://www.youtube.com')
    await poll(1)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(stored[SIGNED_IN_KEY]).toBe('1')
  })

  it('tolerates transient LocatorUnsupportedError across isSignedIn and onTick during BAN-70 recovery until the document mounts', async () => {
    const login = fakeLogin()
    lib.isLocatorUnsupported.mockImplementation((err) => (err as { name?: string })?.name === 'LocatorUnsupportedError')
    login.page.locatorCountError = Object.assign(new Error('the proxied document is not available yet'), { name: 'LocatorUnsupportedError' })
    const { reload, stored } = install(login)
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await poll(2)
    expect(login.close).not.toHaveBeenCalled()
    expect(showToast).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()

    login.page.locatorCountError = undefined
    login.page.link = false
    login.page.rejectedMarker = true
    login.page.rejectedRetry = true
    login.emitDocument('https://accounts.google.com')
    await poll(1)
    expect(styleTags.length).toBeGreaterThanOrEqual(1)
    expect(styleTags[0]).toContain(REFUSED)
    expect(calls).toContain(`click ${TRY_AGAIN}`)

    login.page.rejectedMarker = false
    login.page.rejectedRetry = false
    login.page.avatar = true
    login.emitDocument('https://www.youtube.com')
    await poll(1)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(stored[SIGNED_IN_KEY]).toBe('1')
  })

  it('surfaces a persistent LocatorUnsupportedError after the transient startup tolerance expires', async () => {
    const login = fakeLogin()
    lib.isLocatorUnsupported.mockImplementation((err) => (err as { name?: string })?.name === 'LocatorUnsupportedError')
    login.page.locatorCountError = Object.assign(new Error('locator unsupported in this build'), { name: 'LocatorUnsupportedError' })
    const { reload } = install(login)
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await poll(8)
    await vi.waitFor(() => expect(login.close).toHaveBeenCalledOnce())
    expect(showToast).toHaveBeenCalledWith('Sign-in could not open.', expect.objectContaining({ label: 'Try again' }))
    expect(reload).not.toHaveBeenCalled()
  })

  it('ends at once as signed in for a jar another fkn.app app already signed in, with no click', async () => {
    const login = fakeLogin()
    login.page.avatar = true
    const { reload } = install(login)
    const { signIn } = await import('../../src/sign-in')
    signIn()
    await poll(1)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(calls).not.toContain(`click ${SIGN_IN}`)
  })

  it("starts a sign-in on the account's own channel, whatever channel an earlier session picked", async () => {
    const login = fakeLogin()
    login.page.avatar = true
    const { reload, stored } = install(login)
    stored[CHANNEL_KEY] = BRAND_PAGE_ID
    const { signIn } = await import('../../src/sign-in')
    signIn()
    await poll(1)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(stored[CHANNEL_KEY]).toBeUndefined()
  })

  it('goes home after a sign-in from /signin, which has nothing for a signed-in person', async () => {
    const login = fakeLogin()
    login.page.avatar = true
    const { reload, assign, location } = install(login)
    location.pathname = '/signin'
    const { signIn } = await import('../../src/sign-in')
    signIn()
    await poll(1)
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('/'))
    expect(reload).not.toHaveBeenCalled()
  })

  it('explains a close without confirmation and retries only on a new press', async () => {
    const login = fakeLogin()
    const { reload, stored } = install(login, fakeLogin())
    const { signIn } = await import('../../src/sign-in')
    signIn()
    await poll(2)
    login.end()
    await poll()
    expect(reload).not.toHaveBeenCalled()
    expect(stored[SIGNED_IN_KEY]).toBeUndefined()
    expect(lib.attachFrame).toHaveBeenCalledTimes(1)
    expect(showToast).toHaveBeenCalledWith('Sign-in closed before confirmation.', {
      label: 'Try again', onAction: expect.any(Function),
    })
    showToast.mock.calls[0]![1].onAction()
    await poll()
    expect(lib.attachFrame).toHaveBeenCalledTimes(2)
  })

  it('offers a reload when the old engine stalls after the popup confirms', async () => {
    const login = fakeLogin()
    const { reload } = install(login)
    const otherTab = new FakeBroadcastChannel('yt-client-signed-in')
    const notified = vi.fn()
    otherTab.addEventListener('message', notified)
    let done!: () => void
    resetIdentity.mockImplementationOnce(() => new Promise<void>(resolve => { done = resolve }))
    const { signIn } = await import('../../src/sign-in')
    signIn()
    await poll(2)
    login.page.link = false
    login.page.avatar = true
    await poll(2)
    expect(login.close).toHaveBeenCalledOnce()
    expect(showToast).not.toHaveBeenCalled()
    await poll(6)
    expect(reload).not.toHaveBeenCalled()
    expect(showToast).toHaveBeenCalledWith('Sign-in is taking longer than expected.', {
      label: 'Reload', onAction: expect.any(Function),
    }, { durationMs: Infinity })
    showToast.mock.calls[0]![1].onAction()
    expect(reload).toHaveBeenCalledOnce()
    done()
    await poll()
    expect(notified).not.toHaveBeenCalled()
    expect(reload).toHaveBeenCalledOnce()
    expect(lib.attachFrame).toHaveBeenCalledTimes(1)
  })

  describe('the sign-in of another device', () => {
    const opened: string[] = []
    beforeEach(() => { opened.length = 0 })
    const openTab = async (name: string) => {
      vi.resetModules()
      const { setSessionRecoveryHandler } = await import('../../src/engine/session-recovery')
      setSessionRecoveryHandler(() => { opened.push(name) })
      const { noteAccount, subscribeSignedIn, usesAccount } = await import('../../src/engine/signed-in')
      // as the session answered when nobody was signed in
      noteAccount(false)
      return { ...await import('../../src/sign-in'), subscribeSignedIn, usesAccount }
    }

    it('opens in every tab, and what plays there until the page loads again stays in FTube\'s own history', async () => {
      const { stored } = install(fakeLogin())
      const tab = await openTab('one')
      const other = await openTab('two')
      const changed = vi.fn()
      tab.subscribeSignedIn(changed)
      other.subscribeSignedIn(changed)
      tab.openFollowedSignIn()
      await poll()
      expect(opened).toEqual(['one', 'two'])
      expect(changed).toHaveBeenCalledTimes(2)
      expect(stored).toMatchObject({ [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'synced' })
      expect(tab.usesAccount()).toBe(false)
      expect(other.usesAccount()).toBe(false)
    })

    it('loads no page again under a sign-in window that is open, nor while its sign-in is taken over', async () => {
      const login = fakeLogin()
      install(login)
      const [tab, other] = [await openTab('one'), await openTab('two')]
      tab.signIn()
      await poll()
      tab.openFollowedSignIn()
      await poll()
      expect(opened).toEqual(['two'])
      other.openFollowedSignIn()
      await poll()
      expect(opened).toEqual(['two', 'two'])
      login.page.link = false
      login.page.avatar = true
      await poll(2)
      tab.openFollowedSignIn()
      other.openFollowedSignIn()
      await poll()
      expect(opened).toEqual(['two', 'two'])
    })

    it('opens nowhere while the browser stores nothing more, or every page would load again and again', async () => {
      install(fakeLogin())
      const tab = await openTab('one')
      await openTab('two')
      vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })
      tab.openFollowedSignIn()
      await poll()
      expect(opened).toEqual([])
    })
  })

  it.each([false, true])('checks the first answer after a confirmed sign-in once (signed in: %s)', async (signedIn) => {
    const login = fakeLogin()
    const { reload } = install(login)
    const values = new Map<string, string>()
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    })
    const { signIn } = await import('../../src/sign-in')
    signIn()
    await poll(2)
    login.page.link = false
    login.page.avatar = true
    await poll(2)
    expect(reload).toHaveBeenCalledOnce()
    vi.resetModules()
    const { checkSignInReturn } = await import('../../src/sign-in')
    checkSignInReturn(signedIn)
    checkSignInReturn(false)
    expect(values.size).toBe(0)
    if (signedIn) {
      expect(showToast).not.toHaveBeenCalled()
    } else {
      expect(showToast).toHaveBeenCalledOnce()
      expect(showToast).toHaveBeenCalledWith('FTube could not confirm your sign-in.', {
        label: 'Check again', onAction: expect.any(Function),
      }, { durationMs: 15_000 })
      showToast.mock.calls[0]![1].onAction()
      expect(reload).toHaveBeenCalledTimes(2)
      expect(lib.attachFrame).toHaveBeenCalledTimes(1)
    }
  })

  it.each([false, true])('reopens the cloud window on request after a cleared return (extension exposed: %s)', async (exposed) => {
    const { reload, stored } = install(fakeLogin())
    lib.isExtensionExposed.mockReturnValue(exposed)
    if (exposed) lib.readExtensionHandshake.mockReturnValue({ status: 'ok', abi: 7, required: 7 })
    const values = new Map([['ftube:check-sign-in', '1']])
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => values.delete(key),
    })
    const { checkSignInReturn } = await import('../../src/sign-in')
    checkSignInReturn(false)
    checkSignInReturn(false)
    expect(values.size).toBe(0)
    expect(showToast).toHaveBeenCalledOnce()
    expect(lib.attachFrame).not.toHaveBeenCalled()
    expect(showToast.mock.calls[0]![1].label).toBe('Sign in')
    showToast.mock.calls[0]![1].onAction()
    expect(requestPermissions).not.toHaveBeenCalled()
    expect(lib.attachFrame).toHaveBeenCalledOnce()
    expect(reload).not.toHaveBeenCalled()
    expect(stored[SIGNED_IN_KEY]).toBeUndefined()
  })

  it('waits on the FKN permission card before showing a sign-in return failure toast', async () => {
    install(fakeLogin())
    showToast.mockReturnValue(42)
    agentHostState.awaitingConsent = true
    agentHostState.state = 'attaching'
    const values = new Map([['ftube:check-sign-in', '1']])
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => values.delete(key),
    })
    const { checkSignInReturn } = await import('../../src/sign-in')
    checkSignInReturn(false)
    expect(showToast).toHaveBeenCalledOnce()
    expect(showToast).toHaveBeenCalledWith(
      'Allow YouTube access in FKN to finish signing in.',
      undefined,
      { durationMs: Number.POSITIVE_INFINITY },
    )

    // When the user allows the permission card, dismiss the prompt without reporting failure.
    agentHostState.emitState('ready')
    expect(dismissToast).toHaveBeenCalledWith(42)
    expect(showToast).toHaveBeenCalledOnce()

    // Reset and simulate denying the card: after dismissal, show the failure toast.
    vi.resetModules()
    showToast.mockClear().mockReturnValue(99)
    dismissToast.mockClear()
    agentHostState.reset()
    agentHostState.awaitingConsent = true
    agentHostState.state = 'attaching'
    values.set('ftube:check-sign-in', '1')
    const nextTab = await import('../../src/sign-in')
    nextTab.checkSignInReturn(false)
    expect(showToast).toHaveBeenCalledWith(
      'Allow YouTube access in FKN to finish signing in.',
      undefined,
      { durationMs: Number.POSITIVE_INFINITY },
    )
    agentHostState.emitState('failed')
    expect(dismissToast).toHaveBeenCalledWith(99)
    expect(showToast).toHaveBeenCalledTimes(2)
    expect(showToast).toHaveBeenLastCalledWith('FTube could not confirm your sign-in.', {
      label: 'Sign in', onAction: expect.any(Function),
    }, { durationMs: 15_000 })
  })

  it('completes cloud sign-in via signed-in guide landmarks when ytd-masthead stays a placeholder', async () => {
    const login = fakeLogin()
    const { reload, stored } = install(login)
    const { openSignInWindow, signIn } = await import('../../src/sign-in')
    expect(openSignInWindow).toBeDefined()
    signIn()
    await poll(2)
    login.page.link = false
    login.page.avatar = false
    login.page.mobileAvatar = false
    login.page.guideSignedIn = true
    login.emitDocument('https://www.youtube.com')
    await poll(1)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(login.evaluate).not.toHaveBeenCalled()
    expect(styleTags).toEqual([expect.stringContaining('Opening Google sign-in')])
  })

  // Mutation: count the way back from Google, and Back on its page closes the window as signed in
  it('waits for the person after the way back from Google, however long YouTube takes to draw its header', async () => {
    const login = fakeLogin()
    install(login)
    const { openSignInWindow } = await import('../../src/sign-in')
    const outcome = openSignInWindow(lib as unknown as Parameters<typeof openSignInWindow>[0])
    await poll(1)
    login.page.link = false
    login.emitDocument('https://accounts.google.com')
    await poll(2)
    login.emitDocument('https://www.youtube.com')
    await poll(30)
    login.page.link = true
    await poll(5)
    expect(login.close).not.toHaveBeenCalled()

    login.emitDocument('https://accounts.google.com')
    login.page.link = false
    login.emitDocument('https://www.youtube.com')
    login.page.avatar = true
    await poll(1)
    await expect(outcome).resolves.toBe('authed')
    expect(login.evaluate).not.toHaveBeenCalled()
  })

  it('does nothing more when the person closes the window', async () => {
    const login = fakeLogin()
    const { reload, stored } = install(login)
    const { openSignInWindow } = await import('../../src/sign-in')
    const outcome = openSignInWindow(lib as unknown as Parameters<typeof openSignInWindow>[0])
    await poll(2)
    login.end()
    await expect(outcome).resolves.toBe('closed')
    expect(reload).not.toHaveBeenCalled()
    expect(resetIdentity).not.toHaveBeenCalled()
    expect(stored[SIGNED_IN_KEY]).toBeUndefined()
  })

  it('treats a window that went away during attachment as closed', async () => {
    const error = Object.assign(new Error('the window closed before it connected'), { name: 'LocatorUnsupportedError' })
    const { reload, stored } = install(error)
    const { openSignInWindow } = await import('../../src/sign-in')
    await expect(openSignInWindow()).resolves.toBe('closed')
    expect(reload).not.toHaveBeenCalled()
    expect(stored[SIGNED_IN_KEY]).toBeUndefined()
  })

  it('offers a retry when Add account fails on an unsupported operation during attachment', async () => {
    const error = Object.assign(new Error('unsupported operation'), { name: 'LocatorUnsupportedError', operation: 'storageState' })
    const { reload } = install(error)
    const { addAccount } = await import('../../src/sign-in')
    addAccount()
    await vi.advanceTimersByTimeAsync(0)
    expect(showToast).toHaveBeenCalledWith('Could not open the account sign-in window.', expect.objectContaining({ label: 'Try again' }))
    expect(reload).not.toHaveBeenCalled()
  })

  it('answers a blocked window with a toast whose button tries again', async () => {
    install(blocked())
    const { openSignInWindow, signIn } = await import('../../src/sign-in')
    await expect(openSignInWindow(lib as unknown as Parameters<typeof openSignInWindow>[0])).resolves.toBe('blocked')
    signIn()
    await vi.waitFor(() => expect(showToast).toHaveBeenCalledOnce())
    const [message, action] = showToast.mock.calls[0]! as [string, { label: string, onAction: () => void }]
    expect(message).toMatch(/Allow pop-ups/)
    expect(action.label).toBe('Try again')
    action.onAction()
    expect(lib.attachFrame).toHaveBeenCalledTimes(3)
  })

  it('answers a window FKN refused with a toast whose button tries again', async () => {
    install(refused())
    const { signIn } = await import('../../src/sign-in')
    signIn()
    await vi.waitFor(() => expect(showToast).toHaveBeenCalledOnce())
    const [, action] = showToast.mock.calls[0]! as [string, { label: string, onAction: () => void }]
    action.onAction()
    expect(lib.attachFrame).toHaveBeenCalledTimes(2)
  })

  it('before the platform loaded the lib, opens nothing and offers Sign in once it has', async () => {
    install(fakeLogin())
    lib.loaded = false
    const { signIn } = await import('../../src/sign-in')
    signIn()
    expect(lib.attachFrame).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(showToast).toHaveBeenCalledOnce())
    lib.loaded = true
    const [, action] = showToast.mock.calls[0]! as [string, { label: string, onAction: () => void }]
    action.onAction()
    expect(lib.attachFrame).toHaveBeenCalledOnce()
  })

  it('says what a press needs, one line at a time, and opens only from the Sign in beside it', async () => {
    install(fakeLogin())
    const { askToSignIn } = await import('../../src/sign-in')
    showToast.mockReturnValueOnce(7)
    askToSignIn('Liking')
    askToSignIn('Replying')
    expect(lib.attachFrame).not.toHaveBeenCalled()
    expect(dismissToast).toHaveBeenLastCalledWith(7)
    const [message, action] = showToast.mock.lastCall! as [string, { label: string, onAction: () => void }]
    expect([message, action.label]).toEqual(['Replying needs a YouTube sign-in', 'Sign in'])
    action.onAction()
    expect(lib.attachFrame).toHaveBeenCalledOnce()
  })

  it('settles one sign-in however many times Sign in is clicked', async () => {
    const login = fakeLogin()
    login.page.avatar = true
    const { reload } = install(login)
    const { signIn } = await import('../../src/sign-in')
    signIn()
    signIn()
    signIn()
    expect(lib.attachFrame).toHaveBeenCalledOnce()
    await poll(1)
    await vi.waitFor(() => expect(reload).toHaveBeenCalled())
    expect(resetIdentity).toHaveBeenCalledOnce()
    expect(reload).toHaveBeenCalledOnce()
    // the page is on its way to loading again, so a click now opens nothing
    signIn()
    expect(lib.attachFrame).toHaveBeenCalledOnce()
  })

  it('keeps the sign-in window open when assist click hits PermissionDeniedError and lets manual sign-in succeed', async () => {
    const login = fakeLogin()
    login.page.clickError = Object.assign(new Error('Permission denied'), { name: 'PermissionDeniedError' })
    lib.isPermissionDenied.mockImplementation((err) => (err as { name?: string })?.name === 'PermissionDeniedError')
    const { reload, stored } = install(login)
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await poll(4)
    expect(calls.filter((call) => call === `click ${SIGN_IN}`)).toHaveLength(1)
    expect(login.close).not.toHaveBeenCalled()
    expect(showToast).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()

    login.page.link = false
    login.page.avatar = true
    await poll(1)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(stored[SIGNED_IN_KEY]).toBe('1')
  })

  it('keeps the sign-in window open when assist click hits LocatorDeniedError without retrying', async () => {
    const login = fakeLogin()
    login.page.clickError = Object.assign(new Error('Locator denied'), { name: 'LocatorDeniedError' })
    lib.isLocatorDenied.mockImplementation((err) => (err as { name?: string })?.name === 'LocatorDeniedError')
    const { reload, stored } = install(login)
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await poll(4)
    expect(calls.filter((call) => call === `click ${SIGN_IN}`)).toHaveLength(1)
    expect(login.close).not.toHaveBeenCalled()
    expect(showToast).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()

    login.page.link = false
    login.page.avatar = true
    await poll(1)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(stored[SIGNED_IN_KEY]).toBe('1')
  })

  it('reaches every open tab: another one closes its own window and loads again, signed in', async () => {
    const first = fakeLogin()
    const second = fakeLogin()
    const { reload } = install(first, second)
    const tab = await import('../../src/sign-in')
    vi.resetModules()
    const otherTab = await import('../../src/sign-in')
    tab.signIn()
    otherTab.signIn()
    await poll(1)
    first.page.avatar = true
    await poll(1)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2))
    expect(second.close).toHaveBeenCalledOnce()
    // the reset runs once, in the tab that signed in, and before any tab loads again
    expect(calls.filter((call) => call === 'reset' || call === 'reload')).toEqual(['reset', 'reload', 'reload'])
  })

  it('calls attachFrame synchronously before exitFullscreen resolves during non-extension cloud sign-in', async () => {
    const login = fakeLogin()
    install(login)
    const order: string[] = []
    let resolveExit!: () => void
    const doc = {
      fullscreenElement: {} as Element | null,
      exitFullscreen: vi.fn(() => {
        order.push('exit-start')
        return new Promise<void>((resolve) => { resolveExit = resolve })
      }),
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    }
    lib.attachFrame.mockImplementationOnce(async () => {
      order.push('attachFrame')
      return login
    })
    vi.stubGlobal('document', doc)
    const { signIn } = await import('../../src/sign-in')

    signIn()
    expect(order).toEqual(['attachFrame', 'exit-start'])
    expect(doc.exitFullscreen).toHaveBeenCalledOnce()

    doc.fullscreenElement = null
    resolveExit()
    await vi.advanceTimersByTimeAsync(0)
  })
})

const installDom = () => {
  type Listener = (event: { key?: string, stopPropagation?: () => void }) => void
  const docListeners = new Map<string, Set<Listener>>()
  const makeElement = (tagName: string) => {
    const children: FakeElement[] = []
    const attrs = new Map<string, string>()
    const listeners = new Map<string, Set<Listener>>()
    const element: FakeElement = {
      tagName: tagName.toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      innerHTML: '',
      title: '',
      type: '',
      tabIndex: 0,
      isConnected: false,
      style: { overflow: '' } as Record<string, string>,
      parentNode: null,
      get children() { return children },
      setAttribute: (name: string, value: string) => { attrs.set(name, value) },
      getAttribute: (name: string) => attrs.get(name) ?? null,
      appendChild: (child: FakeElement) => {
        child.parentNode = element
        const propagateConnect = (node: FakeElement, connected: boolean) => {
          node.isConnected = connected
          for (const grand of node.children) propagateConnect(grand, connected)
        }
        children.push(child)
        propagateConnect(child, element.isConnected || element === body || element === head)
        return child
      },
      append: (...nodes: FakeElement[]) => {
        for (const node of nodes) element.appendChild(node)
      },
      remove: () => {
        if (element.parentNode) {
          const siblings = element.parentNode.children
          const idx = siblings.indexOf(element)
          if (idx >= 0) siblings.splice(idx, 1)
          element.parentNode = null
        }
        const disconnect = (node: FakeElement) => {
          node.isConnected = false
          for (const child of node.children) disconnect(child)
        }
        disconnect(element)
      },
      focus: vi.fn(),
      addEventListener: (type: string, listener: Listener) => {
        let set = listeners.get(type)
        if (!set) listeners.set(type, (set = new Set()))
        set.add(listener)
      },
      removeEventListener: (type: string, listener: Listener) => {
        listeners.get(type)?.delete(listener)
      },
      dispatch: (type: string, event: { key?: string, stopPropagation?: () => void } = {}) => {
        for (const listener of listeners.get(type) ?? []) listener(event)
      },
      querySelectorAll: (selector: string) => {
        const out: FakeElement[] = []
        const walk = (node: FakeElement) => {
          for (const child of node.children) {
            if ((selector === 'iframe' && child.tagName === 'IFRAME')
              || (selector === 'button' && child.tagName === 'BUTTON')
              || (selector.startsWith('.') && child.className.split(/\s+/).includes(selector.slice(1)))) out.push(child)
            walk(child)
          }
        }
        walk(element)
        return out
      },
    }
    return element
  }
  type FakeElement = {
    tagName: string
    id: string
    className: string
    textContent: string
    innerHTML: string
    title: string
    type: string
    tabIndex: number
    isConnected: boolean
    style: Record<string, string>
    parentNode: FakeElement | null
    children: FakeElement[]
    setAttribute(name: string, value: string): void
    getAttribute(name: string): string | null
    appendChild(child: FakeElement): FakeElement
    append(...nodes: FakeElement[]): void
    remove(): void
    focus: ReturnType<typeof vi.fn>
    addEventListener(type: string, listener: Listener): void
    removeEventListener(type: string, listener: Listener): void
    dispatch(type: string, event?: { key?: string, stopPropagation?: () => void }): void
    querySelectorAll(selector: string): FakeElement[]
  }
  const head = makeElement('head')
  const body = makeElement('body')
  head.isConnected = true
  body.isConnected = true
  const previousFocus = makeElement('button')
  const doc = {
    head,
    body,
    activeElement: previousFocus,
    createElement: (tag: string) => makeElement(tag),
    getElementById: (id: string) => [...head.children, ...body.children].find((el) => el.id === id) ?? null,
    addEventListener: (type: string, listener: Listener) => {
      let set = docListeners.get(type)
      if (!set) docListeners.set(type, (set = new Set()))
      set.add(listener)
    },
    removeEventListener: (type: string, listener: Listener) => {
      docListeners.get(type)?.delete(listener)
    },
    dispatchKeyDown: (key: string) => {
      for (const listener of docListeners.get('keydown') ?? []) {
        listener({ key, stopPropagation: () => {} })
      }
    },
  }
  vi.stubGlobal('document', doc)
  return { doc, body, previousFocus }
}

const jarUnreachable = () => Object.assign(
  new Error('The app\'s session could not be reached'),
  { name: 'FrameWindowRefusedError', reason: 'jar-unreachable' },
)

describe('inline standalone PWA and jar-unreachable sign-in', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    calls.length = 0
    clickReasons.length = 0
    styleTags.length = 0
    channels.clear()
    showToast.mockClear()
    dismissToast.mockClear()
    agentHostState.reset()
    resetIdentity.mockClear()
    startPlatform.mockClear()
    lib.attachFrame.mockReset()
    lib.isLocatorUnsupported.mockReset().mockReturnValue(false)
    lib.isPermissionDenied.mockReset().mockReturnValue(false)
    lib.isLocatorDenied.mockReset().mockReturnValue(false)
    lib.isExtensionExposed.mockReset().mockReturnValue(false)
    lib.readExtensionHandshake.mockReset().mockReturnValue({ status: 'absent' })
    requestPermissions.mockReset().mockResolvedValue([{ allow: true }])
    getCookie.mockReset().mockResolvedValue(null)
    extFetch.mockReset().mockImplementation(async () => new Response('{}', { status: 200 }))
    lib.loaded = true
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('opens an inline FKN frame modal instead of a popup in iOS standalone WebApp mode', async () => {
    const inline = createFakeFrame()
    const { reload, stored } = install(inline as unknown as Login)
    const { body } = installDom()
    vi.stubGlobal('navigator', { standalone: true })
    const { signIn } = await import('../../src/sign-in')

    signIn()
    expect(lib.attachFrame).toHaveBeenCalledOnce()
    const [options] = lib.attachFrame.mock.calls[0]! as [Options & { iframe?: { isConnected?: boolean } }]
    expect(options.window).toBeUndefined()
    expect(options.iframe?.isConnected).toBe(true)
    expect(options.domains).toEqual(['www.youtube.com', 'm.youtube.com', 'accounts.google.com'])
    expect(options.cookies).toBe('synced')
    expect(options.permissions).toBeUndefined()

    await poll(2)
    expect(inline.requestPermissions.mock.calls).toEqual([
      [[{ category: 'interaction', reason: 'Use your YouTube account in FTube' }], { hosts: options.domains }],
      [[{ category: 'evaluation', reason: 'Play videos with your YouTube account' }], { hosts: ['www.youtube.com'] }],
    ])
    inline.page.link = false
    inline.page.mobileAvatar = true
    await poll(2)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(body.children).toHaveLength(0)
  })

  it('detects standalone display-mode via matchMedia', async () => {
    const inline = createFakeFrame()
    inline.page.avatar = true
    const { reload } = install(inline as unknown as Login)
    installDom()
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(display-mode: standalone)' }))
    const { signIn } = await import('../../src/sign-in')

    signIn()
    expect(lib.attachFrame).toHaveBeenCalledOnce()
    const [options] = lib.attachFrame.mock.calls[0]! as [Options]
    expect(options.iframe).toBeDefined()
    expect(options.window).toBeUndefined()
    await poll(2)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  })

  it('falls back to the inline modal when attachWindow refuses with jar-unreachable', async () => {
    const inline = createFakeFrame()
    const { reload, stored } = install(jarUnreachable(), inline as unknown as Login)
    installDom()
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await vi.waitFor(() => expect(lib.attachFrame).toHaveBeenCalledTimes(2))
    expect((lib.attachFrame.mock.calls[0]![0] as Options).window).toEqual({})
    expect((lib.attachFrame.mock.calls[1]![0] as Options).iframe).toBeDefined()

    inline.page.avatar = true
    await poll(2)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(showToast).not.toHaveBeenCalled()
  })

  it('resolves closed without reloading when the user dismisses the inline modal', async () => {
    const inline = createFakeFrame()
    const { reload, stored } = install(inline as unknown as Login)
    const { body, doc } = installDom()
    vi.stubGlobal('navigator', { standalone: true })
    const { openSignInWindow } = await import('../../src/sign-in')

    const outcome = openSignInWindow(lib as unknown as Parameters<typeof openSignInWindow>[0])
    await poll(1)
    expect(body.children).toHaveLength(1)
    doc.dispatchKeyDown('Escape')
    await expect(outcome).resolves.toBe('closed')
    expect(body.children).toHaveLength(0)
    expect(reload).not.toHaveBeenCalled()
    expect(stored[SIGNED_IN_KEY]).toBeUndefined()
  })

  it('waits INLINE_COOKIE_COMMIT_MS before removing the inline modal after signed-in detection', async () => {
    const inline = createFakeFrame()
    inline.page.avatar = true
    const { reload, stored } = install(inline as unknown as Login)
    const { body } = installDom()
    vi.stubGlobal('navigator', { standalone: true })
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await vi.advanceTimersByTimeAsync(0)
    expect(body.children).toHaveLength(1)

    // Poll interval (1,000 ms) detects the avatar and enters the 250 ms cookie commit grace period.
    await vi.advanceTimersByTimeAsync(1_000)
    expect(body.children).toHaveLength(1)
    expect(reload).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(249)
    expect(body.children).toHaveLength(1)
    expect(reload).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(body.children).toHaveLength(0)
    expect(stored[SIGNED_IN_KEY]).toBe('1')
  })

  it('exits fullscreen when opening the inline auth modal in standalone PWA mode', async () => {
    const inline = createFakeFrame()
    inline.page.avatar = true
    install(inline as unknown as Login)
    const { doc, body } = installDom()
    const exitFullscreen = vi.fn(async () => {
      (doc as unknown as { fullscreenElement: unknown }).fullscreenElement = null
    })
    Object.assign(doc, {
      fullscreenElement: {} as Element,
      exitFullscreen,
      querySelectorAll: () => [],
    })
    vi.stubGlobal('navigator', { standalone: true })
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await vi.advanceTimersByTimeAsync(0)
    expect(exitFullscreen).toHaveBeenCalledOnce()
    expect(body.children).toHaveLength(1)
  })
})

describe('switching channel', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    calls.length = 0
    channels.clear()
    resetIdentity.mockClear()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('stores the brand channel, then every other tab loads again and this one goes home', async () => {
    const { reload, assign, stored } = install(fakeLogin())
    const tab = await import('../../src/sign-in')
    vi.resetModules()
    await import('../../src/sign-in')
    tab.switchChannel(BRAND_PAGE_ID)
    expect(stored[CHANNEL_KEY]).toBe(BRAND_PAGE_ID)
    expect(assign).toHaveBeenCalledWith('/')
    await vi.advanceTimersByTimeAsync(0)
    expect(reload).toHaveBeenCalledOnce()
    expect(calls).toEqual([`store ${CHANNEL_KEY}`, 'reload'])
    expect(resetIdentity).not.toHaveBeenCalled()
  })

  it('leaves a page that plays as nobody as it is, whoever signs in or out or switches in another tab', async () => {
    const { reload, assign } = install(fakeLogin())
    const { playAsNobody } = await import('../../src/engine/signed-in')
    playAsNobody()
    await import('../../src/sign-in')
    resetEngine.mockClear()
    const otherTab = new FakeBroadcastChannel('yt-client-signed-in')
    for (const message of ['signing-out', 'signed-out', 'switched', 'signed-in']) otherTab.postMessage(message)
    await vi.advanceTimersByTimeAsync(0)
    expect(resetEngine).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
    expect(assign).not.toHaveBeenCalled()
  })

  it("back to the account's own channel, keeps no channel", async () => {
    const { assign, stored } = install(fakeLogin())
    stored[CHANNEL_KEY] = BRAND_PAGE_ID
    const { switchChannel } = await import('../../src/sign-in')
    switchChannel()
    expect(stored[CHANNEL_KEY]).toBeUndefined()
    expect(assign).toHaveBeenCalledWith('/')
  })

  it('switches across Google accounts (authUser + optional brandPageId) and clears authUser and stale pending marker', async () => {
    const sessionStored: Record<string, string> = { 'yt-client:select-added-account': '["0"]' }
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => sessionStored[key] ?? null,
      setItem: (key: string, value: string) => { sessionStored[key] = value },
      removeItem: (key: string) => { delete sessionStored[key] },
    })
    const { reload, assign, stored } = install(fakeLogin())
    const tab = await import('../../src/sign-in')
    vi.resetModules()
    await import('../../src/sign-in')

    tab.switchAccount({ authUser: '1', brandPageId: BRAND_PAGE_ID })
    expect(stored[AUTH_USER_KEY]).toBe('1')
    expect(stored[CHANNEL_KEY]).toBe(BRAND_PAGE_ID)
    expect(sessionStored['yt-client:select-added-account']).toBeUndefined()
    expect(assign).toHaveBeenCalledWith('/')
    await vi.advanceTimersByTimeAsync(0)
    expect(reload).toHaveBeenCalledOnce()

    tab.switchAccount({ authUser: undefined, brandPageId: undefined })
    expect(stored[AUTH_USER_KEY]).toBeUndefined()
    expect(stored[CHANNEL_KEY]).toBeUndefined()
  })
})

describe('adding another Google account', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    calls.length = 0
    clickReasons.length = 0
    styleTags.length = 0
    channels.clear()
    showToast.mockClear()
    dismissToast.mockClear()
    agentHostState.reset()
    resetIdentity.mockClear()
    startPlatform.mockClear()
    lib.attachFrame.mockReset()
    lib.isLocatorUnsupported.mockReset().mockReturnValue(false)
    lib.isPermissionDenied.mockReset().mockReturnValue(false)
    lib.isLocatorDenied.mockReset().mockReturnValue(false)
    lib.isExtensionExposed.mockReset().mockReturnValue(false)
    lib.readExtensionHandshake.mockReset().mockReturnValue({ status: 'absent' })
    requestPermissions.mockReset().mockResolvedValue([{ allow: true }])
    getCookie.mockReset().mockResolvedValue(null)
    extFetch.mockReset().mockImplementation(async () => new Response('{}', { status: 200 }))
    lib.loaded = true
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('opens AddSession, ignores accounts.google.com, preserves existing authUser until YouTube returns, and auto-picks new account', async () => {
    const login = fakeLogin()
    login.page.avatar = true
    const sessionStored: Record<string, string> = {}
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => sessionStored[key] ?? null,
      setItem: (key: string, value: string) => { sessionStored[key] = value },
      removeItem: (key: string) => { delete sessionStored[key] },
    })
    const { reload, stored, assign } = install(login)
    stored[SIGNED_IN_KEY] = '1'
    stored[AUTH_USER_KEY] = '0'
    const { addAccount, consumePendingAddedAccount } = await import('../../src/sign-in')

    addAccount(['0'])
    await vi.advanceTimersByTimeAsync(0)
    expect(calls.some((call) => call.startsWith('goto https://accounts.google.com/AddSession'))).toBe(true)

    login.emitDocument('https://accounts.google.com')
    await poll(2)
    expect(login.close).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()

    login.emitDocument('https://www.youtube.com')
    await poll(1)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(resetIdentity).toHaveBeenCalledOnce()
    expect(sessionStored['yt-client:select-added-account']).toBe('["0"]')

    const switched = consumePendingAddedAccount([
      { authUser: undefined, brandPageId: undefined, selected: true },
      { authUser: '1', brandPageId: BRAND_PAGE_ID, selected: false },
      { authUser: '1', brandPageId: undefined, selected: false },
    ])
    expect(switched).toBe(true)
    expect(stored[AUTH_USER_KEY]).toBe('1')
    expect(stored[CHANNEL_KEY]).toBeUndefined()
    expect(assign).toHaveBeenCalledWith('/')
    expect(sessionStored['yt-client:select-added-account']).toBeUndefined()
    expect(consumePendingAddedAccount([{ authUser: '1' }])).toBe(false)
  })

  it('uses an inline modal titled Add Google account in standalone PWA mode', async () => {
    const inline = createFakeFrame()
    inline.page.avatar = true
    const { reload } = install(inline as unknown as Login)
    const { body } = installDom()
    vi.stubGlobal('navigator', { standalone: true })
    const { addAccount } = await import('../../src/sign-in')

    addAccount(['0'])
    await vi.advanceTimersByTimeAsync(0)
    const title = body.querySelectorAll('.yt-signin-title')[0]
    expect(title?.textContent).toBe('Add Google account')
    await poll(1)
    await vi.advanceTimersByTimeAsync(300)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  })

  it('opens AddSession in a new tab under browser-session sign-in and saves known accounts on Reload click', async () => {
    const sessionStored: Record<string, string> = {}
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => sessionStored[key] ?? null,
      setItem: (key: string, value: string) => { sessionStored[key] = value },
      removeItem: (key: string) => { delete sessionStored[key] },
    })
    const { reload, stored } = install(fakeLogin())
    stored[SIGNED_IN_KEY] = '1'
    stored[AUTH_SOURCE_KEY] = 'browser'
    // what a browser answers with noopener, the tab open or not
    const open = vi.fn<(url: string, target: string, features: string) => null>(() => null)
    vi.stubGlobal('window', Object.assign(new EventTarget(), { open }))
    const { addAccount } = await import('../../src/sign-in')

    addAccount(['0'])
    expect(open).toHaveBeenCalledOnce()
    expect(open.mock.calls[0]![0]).toMatch(/^https:\/\/accounts\.google\.com\/AddSession/)
    expect(open.mock.calls[0]![1]).toBe('_blank')
    expect(open.mock.calls[0]![2]).toBe('noopener,noreferrer')
    expect(lib.attachFrame).not.toHaveBeenCalled()
    expect(showToast).toHaveBeenCalledOnce()
    expect(sessionStored['yt-client:select-added-account']).toBe('["0"]')
    const [, action, options] = showToast.mock.calls[0]! as [string, { label: string, onAction: () => void }, { durationMs?: number }]
    expect(options?.durationMs).toBe(5 * 60_000)
    expect(action.label).toBe('Reload')
    action.onAction()
    expect(reload).toHaveBeenCalledOnce()
  })
})

describe('extension browser-session sign-in', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    calls.length = 0
    clickReasons.length = 0
    styleTags.length = 0
    channels.clear()
    showToast.mockClear()
    dismissToast.mockClear()
    agentHostState.reset()
    resetIdentity.mockClear()
    startPlatform.mockClear()
    lib.attachFrame.mockReset()
    lib.isLocatorUnsupported.mockReset().mockReturnValue(false)
    lib.isPermissionDenied.mockReset().mockReturnValue(false)
    lib.isLocatorDenied.mockReset().mockReturnValue(false)
    lib.isExtensionExposed.mockReset().mockReturnValue(true)
    lib.readExtensionHandshake.mockReset().mockReturnValue({ status: 'ok', abi: 7, required: 7 })
    requestPermissions.mockReset().mockResolvedValue([{ allow: true }])
    getCookie.mockReset().mockResolvedValue(null)
    extFetch.mockReset().mockImplementation(async () => new Response('{}', { status: 200 }))
    lib.loaded = true
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('requests YouTube network access once, retries BackgroundStoppedError, and signs in with browser cookies', async () => {
    const { reload, stored } = install(fakeLogin())
    const bgError = Object.assign(new Error('stopped'), { name: 'BackgroundStoppedError' })
    requestPermissions
      .mockRejectedValueOnce(bgError)
      .mockResolvedValueOnce([{ allow: true }])
    getCookie.mockImplementation(async ({ name }) => {
      if (name === 'LOGIN_INFO') return { name, value: 'login-token' }
      if (name === '__Secure-3PAPISID') return { name, value: 'sec3p/token' }
      return null
    })
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(requestPermissions).toHaveBeenCalledTimes(2)
    expect(requestPermissions).toHaveBeenLastCalledWith([{
      category: 'network',
      hosts: ['www.youtube.com'],
      reason: 'Use your YouTube session on this browser in FTube',
    }])
    expect(lib.attachFrame).not.toHaveBeenCalled()
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(stored[AUTH_SOURCE_KEY]).toBe('browser')
    expect(resetIdentity).toHaveBeenCalledOnce()
  })

  it('offers a single reload when browser sign-in finishes before a stalled engine starts', async () => {
    const { reload, stored } = install(fakeLogin())
    const engine = Promise.withResolvers<{ resetIdentity: typeof resetIdentity }>()
    startEngine.mockReturnValueOnce(engine.promise)
    getCookie.mockImplementation(async ({ name }) => ({ name, value: 'test' }))
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await vi.waitFor(() => expect(stored[AUTH_SOURCE_KEY]).toBe('browser'))
    expect(showToast).not.toHaveBeenCalled()
    await poll(5)
    expect(reload).not.toHaveBeenCalled()
    expect(showToast).toHaveBeenCalledWith('Sign-in is taking longer than expected.', {
      label: 'Reload', onAction: expect.any(Function),
    }, { durationMs: Infinity })
    showToast.mock.calls[0]![1].onAction()
    expect(reload).toHaveBeenCalledOnce()
    engine.resolve({ resetIdentity })
    await poll()
    expect(resetIdentity).toHaveBeenCalledOnce()
    expect(reload).toHaveBeenCalledOnce()
  })

  it('falls back to cloud sign-in when the browser has no YouTube session, and offers direct cloud retry if blocked', async () => {
    const login = fakeLogin()
    const { reload, stored } = install(blocked(), login)
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await vi.waitFor(() => expect(showToast).toHaveBeenCalledOnce())
    expect(lib.attachFrame).toHaveBeenCalledTimes(1)
    const [message, action] = showToast.mock.calls[0]! as [string, { label: string, onAction: () => void }]
    expect(message).toContain('This browser is not signed in to YouTube.')
    expect(action.label).toBe('Sign in')

    // Clicking the toast opens cloud sign-in directly without re-probing the extension.
    action.onAction()
    expect(lib.attachFrame).toHaveBeenCalledTimes(2)
    expect(requestPermissions).toHaveBeenCalledTimes(1)
    login.page.avatar = true
    await poll(1)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(stored[AUTH_SOURCE_KEY]).toBe('synced')
  })

  it('does not auto-open a popup when browser YouTube access is declined, and offers manual cloud sign-in', async () => {
    const login = fakeLogin()
    install(login)
    requestPermissions.mockResolvedValueOnce([{ allow: false }])
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await vi.waitFor(() => expect(showToast).toHaveBeenCalledOnce())
    expect(lib.attachFrame).not.toHaveBeenCalled()
    const [message, action] = showToast.mock.calls[0]! as [string, { label: string, onAction: () => void }]
    expect(message).toBe('Browser YouTube access was declined.')
    expect(action.label).toBe('Sign in with FKN')

    action.onAction()
    expect(lib.attachFrame).toHaveBeenCalledOnce()
  })

  it('falls back to cloud sign-in when browser sign-in fails with ExtensionOutdatedError', async () => {
    const login = fakeLogin()
    const { reload, stored } = install(login)
    requestPermissions.mockRejectedValueOnce(Object.assign(new Error('update extension'), { name: 'ExtensionOutdatedError' }))
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await vi.waitFor(() => expect(lib.attachFrame).toHaveBeenCalledOnce())
    login.page.avatar = true
    await poll(1)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(stored[AUTH_SOURCE_KEY]).toBe('synced')
  })

  it.each([
    ['ordinary', {}],
    ['mixed', { responseContext: { mainAppWebResponseContext: { loggedOut: false } }, item: { loggedOut: true } }],
  ] as const)('signs in with one click when the extension is exposed before loadedLib resolves (%s reply)', async (_, reply) => {
    const { reload, stored } = install(fakeLogin())
    extFetch.mockResolvedValueOnce(Response.json(reply))
    lib.loaded = false
    vi.stubGlobal('document', { documentElement: { dataset: { fknExtension: 'true' } } })
    startPlatform.mockImplementationOnce(async () => {
      lib.loaded = true
      return {}
    })
    getCookie.mockImplementation(async ({ name }) => {
      if (name === 'LOGIN_INFO') return { name, value: 'login-token' }
      if (name === 'SAPISID') return { name, value: 'sapisid-token' }
      return null
    })
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(showToast).not.toHaveBeenCalled()
    expect(requestPermissions).toHaveBeenCalledOnce()
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(stored[AUTH_SOURCE_KEY]).toBe('browser')
  })

  it('falls back synchronously to cloud sign-in when readExtensionHandshake reports outdated', async () => {
    const login = fakeLogin()
    const { reload, stored } = install(login)
    lib.readExtensionHandshake.mockReturnValue({ status: 'outdated', abi: 5, required: 7 })
    const { signIn } = await import('../../src/sign-in')

    signIn()
    expect(requestPermissions).not.toHaveBeenCalled()
    expect(lib.attachFrame).toHaveBeenCalledOnce()
    login.page.avatar = true
    await poll(1)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(stored[AUTH_SOURCE_KEY]).toBe('synced')
  })

  it.each([
    ['loggedOut body', () => new Response('{"responseContext":{"mainAppWebResponseContext":{"loggedOut":true}}}', { status: 200 })],
    ['HTTP 401', () => new Response('{}', { status: 401 })],
  ])('treats stale browser cookies (%s) as signed out and falls back to cloud sign-in', async (_label, makeAnswer) => {
    const login = fakeLogin()
    const { reload, stored } = install(blocked(), login)
    getCookie.mockImplementation(async ({ name }) => {
      if (name === 'LOGIN_INFO') return { name, value: 'stale-login' }
      if (name === 'SAPISID') return { name, value: 'stale-sapisid' }
      return null
    })
    extFetch.mockResolvedValueOnce(makeAnswer())
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await vi.waitFor(() => expect(showToast).toHaveBeenCalledOnce())
    expect(reload).not.toHaveBeenCalled()
    expect(stored[SIGNED_IN_KEY]).toBeUndefined()
    expect(stored[AUTH_SOURCE_KEY]).toBeUndefined()
    expect(lib.attachFrame).toHaveBeenCalledTimes(1)
    expect(extFetch).toHaveBeenCalledOnce()
    const [, init] = extFetch.mock.calls[0]!
    const headers = init?.headers as Record<string, string>
    expect(headers.authorization).toMatch(/^SAPISIDHASH \d+_[0-9a-f]{40}$/)
    expect(init?.credentials).toBe('include')
    expect(showToast.mock.calls[0]![0]).toContain('This browser is not signed in to YouTube.')
  })

  it('still completes browser sign-in on transient accounts_list network errors, and surfaces PermissionDeniedError as declined', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { reload, stored } = install(fakeLogin())
      getCookie.mockImplementation(async ({ name }) => {
        if (name === 'LOGIN_INFO') return { name, value: 'login-token' }
        if (name === 'SAPISID') return { name, value: 'sapisid-token' }
        return null
      })
      extFetch.mockRejectedValueOnce(new TypeError('network down'))
      const mod1 = await import('../../src/sign-in')

      mod1.signIn()
      await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
      expect(stored[SIGNED_IN_KEY]).toBe('1')
      expect(stored[AUTH_SOURCE_KEY]).toBe('browser')

      vi.resetModules()
      showToast.mockClear()
      extFetch.mockReset().mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'PermissionDeniedError' }))
      lib.isPermissionDenied.mockImplementation((err) => err instanceof Error && err.name === 'PermissionDeniedError')
      const { reload: reload2, stored: stored2 } = install(fakeLogin())
      const mod2 = await import('../../src/sign-in')

      mod2.signIn()
      await vi.waitFor(() => expect(showToast).toHaveBeenCalledOnce())
      expect(reload2).not.toHaveBeenCalled()
      expect(stored2[SIGNED_IN_KEY]).toBeUndefined()
      expect(showToast.mock.calls[0]![0]).toBe('Browser YouTube access was declined.')
    } finally {
      warn.mockRestore()
    }
  })

  it('waits for the extension grant commit window before reloading after a sheet prompt', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const { reload, stored } = install(fakeLogin())
    requestPermissions.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60))
      return [{ allow: true }]
    })
    getCookie.mockImplementation(async ({ name }) => {
      if (name === 'LOGIN_INFO') return { name, value: 'login-token' }
      if (name === 'SAPISID') return { name, value: 'sapisid-token' }
      return null
    })
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await vi.advanceTimersByTimeAsync(60)
    await vi.advanceTimersByTimeAsync(100)
    expect(reload).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(200)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(stored[AUTH_SOURCE_KEY]).toBe('browser')
  })

  it('exits fullscreen and clears fullscreenElement before requesting extension permission', async () => {
    const { reload, stored } = install(fakeLogin())
    const order: string[] = []
    let resolveExit!: () => void
    const doc = {
      fullscreenElement: {} as Element | null,
      documentElement: { dataset: { fknExtension: 'true' } },
      exitFullscreen: vi.fn(() => {
        order.push('exit-start')
        return new Promise<void>((resolve) => {
          resolveExit = () => {
            doc.fullscreenElement = null
            order.push('exit-done')
            resolve()
          }
        })
      }),
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    }
    vi.stubGlobal('document', doc)
    requestPermissions.mockImplementationOnce(async () => {
      order.push(`request:${doc.fullscreenElement === null ? 'cleared' : 'active'}`)
      return [{ allow: true }]
    })
    getCookie.mockImplementation(async ({ name }) => {
      if (name === 'LOGIN_INFO') return { name, value: 'login-token' }
      if (name === 'SAPISID') return { name, value: 'sapisid-token' }
      return null
    })
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await Promise.resolve()
    expect(doc.exitFullscreen).toHaveBeenCalledOnce()
    expect(requestPermissions).not.toHaveBeenCalled()

    resolveExit()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(order).toEqual(['exit-start', 'exit-done', 'request:cleared'])
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(stored[AUTH_SOURCE_KEY]).toBe('browser')
  })

  it('exits fullscreen before requesting permission on the delayed extension boot path', async () => {
    const { reload, stored } = install(fakeLogin())
    const order: string[] = []
    lib.loaded = false
    const doc = {
      fullscreenElement: {} as Element | null,
      documentElement: { dataset: { fknExtension: 'true' } },
      exitFullscreen: vi.fn(async () => {
        order.push('exit')
        doc.fullscreenElement = null
      }),
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    }
    vi.stubGlobal('document', doc)
    startPlatform.mockImplementationOnce(async () => {
      order.push('startPlatform')
      lib.loaded = true
      return {}
    })
    requestPermissions.mockImplementationOnce(async () => {
      order.push(`request:${doc.fullscreenElement === null ? 'cleared' : 'active'}`)
      return [{ allow: true }]
    })
    getCookie.mockImplementation(async ({ name }) => {
      if (name === 'LOGIN_INFO') return { name, value: 'login-token' }
      if (name === 'SAPISID') return { name, value: 'sapisid-token' }
      return null
    })
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(order).toEqual(['startPlatform', 'exit', 'request:cleared'])
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(stored[AUTH_SOURCE_KEY]).toBe('browser')
  })

  it('continues browser sign-in when exitFullscreen rejects', async () => {
    const { reload, stored } = install(fakeLogin())
    const doc = {
      fullscreenElement: {} as Element | null,
      documentElement: { dataset: { fknExtension: 'true' } },
      exitFullscreen: vi.fn().mockRejectedValue(new Error('exit blocked')),
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    }
    vi.stubGlobal('document', doc)
    getCookie.mockImplementation(async ({ name }) => {
      if (name === 'LOGIN_INFO') return { name, value: 'login-token' }
      if (name === 'SAPISID') return { name, value: 'sapisid-token' }
      return null
    })
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(doc.exitFullscreen).toHaveBeenCalledOnce()
    expect(requestPermissions).toHaveBeenCalledOnce()
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    expect(stored[AUTH_SOURCE_KEY]).toBe('browser')
  })

  it('does not call exitFullscreen when not in fullscreen', async () => {
    const { reload } = install(fakeLogin())
    const exitFullscreen = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('document', {
      fullscreenElement: null,
      documentElement: { dataset: { fknExtension: 'true' } },
      exitFullscreen,
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    })
    getCookie.mockImplementation(async ({ name }) => {
      if (name === 'LOGIN_INFO') return { name, value: 'login-token' }
      if (name === 'SAPISID') return { name, value: 'sapisid-token' }
      return null
    })
    const { signIn } = await import('../../src/sign-in')

    signIn()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(exitFullscreen).not.toHaveBeenCalled()
  })
})

describe("the page left at Scramjet's old sign-in window path", () => {
  // the opener in a tab from before the deploy closes a window that names another build and reloads once into this one
  it('says hello to its opener as another build, the message that tab waits for', () => {
    const script = /<script>([\s\S]*?)<\/script>/.exec(scramjetSignInStub)?.[1]
    expect(script).toBeDefined()
    const posted: { message: unknown, origin: string }[] = []
    // eslint-disable-next-line no-implied-eval
    new Function('opener', 'location', script!)({ postMessage: (message: unknown, origin: string) => posted.push({ message, origin }) }, { origin: 'https://youtube.fkn.app' })
    expect(posted).toEqual([{ message: { type: 'yt-client-signin-hello', build: 'scramjet-removed' }, origin: 'https://youtube.fkn.app' }])
  })
})
