import type { AttachFrameOptions, Frame, WindowFrame } from '@fkn/lib'
import type { AuthAdapter, AuthOutcome, AuthStepContext, ClientSource, FknClient } from '@banou/fkn-3p-auth'
import type { AuthSource } from './engine/signed-in'

import { clearThirdPartyCookies, createSessionSync, openAuthWindow } from '@banou/fkn-3p-auth'
import { youtubeAuthAdapter } from '@banou/fkn-3p-auth/google'

import { dismissToast, showToast } from './components/ui/toast'
import { INTERFACE_LANGUAGE } from './engine/accept-language'
import { accountsListReportsSignOut } from './engine/account-status'
import type { AgentHostState } from './engine/agent-host'
import { getAgentState, isAgentAwaitingConsent, mountHiddenFrame, onAgentState, stopAgentHost } from './engine/agent-host'
import { resetEngine, startEngine } from './engine/client'
import { loadedLib, startPlatform } from './engine/platform'
import { afterCloudCheck } from './engine/session-recovery'
import { BROWSER_SIGN_IN_REASON, clearSignedIn, ensureSignedIn, markSignedIn, playsAsNobody, readAuthSource, readAuthUser, readChannel, readSignedIn, storeAuthUser, storeChannel } from './engine/signed-in'
import { clearDismissedNotifications } from './notifications/dismissed'
import { exitFullscreenIfActive } from './player/fullscreen'
import { endPlaces } from './player/places'
import { mountSignInModal } from './sign-in-modal'
import { WEB_CLIENT_VERSION } from './sources/youtube/client-version'
import { clearSeenSubscriptions } from './subscriptions/seen'
import { clearUndo, setUndoAccountScope } from './undo'

setUndoAccountScope(() => (
  typeof localStorage === 'undefined'
    ? 'ssr'
    : `${readSignedIn() ? 'in' : 'out'}:${readAuthUser() ?? '0'}:${readChannel() ?? ''}`
))

/**
 * How a sign-in through FKN's window ended: `'authed'` once youtube.com showed its avatar there, the window closed
 * and its cookies committed to FKN's jar; `'closed'` when the window ended first; `'blocked'` when the browser opened
 * no window; `'unsupported'` when FKN refused a window.
 */
export type SignInOutcome = 'authed' | 'closed' | 'blocked' | 'unsupported'

// youtube.com first, where a click on its own Sign in link carries the hop to Google: a direct ServiceLogin entry
// does not get past the identifier (projects/mirage-google-login.md); ?app=desktop avoids m.youtube.com redirects
// on mobile UAs without setting a persistent desktop preference cookie, while m.youtube.com stays allowed as fallback
const SIGN_IN_URL = 'https://www.youtube.com/?app=desktop'
const ADD_ACCOUNT_URL = 'https://accounts.google.com/AddSession?service=youtube&uilel=3&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Ddesktop%26hl%3Den%26next%3Dhttps%253A%252F%252Fwww.youtube.com%252F&hl=en'
const SIGN_IN_DOMAINS = ['www.youtube.com', 'm.youtube.com', 'accounts.google.com']
const YOUTUBE_HOSTS = new Set(['www.youtube.com', 'm.youtube.com'])
const MOBILE_YOUTUBE_HOST = 'm.youtube.com'
const SIGN_IN_LINK = 'a[href*="ServiceLogin"]'
const MOBILE_YOU_TAB = '[role="tab"].pivot-you'
// youtube.com's signed-in header; a SAPISID left in the jar by an ended session would read as signed in
const AVATAR = '#avatar-btn, button.topbar-menu-button-avatar-button'
const SIGNED_IN_GUIDE = [
  'ytd-guide-subscriptions-section-renderer',
  'ytd-guide-renderer a[href="/playlist?list=WL"]',
  'ytd-guide-renderer a[href="/playlist?list=LL"]',
  'ytd-guide-renderer a[href="/feed/channels"]',
].join(', ')
const SIGNED_IN_SELECTOR = `${AVATAR}, ${SIGNED_IN_GUIDE}`
const YOUTUBE_LOGGED_IN_MARKER = '"LOGGED_IN":true'
const YOUTUBE_LOGGED_OUT_MARKER = '"LOGGED_IN":false'
const SIGN_IN_INTERACTION_REASON = 'Use your YouTube account in FTube'
const ADD_ACCOUNT_INTERACTION_REASON = 'Add another YouTube account in FTube'
const BROWSER_SIGN_IN_HOST = 'www.youtube.com'
const BROWSER_SIGN_IN_ORIGIN = 'https://www.youtube.com'
const BROWSER_SESSION_VERIFY_TIMEOUT_MS = 8_000
const BROWSER_GRANT_COMMIT_MS = 250
const BROWSER_ACCOUNTS_LIST_URL = 'https://www.youtube.com/youtubei/v1/account/accounts_list?prettyPrint=false&alt=json'
const PENDING_ADDED_ACCOUNT_KEY = 'yt-client:select-added-account'
const IS_VISIBLE_TIMEOUT_MS = 250
// Inline attachFrame shares the persistent jar without WindowFrame's close flush, so pause briefly after authed
// navigation for Mirage's scheduled IndexedDB cookie commit before removing the iframe.
const INLINE_COOKIE_COMMIT_MS = 250
const MODAL_ABORTED = Symbol('modal-aborted')

// every tab's engine reads the session and the channel once at boot, so a sign-in, a sign-out or a switch in any tab reloads them all
const SIGNED_IN_CHANNEL = 'yt-client-signed-in'
const SIGNED_IN = 'signed-in'
const SIGNED_OUT = 'signed-out'
const SWITCHED = 'switched'
const SIGNING_OUT = 'signing-out'

type TabMessage = typeof SIGNED_IN | typeof SIGNED_OUT | typeof SWITCHED | typeof SIGNING_OUT

let opening = false
let finishing = false

/** Returns whether FTube is running inside an installed standalone home-screen WebApp. */
export const isStandalonePwa = (): boolean =>
  (typeof navigator !== 'undefined' && (navigator as { standalone?: boolean }).standalone === true)
  || (typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(display-mode: standalone)').matches === true)

const hasDomHost = () => typeof document !== 'undefined' && Boolean(document.body)

// the /signin page has nothing left for a signed-in person
const landSignedIn = () => {
  if (location.pathname === '/signin') location.assign('/')
  else location.reload()
}

const sessionSync = createSessionSync<TabMessage>({
  channelName: SIGNED_IN_CHANNEL,
  closeOnMessage: (message) => message === SIGNED_IN && !finishing,
  onMessage: (message) => {
    // a player that another app shows can share its origin, and so these messages, with the person's own FTube
    if (playsAsNobody()) return
    if (message === SIGNING_OUT) {
      clearSeenSubscriptions()
      clearDismissedNotifications()
      clearUndo()
      resetEngine()
      stopAgentHost()
      return
    }
    if (message === SIGNED_OUT || message === SWITCHED) {
      clearSeenSubscriptions()
      clearDismissedNotifications()
      if (message === SIGNED_OUT) endPlaces()
      clearUndo()
      location.reload()
      return
    }
    if (message !== SIGNED_IN || finishing) return
    finishing = true
    clearUndo()
    landSignedIn()
  },
})

const clearPendingAddedAccounts = () => {
  if (typeof sessionStorage === 'undefined') return
  try {
    sessionStorage.removeItem(PENDING_ADDED_ACCOUNT_KEY)
  } catch {}
}

const writePendingAddedAccounts = (knownAuthUsers: string[]) => {
  if (knownAuthUsers.length === 0 || typeof sessionStorage === 'undefined') return
  try {
    sessionStorage.setItem(PENDING_ADDED_ACCOUNT_KEY, JSON.stringify(knownAuthUsers))
  } catch {}
}

const SIGN_IN_RETURN = 'ftube:check-sign-in'
let returning = false
try {
  returning = sessionStorage.getItem(SIGN_IN_RETURN) === '1'
  sessionStorage.removeItem(SIGN_IN_RETURN)
} catch {}

const showSignInReturnFailure = () => {
  // Only a cloud sign-in sets this marker. If the account check cleared the
  // saved choice, reopen that window directly on click. Going through signIn
  // would ask for browser access again and could lose the popup gesture.
  const action = readSignedIn()
    ? { label: 'Check again', onAction: () => location.reload() }
    : { label: 'Sign in', onAction: () => startCloudSignIn() }
  showToast('FTube could not confirm your sign-in.', action, { durationMs: 15_000 })
}

/** Called once the header has a session answer. Only the tab that completed sign-in
 * can offer a recheck, and closing a window alone never establishes a session. */
export const checkSignInReturn = (signedIn: boolean) => {
  if (!returning) return
  returning = false
  if (signedIn) return
  if (isAgentAwaitingConsent()) {
    const notice = showToast('Allow YouTube access in FKN to finish signing in.', undefined, { durationMs: Number.POSITIVE_INFINITY })
    let settled = false
    let cleanup: () => void = () => {}
    const settle = (state: AgentHostState) => {
      if (settled || state === 'attaching' || state === 'idle') return
      settled = true
      cleanup()
      dismissToast(notice)
      if (state !== 'ready' && !finishing) showSignInReturnFailure()
    }
    cleanup = onAgentState(settle)
    if (settled) cleanup()
    else if (!isAgentAwaitingConsent()) settle(getAgentState())
    return
  }
  afterCloudCheck(() => {
    if (!opening && !finishing) showSignInReturnFailure()
  })
}

const finishSignIn = async (source: AuthSource = 'cloud') => {
  if (finishing) return
  finishing = true
  clearPendingAddedAccounts()
  markSignedIn(source)
  clearUndo()
  // The old engine can still be awaiting a retry when the popup confirms.
  // A slow completion and a press on Reload must cause just one navigation.
  let landed = false
  const finish = () => {
    if (landed) return
    landed = true
    if (source === 'cloud') {
      try { sessionStorage.setItem(SIGN_IN_RETURN, '1') } catch {}
    }
    landSignedIn()
  }
  let notice: number | undefined
  const timer = source === 'cloud' ? setTimeout(() => {
    notice = showToast('Sign-in is taking longer than expected.', { label: 'Reload', onAction: finish }, { durationMs: Infinity })
  }, 5_000) : undefined
  await startEngine().then((engine) => engine.resetIdentity()).catch(() => {})
  clearTimeout(timer)
  if (notice !== undefined) dismissToast(notice)
  if (landed) return
  sessionSync.post(SIGNED_IN)
  finish()
}

const finishAddAccount = async (knownAuthUsers: string[]) => {
  if (finishing) return
  finishing = true
  ensureSignedIn()
  writePendingAddedAccounts(knownAuthUsers)
  clearSeenSubscriptions()
  clearDismissedNotifications()
  clearUndo()
  await startEngine().then((engine) => engine.resetIdentity()).catch(() => {})
  sessionSync.post(SWITCHED)
  landSignedIn()
}

const originHost = (origin: string): string | undefined => {
  if (!origin) return ''
  try {
    return new URL(origin).hostname
  } catch {
    return undefined
  }
}

const isYouTubeOrigin = (origin: string): boolean => {
  const host = originHost(origin)
  return host === '' || (host !== undefined && YOUTUBE_HOSTS.has(host))
}

const isLocatorVisible = async (frame: Pick<WindowFrame, 'locator'>, selector: string): Promise<boolean> => {
  const locator = frame.locator(selector)
  if (await locator.count() === 0) return false
  try {
    return await locator.first().isVisible({ timeout: IS_VISIBLE_TIMEOUT_MS })
  } catch (error) {
    if ((error as { name?: unknown } | null)?.name === 'TimeoutError') return false
    throw error
  }
}

const isAssistDenied = (clientSource: ClientSource, error: unknown): boolean => {
  if (resolveClient(clientSource)?.isPermissionDenied?.(error)) return true
  const fullLib = loadedLib()
  if (fullLib?.isPermissionDenied?.(error) || fullLib?.isLocatorDenied?.(error)) return true
  const name = (error as { name?: unknown } | null)?.name
  return name === 'PermissionDeniedError' || name === 'LocatorDeniedError'
}

const isLocatorUnsupported = (clientSource: ClientSource, error: unknown): boolean =>
  resolveClient(clientSource)?.isLocatorUnsupported?.(error)
  || loadedLib()?.isLocatorUnsupported?.(error)
  || (error as { name?: unknown } | null)?.name === 'LocatorUnsupportedError'

// Cover 5 one-second polls (isSignedIn + onTick) for frame/document mount; fail after that if locator stays unsupported.
const MAX_TRANSIENT_LOCATOR_UNSUPPORTED = 10

type ScriptLocator = ReturnType<Frame['locator']> & {
  getByText?: (text: string) => { count: () => Promise<number> }
}

const isYouTubeDocumentSignedIn = async (
  frame: Frame,
  ctx: AuthStepContext,
  baseIsSignedIn: AuthAdapter<void>['isSignedIn'],
): Promise<boolean> => {
  if (!isYouTubeOrigin(ctx.origin)) return false
  if (await baseIsSignedIn(frame, ctx)) return true
  const scripts = frame.locator('script') as ScriptLocator
  if (typeof scripts.getByText !== 'function') return false
  if (await scripts.getByText(YOUTUBE_LOGGED_IN_MARKER).count() === 0) return false
  return await scripts.getByText(YOUTUBE_LOGGED_OUT_MARKER).count() === 0
}

const createYouTubeSignInAdapter = (clientSource: ClientSource): AuthAdapter<void> => {
  const base = youtubeAuthAdapter({
    entryUrl: SIGN_IN_URL,
    domains: SIGN_IN_DOMAINS,
    signedInSelector: SIGNED_IN_SELECTOR,
    cookies: 'persistent',
    interactionReason: SIGN_IN_INTERACTION_REASON,
  })
  const baseOnTick = base.onTick
  let assistDisabled = false
  let consecutiveLocatorUnsupported = 0

  const tolerateLocatorUnsupported = (error: unknown): boolean => {
    if (!isLocatorUnsupported(clientSource, error)) return false
    consecutiveLocatorUnsupported += 1
    return consecutiveLocatorUnsupported <= MAX_TRANSIENT_LOCATOR_UNSUPPORTED
  }

  return {
    ...base,
    isSignedIn: async (frame, ctx) => {
      try {
        const signedIn = await isYouTubeDocumentSignedIn(frame, ctx, base.isSignedIn)
        consecutiveLocatorUnsupported = 0
        return signedIn
      } catch (error) {
        if (tolerateLocatorUnsupported(error)) return false
        throw error
      }
    },
    onTick: async (ctx: AuthStepContext) => {
      if (assistDisabled || ctx.signal.aborted) return
      try {
        await baseOnTick?.(ctx)
        if (ctx.signal.aborted || !isYouTubeOrigin(ctx.origin)) {
          consecutiveLocatorUnsupported = 0
          return
        }
        if (await isLocatorVisible(ctx.frame, SIGN_IN_LINK)) {
          consecutiveLocatorUnsupported = 0
          if (originHost(ctx.origin) === MOBILE_YOUTUBE_HOST) {
            await ctx.once('click-service-login', async () => {
              await ctx.frame.locator(SIGN_IN_LINK).first().click({ reason: SIGN_IN_INTERACTION_REASON })
            })
          }
          return
        }
        if (await isLocatorVisible(ctx.frame, MOBILE_YOU_TAB)) {
          await ctx.once('open-mobile-you-tab', async () => {
            await ctx.frame.locator(MOBILE_YOU_TAB).first().click({ reason: SIGN_IN_INTERACTION_REASON })
          })
        }
        consecutiveLocatorUnsupported = 0
      } catch (error) {
        if (tolerateLocatorUnsupported(error)) return
        if (isAssistDenied(clientSource, error)) {
          assistDisabled = true
          return
        }
        throw error
      }
    },
  }
}

const createYouTubeAddAccountAdapter = (clientSource: ClientSource): AuthAdapter<void> => {
  const base = youtubeAuthAdapter({
    id: 'youtube-add-account',
    entryUrl: ADD_ACCOUNT_URL,
    domains: SIGN_IN_DOMAINS,
    loginLinkSelector: '',
    signedInSelector: SIGNED_IN_SELECTOR,
    cookies: 'persistent',
    interactionReason: ADD_ACCOUNT_INTERACTION_REASON,
  })
  const baseOnTick = base.onTick
  let assistDisabled = false
  let consecutiveLocatorUnsupported = 0

  const tolerateLocatorUnsupported = (error: unknown): boolean => {
    if (!isLocatorUnsupported(clientSource, error)) return false
    consecutiveLocatorUnsupported += 1
    return consecutiveLocatorUnsupported <= MAX_TRANSIENT_LOCATOR_UNSUPPORTED
  }

  return {
    ...base,
    isSignedIn: async (frame, ctx) => {
      if (!isYouTubeOrigin(ctx.origin)) {
        consecutiveLocatorUnsupported = 0
        return false
      }
      try {
        const signedIn = await isYouTubeDocumentSignedIn(frame, ctx, base.isSignedIn)
        consecutiveLocatorUnsupported = 0
        return signedIn
      } catch (error) {
        if (tolerateLocatorUnsupported(error)) return false
        throw error
      }
    },
    onTick: async (ctx: AuthStepContext) => {
      if (assistDisabled || ctx.signal.aborted) return
      try {
        await baseOnTick?.(ctx)
        consecutiveLocatorUnsupported = 0
      } catch (error) {
        if (tolerateLocatorUnsupported(error)) return
        if (isAssistDenied(clientSource, error)) {
          assistDisabled = true
          return
        }
        throw error
      }
    },
  }
}

const isTerminal = (error: unknown) => loadedLib()?.isTerminalError?.(error) ?? false

const resolveClient = (source: ClientSource): FknClient | undefined =>
  typeof source === 'function' ? source() : source

const mapOutcome = (outcome: AuthOutcome<void>): SignInOutcome => {
  if (outcome.status === 'authed') return 'authed'
  if (outcome.status === 'closed') return 'closed'
  if (outcome.status === 'blocked') return 'blocked'
  if (outcome.status === 'unsupported' || outcome.status === 'not-ready') return 'unsupported'
  if (outcome.error === MODAL_ABORTED || isTerminal(outcome.error)) return 'closed'
  throw outcome.error
}

const openInlineAuth = (lib: FknClient, baseAdapter: AuthAdapter<void>, modalTitle: string): Promise<SignInOutcome> => {
  void exitFullscreenIfActive()
  const modal = mountSignInModal(modalTitle)
  let settled = false
  let shouldCommit = false
  let attached: Frame | undefined
  const waitClosed = modal.closed.then(() => 'closed' as const)

  const closeModal = async () => {
    if (settled) return
    settled = true
    if (shouldCommit && attached) {
      if (typeof attached.flushCookies === 'function') {
        await attached.flushCookies().catch(() => {})
      } else {
        await new Promise((resolve) => setTimeout(resolve, INLINE_COOKIE_COMMIT_MS))
      }
    }
    modal.close()
  }

  const inlineClient: FknClient = {
    isLocatorInvalid: (error) => lib.isLocatorInvalid(error),
    isLocatorUnsupported: (error) => lib.isLocatorUnsupported(error),
    isPermissionDenied: (error) => lib.isPermissionDenied(error),
    attachFrame: ((options: AttachFrameOptions) => {
      const attaching = lib.attachFrame({
        iframe: modal.iframe,
        domains: options.domains,
        cookies: options.cookies,
        ...(options.permissions ? { permissions: options.permissions } : {}),
      }).then((frame) => {
        attached = frame
        return frame
      })
      void attaching.catch(() => {})
      return Promise.race([attaching, waitClosed]).then((value): WindowFrame => {
        if (value === 'closed') throw MODAL_ABORTED
        // `@fkn/lib` builds Frame handles from closure-backed object literals with no private class fields.
        return Object.assign(Object.create(value) as Frame, {
          closed: modal.closed,
          close: closeModal,
        })
      })
    }) as FknClient['attachFrame'],
  }

  const inlineAdapter: AuthAdapter<void> = {
    ...baseAdapter,
    isSignedIn: async (frame, ctx) => {
      const signedIn = await baseAdapter.isSignedIn(frame, ctx)
      if (signedIn) shouldCommit = true
      return signedIn
    },
  }

  return openAuthWindow(inlineAdapter, {
    client: inlineClient,
    cookies: 'persistent',
    onOpen: (frame) => {
      sessionSync.registerWindow(frame)
    },
  })
    .then(mapOutcome)
    .finally(() => {
      settled = true
      modal.close()
    })
}

const openManagedAuthWindow = (
  clientSource: ClientSource,
  createAdapter: (source: ClientSource) => AuthAdapter<void>,
  modalTitle: string,
): Promise<SignInOutcome> => {
  if (isStandalonePwa() && hasDomHost()) {
    const lib = resolveClient(clientSource)
    return lib ? openInlineAuth(lib, createAdapter(lib), modalTitle) : Promise.resolve('unsupported')
  }
  // first statement on purpose so popup activation stays intact
  return openAuthWindow(createAdapter(clientSource), {
    client: clientSource,
    cookies: 'persistent',
    onOpen: (frame) => {
      sessionSync.registerWindow(frame)
    },
  }).then((outcome) => {
    if (
      outcome.status === 'unsupported'
      && outcome.reason === 'refused'
      && outcome.refusalReason === 'jar-unreachable'
      && hasDomHost()
    ) {
      const lib = resolveClient(clientSource)
      if (lib) return openInlineAuth(lib, createAdapter(lib), modalTitle)
    }
    return mapOutcome(outcome)
  })
}

/**
 * Opens youtube.com on the jar every fkn.app app shares ('persistent'), clicks its Sign in link, and
 * resolves once youtube.com shows the account there, the popup/modal ended, or FKN refused a window. Uses an
 * inline modal iframe directly when running as a standalone PWA (or on `jar-unreachable`) so iOS Home Screen
 * apps keep the app's persistent cookie partition. Call directly in the click handler without an await first so
 * non-standalone browsers preserve popup activation.
 */
export const openSignInWindow = (clientSource: ClientSource = () => loadedLib()): Promise<SignInOutcome> =>
  openManagedAuthWindow(clientSource, createYouTubeSignInAdapter, 'Sign in to YouTube')

/**
 * Opens Google's AddSession flow on FKN's shared persistent jar and resolves once Google redirects back to
 * YouTube with an active session avatar, the window closed, or FKN refused a window. Call synchronously from a
 * click handler so popup activation is preserved.
 */
export const openAddAccountWindow = (clientSource: ClientSource = () => loadedLib()): Promise<SignInOutcome> =>
  openManagedAuthWindow(clientSource, createYouTubeAddAccountAdapter, 'Add Google account')

export type BrowserSignInOutcome = 'authed' | 'signed-out' | 'denied' | 'unsupported'

const computeSapisidHash = async (sapisid: string, nowSeconds = Math.floor(Date.now() / 1000)): Promise<string> => {
  const bytes = new TextEncoder().encode(`${nowSeconds} ${sapisid} ${BROWSER_SIGN_IN_ORIGIN}`)
  const digest = await crypto.subtle.digest('SHA-1', bytes)
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `SAPISIDHASH ${nowSeconds}_${hex}`
}

const isExtensionDomExposed = () =>
  typeof document !== 'undefined' && document.documentElement?.dataset?.fknExtension === 'true'

const isExtensionOutdated = (lib: Partial<typeof import('@fkn/lib')>) =>
  lib.readExtensionHandshake?.().status === 'outdated'

const signInWithBrowserSession = async (
  lib: Partial<typeof import('@fkn/lib')>,
): Promise<BrowserSignInOutcome> => {
  if (isExtensionOutdated(lib)) return 'unsupported'
  const ext = lib.extension
  if (!ext?.permissions?.request || !ext?.cookies?.get) return 'unsupported'
  const isBgStopped = (error: unknown) =>
    Boolean(lib.isBackgroundStopped?.(error)) || (error instanceof Error && error.name === 'BackgroundStoppedError')
  const isPermDenied = (error: unknown) =>
    Boolean(lib.isPermissionDenied?.(error)) || (error instanceof Error && error.name === 'PermissionDeniedError')
  const retryOnBgStop = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run()
    } catch (error) {
      if (isBgStopped(error)) return await run()
      throw error
    }
  }
  try {
    await exitFullscreenIfActive()
    const requestedAt = Date.now()
    const [grant] = await retryOnBgStop(() => ext.permissions.request([{
      category: 'network',
      hosts: [BROWSER_SIGN_IN_HOST],
      reason: BROWSER_SIGN_IN_REASON,
    }]))
    if (!grant?.allow) return 'denied'
    const grantedAt = Date.now()
    const [login, sapisid, secure] = await retryOnBgStop(() => Promise.all(
      ['LOGIN_INFO', 'SAPISID', '__Secure-3PAPISID'].map((name) => ext.cookies.get({
        url: BROWSER_SIGN_IN_ORIGIN,
        name,
      })),
    ))
    const sapisidValue = sapisid?.value || secure?.value
    if (!login?.value || !sapisidValue) return 'signed-out'

    if (typeof ext.fetch === 'function' && typeof crypto !== 'undefined' && typeof crypto.subtle?.digest === 'function') {
      const verifyAbort = new AbortController()
      const verifyTimer = setTimeout(() => verifyAbort.abort(), BROWSER_SESSION_VERIFY_TIMEOUT_MS)
      try {
        const authHeader = await computeSapisidHash(sapisidValue)
        const response = await retryOnBgStop(() => ext.fetch(BROWSER_ACCOUNTS_LIST_URL, {
          method: 'POST',
          credentials: 'include',
          redirect: 'follow',
          signal: verifyAbort.signal,
          headers: {
            'content-type': 'application/json',
            authorization: authHeader,
            'x-goog-authuser': '0',
            origin: BROWSER_SIGN_IN_ORIGIN,
            referer: `${BROWSER_SIGN_IN_ORIGIN}/`,
          },
          body: JSON.stringify({
            context: {
              client: {
                clientName: 'WEB',
                clientVersion: WEB_CLIENT_VERSION,
                hl: INTERFACE_LANGUAGE,
              },
            },
          }),
        }))
        if (response.status === 401) {
          void response.body?.cancel().catch(() => {})
          return 'signed-out'
        }
        if (response.ok) {
          const text = await response.text()
          if (accountsListReportsSignOut(text)) return 'signed-out'
        } else {
          void response.body?.cancel().catch(() => {})
        }
      } catch (error) {
        if (isPermDenied(error)) return 'denied'
        console.warn('[yt-client] browser session check failed:', error instanceof Error ? error.message : String(error))
      } finally {
        clearTimeout(verifyTimer)
        verifyAbort.abort()
      }
    }

    // Extension recordDecisions runs fire-and-forget when the sheet settles; hold reload briefly so the saved grant lands before boot.
    if (grantedAt - requestedAt >= 50) {
      const remaining = BROWSER_GRANT_COMMIT_MS - (Date.now() - grantedAt)
      if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining))
    }
    return 'authed'
  } catch (error) {
    if (isPermDenied(error)) return 'denied'
    console.warn('[yt-client] browser sign-in failed:', error instanceof Error ? error.message : String(error))
    return 'unsupported'
  }
}

const startCloudSignIn = (options?: { fallbackMessage?: string }) => {
  if (finishing || opening) return
  if (!loadedLib()) {
    void startPlatform().then(
      () => showToast('Sign-in is ready.', { label: 'Sign in', onAction: signIn }),
      () => showToast('Sign-in could not start.', { label: 'Try again', onAction: signIn }),
    )
    return
  }
  opening = true
  const retryCloud = () => startCloudSignIn()
  const auth = openSignInWindow(() => loadedLib())
  void exitFullscreenIfActive()
  void auth.then(
    (outcome) => {
      opening = false
      if (outcome === 'blocked') {
        if (options?.fallbackMessage) {
          showToast(`${options.fallbackMessage} Open the sign-in window to continue.`, { label: 'Sign in', onAction: retryCloud })
        } else {
          showToast('The browser blocked the sign-in window. Allow pop-ups for this site.', { label: 'Try again', onAction: retryCloud })
        }
      } else if (outcome === 'unsupported') {
        showToast('Sign-in could not open.', { label: 'Try again', onAction: retryCloud })
      } else if (outcome === 'authed') {
        void finishSignIn('cloud')
      } else if (outcome === 'closed' && !finishing) {
        showToast('Sign-in closed before confirmation.', { label: 'Try again', onAction: retryCloud })
      }
    },
    (error: unknown) => {
      opening = false
      console.warn('[yt-client] sign-in failed:', error instanceof Error ? error.message : String(error))
      showToast('Sign-in could not open.', { label: 'Try again', onAction: retryCloud })
    },
  )
}

const runBrowserSignIn = (lib: Partial<typeof import('@fkn/lib')>) => {
  opening = true
  const fallbackToCloud = () => startCloudSignIn()
  void signInWithBrowserSession(lib).then(
    (outcome) => {
      opening = false
      if (finishing) return
      if (outcome === 'authed') {
        void finishSignIn('browser')
      } else if (outcome === 'denied') {
        showToast('Browser YouTube access was declined.', { label: 'Sign in with FKN', onAction: fallbackToCloud })
      } else if (outcome === 'signed-out') {
        startCloudSignIn({ fallbackMessage: 'This browser is not signed in to YouTube.' })
      } else {
        startCloudSignIn({ fallbackMessage: "Could not use this browser's YouTube session." })
      }
    },
    (error: unknown) => {
      opening = false
      if (finishing) return
      console.warn('[yt-client] browser sign-in failed:', error instanceof Error ? error.message : String(error))
      startCloudSignIn({ fallbackMessage: "Could not use this browser's YouTube session." })
    },
  )
}

/** What every Sign in control calls on its click. While a window or probe is active, a click does nothing more. */
export const signIn = () => {
  if (finishing || opening) return
  const lib = loadedLib()
  if (!lib) {
    if (isExtensionDomExposed()) {
      opening = true
      void startPlatform().then(
        () => {
          opening = false
          if (finishing) return
          const ready = loadedLib()
          if (ready && ready.isExtensionExposed?.() && !isExtensionOutdated(ready)) {
            runBrowserSignIn(ready)
            return
          }
          void exitFullscreenIfActive()
          showToast('Sign-in is ready.', { label: 'Sign in', onAction: signIn })
        },
        () => {
          opening = false
          void exitFullscreenIfActive()
          showToast('Sign-in could not start.', { label: 'Try again', onAction: signIn })
        },
      )
      return
    }
    void startPlatform().then(
      () => {
        void exitFullscreenIfActive()
        showToast('Sign-in is ready.', { label: 'Sign in', onAction: signIn })
      },
      () => {
        void exitFullscreenIfActive()
        showToast('Sign-in could not start.', { label: 'Try again', onAction: signIn })
      },
    )
    return
  }
  const exposed = Boolean((lib as Partial<typeof import('@fkn/lib')>).isExtensionExposed?.()) && !isExtensionOutdated(lib)
  if (!exposed) {
    // synchronous from click so popup activation stays intact when opening the FKN cloud window
    startCloudSignIn()
    return
  }
  runBrowserSignIn(lib as Partial<typeof import('@fkn/lib')>)
}

/**
 * Opens Google's multi-login AddSession flow while keeping FTube's existing session active. When completed, records
 * previously known authuser indices so the next session load activates any newly added Google account automatically.
 */
export const addAccount = (knownAuthUsers: string[] = []) => {
  if (finishing || opening) return
  const retry = () => addAccount(knownAuthUsers)
  if (readSignedIn() && readAuthSource() === 'browser') {
    const opened = typeof window !== 'undefined' ? window.open(ADD_ACCOUNT_URL, '_blank', 'noopener,noreferrer') : null
    if (!opened) {
      showToast('The browser blocked the sign-in tab. Allow pop-ups for this site.', { label: 'Try again', onAction: retry })
    } else {
      // Persist immediately so a manual reload after adding the account still selects it even if the user closes or misses the toast.
      writePendingAddedAccounts(knownAuthUsers)
      showToast(
        'Sign in to your other Google account in the new tab, then reload FTube.',
        { label: 'Reload', onAction: () => { location.reload() } },
        { durationMs: 5 * 60_000 },
      )
    }
    return
  }
  if (!loadedLib()) {
    void startPlatform().then(
      () => showToast('Sign-in is ready.', { label: 'Add account', onAction: retry }),
      () => showToast('Could not open the account sign-in window.', { label: 'Try again', onAction: retry }),
    )
    return
  }
  opening = true
  void openAddAccountWindow(() => loadedLib()).then(
    (outcome) => {
      opening = false
      if (outcome === 'blocked') showToast('The browser blocked the sign-in window. Allow pop-ups for this site.', { label: 'Try again', onAction: retry })
      else if (outcome === 'unsupported') showToast('Could not open the account sign-in window.', { label: 'Try again', onAction: retry })
      else if (outcome === 'authed') void finishAddAccount(knownAuthUsers)
    },
    (error: unknown) => {
      opening = false
      console.warn('[yt-client] add-account failed:', error instanceof Error ? error.message : String(error))
      showToast('Could not open the account sign-in window.', { label: 'Try again', onAction: retry })
    },
  )
}

/**
 * Makes every tab act as the chosen Google account (`authUser`, or undefined/'0' for the primary login) and channel
 * (`brandPageId`, or undefined for that login's own channel), then reloads every tab.
 */
export const switchAccount = ({ authUser, brandPageId }: { authUser?: string, brandPageId?: string } = {}) => {
  clearPendingAddedAccounts()
  storeAuthUser(authUser)
  storeChannel(brandPageId)
  clearSeenSubscriptions()
  clearDismissedNotifications()
  clearUndo()
  sessionSync.post(SWITCHED)
  location.assign('/')
}

/**
 * After `addAccount` finishes and reloads, activates the first Google account whose `authUser` index was not
 * present before the flow started. Consumes its one-shot marker immediately so a missing new account never loops.
 */
export const consumePendingAddedAccount = (
  accounts: readonly { authUser?: string, brandPageId?: string, selected?: boolean }[],
): boolean => {
  if (typeof sessionStorage === 'undefined' || accounts.length === 0) return false
  let raw: string | null = null
  try {
    raw = sessionStorage.getItem(PENDING_ADDED_ACCOUNT_KEY)
    if (raw === null) return false
    sessionStorage.removeItem(PENDING_ADDED_ACCOUNT_KEY)
  } catch {
    return false
  }
  let knownList: unknown
  try {
    knownList = JSON.parse(raw)
  } catch {
    return false
  }
  if (!Array.isArray(knownList) || knownList.length === 0) return false
  const known = new Set(knownList.filter((item): item is string => typeof item === 'string'))
  const candidates = accounts.filter((account) => !known.has(account.authUser ?? '0'))
  if (candidates.length === 0) return false
  const preferred = candidates.find((account) => !account.brandPageId) ?? candidates[0]!
  if (preferred.selected && (preferred.authUser ?? undefined) === readAuthUser() && (preferred.brandPageId ?? undefined) === readChannel()) {
    return false
  }
  switchAccount({ authUser: preferred.authUser, brandPageId: preferred.brandPageId })
  return true
}

/**
 * Makes every tab act as another channel of the current Google account: a brand channel's page ID, or none for the
 * account's own channel. The next engine of each tab sends it (lanes.ts), so every tab loads again.
 */
export const switchChannel = (brandPageId?: string) => switchAccount({ authUser: readAuthUser(), brandPageId })

/**
 * The domains whose sites sign-out clears in FKN's jar: `clearCookies` reaches each one's whole site, so every
 * youtube.com and every google.com cookie.
 */
export const SIGN_OUT_DOMAINS = ['www.youtube.com', 'accounts.google.com']

/**
 * Signs out of YouTube and Google in FKN's jar, the one every fkn.app app shares, so all of them are signed out on this
 * device. The engine is reset and the FKN page detached first, in this tab and every other, so no request in flight sets
 * a cookie again; then the cookies go, and every tab loads again. Google is not told. Rejects when the cookies could not be cleared, with the
 * page still signed in: its next engine attaches the FKN page on the session's jar again.
 */
export const signOut = async () => {
  const authSource = readAuthSource()
  if (authSource === 'browser') {
    await startEngine().then((engine) => engine.resetIdentity()).catch(() => {})
    clearPendingAddedAccounts()
    clearSignedIn()
    clearSeenSubscriptions()
    clearDismissedNotifications()
    endPlaces()
    clearUndo()
    resetEngine()
    stopAgentHost()
    sessionSync.post(SIGNED_OUT)
    location.assign('/')
    return
  }
  await startPlatform()
  const lib = loadedLib()!
  await startEngine().then((engine) => engine.resetIdentity()).catch(() => {})
  const authUser = readAuthUser()
  const channel = readChannel()
  // cleared first, so an engine started meanwhile attaches its page on a jar of its own
  clearPendingAddedAccounts()
  clearSignedIn()
  clearSeenSubscriptions()
  clearDismissedNotifications()
  clearUndo()
  resetEngine()
  stopAgentHost()
  sessionSync.post(SIGNING_OUT)
  try {
    await clearThirdPartyCookies({
      client: lib,
      domains: SIGN_OUT_DOMAINS,
      mountHiddenFrame: () => {
        const iframe = mountHiddenFrame()
        return { iframe, remove: () => iframe.remove() }
      },
      throwOnError: true,
    })
  } catch (error) {
    markSignedIn('cloud')
    storeAuthUser(authUser)
    storeChannel(channel)
    // an engine or page started while the attach was awaited read the cleared flag and runs signed out
    resetEngine()
    stopAgentHost()
    throw error
  }
  endPlaces()
  sessionSync.post(SIGNED_OUT)
  location.assign('/')
}
