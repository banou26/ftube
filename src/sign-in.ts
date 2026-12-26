import type { AttachWindowOptions, Frame, WindowFrame } from '@fkn/lib'
import type { AuthAdapter, AuthOutcome, AuthStepContext, ClientSource, FknClient } from '@banou/fkn-3p-auth'
import type { GoogleAuthAdapterOptions } from '@banou/fkn-3p-auth/google'
import type { AuthSource } from './engine/signed-in'

import { clearThirdPartyCookies, createSessionSync, openAuthWindow } from '@banou/fkn-3p-auth'
import { youtubeAuthAdapter } from '@banou/fkn-3p-auth/google'

import { within } from './account/sync'
import { dismissToast, showToast } from './components/ui/toast'
import { accountsListReportsSignOut, ACCOUNTS_LIST_URL, accountsListBody } from './engine/account-status'
import type { AgentHostState } from './engine/agent-host'
import { getAgentState, isAgentAwaitingConsent, mountHiddenFrame, onAgentState, stopAgentHost } from './engine/agent-host'
import { resetEngine, startEngine } from './engine/client'
import { loadedLib, startPlatform } from './engine/platform'
import { afterCloudCheck, openRestoredSession } from './engine/session-recovery'
import { BROWSER_SIGN_IN_REASON, clearSignedIn, ensureSignedIn, markSignedIn, playsAsNobody, readAuthSource, readAuthUser, readChannel, readSignedIn, storeAuthUser, storeChannel, storeFollow } from './engine/signed-in'
import { clearDismissedNotifications } from './notifications/dismissed'
import { exitFullscreenIfActive } from './player/fullscreen'
import { endPlaces } from './player/places'
import { getSettings } from './settings'
import { mountSignInModal } from './sign-in-modal'
import { clearSeenSubscriptions } from './subscriptions/seen'
import { clearUndo, setUndoAccountScope } from './undo'

setUndoAccountScope(() => `${readSignedIn() ? 'in' : 'out'}:${readAuthUser() ?? '0'}:${readChannel() ?? ''}`)

/**
 * How a sign-in through FKN's window ended: `'authed'` once youtube.com had the person signed in there, the window
 * closed and its cookies committed to FKN's jar; `'closed'` when the window ended first; `'blocked'` when the browser
 * opened no window, `'denied'` when a required permission was declined, `'unsupported'` when FKN refused a window.
 */
export type SignInOutcome = 'authed' | 'closed' | 'blocked' | 'denied' | 'unsupported'

// youtube.com first, where a click on its own Sign in link carries the hop to Google: a direct ServiceLogin entry
// does not get past the identifier (projects/mirage-google-login.md); ?app=desktop avoids m.youtube.com redirects
// on mobile UAs without setting a persistent desktop preference cookie, while m.youtube.com stays allowed as fallback
const SIGN_IN_URL = 'https://www.youtube.com/?app=desktop'
const ADD_ACCOUNT_URL = 'https://accounts.google.com/AddSession?service=youtube&uilel=3&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Ddesktop%26hl%3Den%26next%3Dhttps%253A%252F%252Fwww.youtube.com%252F&hl=en'
const SIGN_IN_DOMAINS = ['www.youtube.com', 'm.youtube.com', 'accounts.google.com']
const YOUTUBE_HOSTS = new Set(['www.youtube.com', 'm.youtube.com'])
const MOBILE_YOUTUBE_HOST = 'm.youtube.com'
// By structure alone: whoever may ask for a text, or for a piece of a link, can read the page.
// Sign in is in the header of www.youtube.com, and on the You tab of m.youtube.com
const SIGN_IN_LINK = 'ytd-masthead ytd-button-renderer a, ytm-promo .sign-in-link a'
const MOBILE_YOU_TAB = '[role="tab"].pivot-you'
// the person's picture, which m.youtube.com has on its You tab; a SAPISID left in the jar by an ended session would read as signed in
const AVATAR = `#avatar-btn, ${MOBILE_YOU_TAB} img, .topbar-menu-button-avatar`
const SIGNED_IN_GUIDE = [
  'ytd-guide-subscriptions-section-renderer',
  'ytd-guide-renderer a[href="/playlist?list=WL"]',
  'ytd-guide-renderer a[href="/playlist?list=LL"]',
  'ytd-guide-renderer a[href="/feed/channels"]',
].join(', ')
const SIGNED_IN_SELECTOR = `${AVATAR}, ${SIGNED_IN_GUIDE}`
const SIGN_IN_INTERACTION_REASON = 'Use your YouTube account in FTube'
const ADD_ACCOUNT_INTERACTION_REASON = 'Add another YouTube account in FTube'
const BROWSER_SIGN_IN_HOST = 'www.youtube.com'
const BROWSER_SIGN_IN_ORIGIN = 'https://www.youtube.com'
const BROWSER_SESSION_VERIFY_TIMEOUT_MS = 8_000
const BROWSER_GRANT_COMMIT_MS = 250
const PENDING_ADDED_ACCOUNT_KEY = 'yt-client:select-added-account'
const IS_VISIBLE_TIMEOUT_MS = 250
// Inline attachFrame shares the jar without WindowFrame's close flush, so pause briefly after authed
// navigation for Mirage's scheduled IndexedDB cookie commit before removing the iframe.
const INLINE_COOKIE_COMMIT_MS = 250
const MODAL_ABORTED = Symbol('modal-aborted')
const PERMISSION_DECLINED = Symbol('permission-declined')

// The link must stay laid out for FKN to find it. Scope the cover to YouTube's app even if a navigation overtakes
// addStyleTag. A fresh document drops the style, and a stalled handoff reveals the page for manual use.
const YOUTUBE_APP = 'html:has(ytd-app, ytm-app)'
const SIGN_IN_LOADING = `
  ${YOUTUBE_APP}::before, ${YOUTUBE_APP}::after {
    position: fixed; inset: 0; z-index: 2147483647;
    color-scheme: light dark; cursor: progress;
    animation: ftube-reveal 0s 30s forwards;
  }
  ${YOUTUBE_APP}::before {
    content: "Opening Google sign-in…";
    display: grid; place-items: center;
    background: Canvas; color: CanvasText;
    padding-top: 52px; font: 500 16px/1.4 system-ui, sans-serif;
  }
  ${YOUTUBE_APP}::after {
    content: ""; width: 26px; height: 26px; margin: auto; bottom: 42px;
    border: 3px solid #8886; border-top-color: CanvasText; border-radius: 50%;
  }
  @keyframes ftube-reveal { to { visibility: hidden } }
  @keyframes ftube-spin { to { transform: rotate(1turn) } }
  @media (prefers-reduced-motion: no-preference) {
    ${YOUTUBE_APP}::after { animation: ftube-spin 0.9s linear infinite, ftube-reveal 0s 30s forwards }
  }
`

// every tab's engine reads the session and the channel once at boot, so a sign-in, a sign-out or a switch in any tab reloads them all
const SIGNED_IN_CHANNEL = 'yt-client-signed-in'
const SIGNED_IN = 'signed-in'
const SIGNED_OUT = 'signed-out'
const SWITCHED = 'switched'
const SIGNING_OUT = 'signing-out'
const FOLLOWED = 'followed'
const FORGET = 'forget'

type TabMessage = typeof SIGNED_IN | typeof SIGNED_OUT | typeof SWITCHED | typeof SIGNING_OUT | typeof FOLLOWED | typeof FORGET

/** Held by the tab that deletes what FTube keeps in this browser, for as long as that takes. */
const FORGETTING = 'yt-client:forgetting'

// FTube's own cookie jar at FKN, which can follow the person's FKN account. `@banou/fkn-3p-auth` hands the value on as it is,
// and its types name it from 0.2.1 on
const OWN_JAR = 'synced' as 'persistent'
// the jar of every fkn.app app, where a sign-in was until December 2026
const SHARED_JAR = 'persistent'

let opening = false
let finishing = false

/** Returns whether FTube is running inside an installed standalone home-screen WebApp. */
export const isStandalonePwa = (): boolean =>
  (typeof navigator !== 'undefined' && (navigator as { standalone?: boolean }).standalone === true)
  || (typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(display-mode: standalone)').matches === true)

const hasDomHost = () => typeof document !== 'undefined' && Boolean(document.body)

/** Opens the start page. The page that is left loads anew on Back, where Safari and Chrome would show it as it was. */
const startAgain = () => {
  window.addEventListener('pageshow', ({ persisted }) => { if (persisted) location.reload() })
  location.assign('/')
}

// the /signin page has nothing left for a signed-in person
const landSignedIn = () => {
  if (location.pathname === '/signin') location.assign('/')
  else location.reload()
}

// a sign-in window that is open meanwhile is on the same jar, and brings the page along when it is done
const openFollowed = () => { if (!opening && !finishing) openRestoredSession() }

/** From here on this page keeps nothing, whatever still runs in it until it goes: a video that plays, an answer on its way. */
const keepNothing = () => { Storage.prototype.setItem = () => {} }

const forgetTab = () => {
  keepNothing()
  resetEngine()
  stopAgentHost()
  // FKN keeps there what it opens FTube with in its own window
  for (const key of Object.keys(sessionStorage)) if (!/^(fkn|sdbx)-/.test(key)) sessionStorage.removeItem(key)
}

const sessionSync = createSessionSync<TabMessage>({
  channelName: SIGNED_IN_CHANNEL,
  broadcastChannel: (name) => {
    try {
      return new BroadcastChannel(name)
    } catch {
      // where the browser lets a site keep nothing, Firefox opens none (measured 2026-12-26): a port that nobody listens to
      return new MessageChannel().port1
    }
  },
  closeOnMessage: (message) => message === SIGNED_IN && !finishing,
  onMessage: (message) => {
    if (message === FORGET) keepNothing()
    // a player that another app shows can share its origin, and so these messages, with the person's own FTube
    if (playsAsNobody()) return
    if (message === FORGET) {
      forgetTab()
      void navigator.locks.request(FORGETTING, () => location.reload())
      return
    }
    if (message === SIGNING_OUT) {
      clearSeenSubscriptions()
      clearDismissedNotifications()
      clearUndo()
      resetEngine()
      stopAgentHost()
      return
    }
    if (message === FOLLOWED) {
      openFollowed()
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

/** Opens the sign-in of another device that works on FTube's own jar here (follow-sign-in.ts), in this tab and every other. */
export const openFollowedSignIn = () => {
  // until a page loads again it plays as nobody, and FTube's own history keeps what it plays
  ensureSignedIn('cloud')
  // where storage takes nothing more, each reload would lead here again
  if (!readSignedIn()) return
  sessionSync.post(FOLLOWED)
  openFollowed()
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

/** Presses Sign in on m.youtube.com, which has it on its You tab. */
const pressMobileSignIn = async (ctx: AuthStepContext) => {
  if (await isLocatorVisible(ctx.frame, SIGN_IN_LINK)) {
    if (originHost(ctx.origin) !== MOBILE_YOUTUBE_HOST) return
    await ctx.once('click-service-login', async () => {
      await ctx.frame.locator(SIGN_IN_LINK).first().click({ reason: SIGN_IN_INTERACTION_REASON })
    })
    return
  }
  if (await isLocatorVisible(ctx.frame, MOBILE_YOU_TAB)) {
    await ctx.once('open-mobile-you-tab', async () => {
      await ctx.frame.locator(MOBILE_YOU_TAB).first().click({ reason: SIGN_IN_INTERACTION_REASON })
    })
  }
}

/**
 * Google's sign-in for YouTube, done once YouTube shows the person. The way back from Google alone says nothing: Back leads
 * there too, and YouTube draws its header late, or not before its window is in front.
 */
const createYouTubeAdapter = (
  clientSource: ClientSource,
  options: GoogleAuthAdapterOptions,
  assist?: (ctx: AuthStepContext) => Promise<void>,
): AuthAdapter<void> => {
  const base = youtubeAuthAdapter({
    domains: SIGN_IN_DOMAINS,
    signedInSelector: SIGNED_IN_SELECTOR,
    cookies: OWN_JAR,
    ...options,
  })
  let openingGoogle = options.entryUrl === SIGN_IN_URL
  let assistDisabled = false
  let consecutiveLocatorUnsupported = 0

  const tolerateLocatorUnsupported = (error: unknown): boolean => {
    if (!isLocatorUnsupported(clientSource, error)) return false
    consecutiveLocatorUnsupported += 1
    return consecutiveLocatorUnsupported <= MAX_TRANSIENT_LOCATOR_UNSUPPORTED
  }

  return {
    ...base,
    onDocument: async (ctx, origin) => {
      if (origin === 'https://accounts.google.com') openingGoogle = false
      if (openingGoogle && !assistDisabled && !ctx.signal.aborted && origin && isYouTubeOrigin(origin)) {
        await ctx.frame.addStyleTag({ content: SIGN_IN_LOADING }).catch(() => {})
      }
      await base.onDocument?.(ctx, origin)
    },
    isSignedIn: async (frame, ctx) => {
      try {
        const signedIn = isYouTubeOrigin(ctx.origin) && await base.isSignedIn(frame, ctx)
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
        await base.onTick?.(ctx)
        if (!ctx.signal.aborted && isYouTubeOrigin(ctx.origin)) await assist?.(ctx)
        consecutiveLocatorUnsupported = 0
      } catch (error) {
        if (tolerateLocatorUnsupported(error)) return
        if (!isAssistDenied(clientSource, error)) throw error
        assistDisabled = true
      }
    },
  }
}

const createYouTubeSignInAdapter = (clientSource: ClientSource) => createYouTubeAdapter(clientSource, {
  entryUrl: SIGN_IN_URL,
  loginLinkSelector: SIGN_IN_LINK,
  interactionReason: SIGN_IN_INTERACTION_REASON,
}, pressMobileSignIn)

const createYouTubeAddAccountAdapter = (clientSource: ClientSource) => createYouTubeAdapter(clientSource, {
  id: 'youtube-add-account',
  entryUrl: ADD_ACCOUNT_URL,
  loginLinkSelector: '',
  interactionReason: ADD_ACCOUNT_INTERACTION_REASON,
})

const isTerminal = (error: unknown) => loadedLib()?.isTerminalError?.(error) ?? false

const resolveClient = (source: ClientSource): FknClient | undefined =>
  typeof source === 'function' ? source() : source

const mapOutcome = (outcome: AuthOutcome<void>): SignInOutcome => {
  if (outcome.status === 'authed') return 'authed'
  if (outcome.status === 'closed') return 'closed'
  if (outcome.status === 'blocked') return 'blocked'
  if (outcome.status === 'unsupported' || outcome.status === 'not-ready') return 'unsupported'
  if (outcome.error === PERMISSION_DECLINED) return 'denied'
  if (outcome.error === MODAL_ABORTED || isTerminal(outcome.error)) return 'closed'
  throw outcome.error
}

// FKN groups concurrent requests on one card. An attach-wide evaluation request would also cover Google.
// Open synchronously on the click, then wait for the scoped choices before navigating either kind of window.
const attachForSignIn = async (client: FknClient, { permissions = [], ...options }: AttachWindowOptions) => {
  const frame = await client.attachFrame(options)
  try {
    const results = await Promise.race([
      Promise.all([
        frame.requestPermissions(permissions, { hosts: SIGN_IN_DOMAINS }),
        frame.requestPermissions([{ category: 'evaluation', reason: 'Play videos with your YouTube account' }], { hosts: [BROWSER_SIGN_IN_HOST] }),
      ]),
      frame.closed.then(() => undefined),
    ])
    if (!results) throw MODAL_ABORTED
    const [interaction, evaluation] = results
    if (interaction.length !== permissions.length || interaction.some(grant => !grant.allow) || !evaluation[0]?.allow) {
      throw PERMISSION_DECLINED
    }
    return frame
  } catch (error) {
    if (error !== MODAL_ABORTED) await frame.close().catch(() => {})
    throw error
  }
}

const openYouTubeWindow = (source: ClientSource, adapter: AuthAdapter<void>) => openAuthWindow(adapter, {
  client: () => {
    const client = resolveClient(source)
    if (!client) return undefined
    return {
      ...client,
      attachFrame: ((options: AttachWindowOptions) => attachForSignIn(client, options)) as FknClient['attachFrame'],
    }
  },
  cookies: OWN_JAR,
  onOpen: frame => sessionSync.registerWindow(frame),
})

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
    attachFrame: ((options: AttachWindowOptions) => {
      const attaching = lib.attachFrame({
        iframe: modal.iframe,
        domains: options.domains,
        cookies: options.cookies,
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

  return openYouTubeWindow(inlineClient, inlineAdapter)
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
  return openYouTubeWindow(clientSource, createAdapter(clientSource)).then((outcome) => {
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
 * Opens youtube.com on FTube's own jar at FKN, clicks its Sign in link, and
 * resolves once youtube.com shows the account there, the popup/modal ended, or FKN refused a window. Uses an
 * inline modal iframe directly when running as a standalone PWA (or on `jar-unreachable`) so iOS Home Screen
 * apps keep the app's cookie partition. Call directly in the click handler without an await first so
 * non-standalone browsers preserve popup activation.
 */
export const openSignInWindow = (clientSource: ClientSource = () => loadedLib()): Promise<SignInOutcome> =>
  openManagedAuthWindow(clientSource, createYouTubeSignInAdapter, 'Sign in to YouTube')

/**
 * Opens Google's AddSession flow on FTube's own jar at FKN and resolves once Google redirects back to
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
        const response = await retryOnBgStop(() => ext.fetch(ACCOUNTS_LIST_URL, {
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
          body: accountsListBody(),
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
      } else if (outcome === 'denied') {
        showToast('Sign-in permission was declined.', { label: 'Try again', onAction: retryCloud })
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

let asked = 0

/** What a control that is not itself a Sign in does while signed out: it says what `action` ("Liking") needs, with the way there. */
export const askToSignIn = (action: string) => {
  dismissToast(asked)
  asked = showToast(`${action} needs a YouTube sign-in`, { label: 'Sign in', onAction: signIn }, { durationMs: 10_000 })
}

/**
 * Opens Google's multi-login AddSession flow while keeping FTube's existing session active. When completed, records
 * previously known authuser indices so the next session load activates any newly added Google account automatically.
 */
export const addAccount = (knownAuthUsers: string[] = []) => {
  if (finishing || opening) return
  const retry = () => addAccount(knownAuthUsers)
  if (readSignedIn() && readAuthSource() === 'browser') {
    // with `noopener` it answers null, the tab open or not
    window.open(ADD_ACCOUNT_URL, '_blank', 'noopener,noreferrer')
    // Persist immediately so a manual reload after adding the account still selects it even if the user closes or misses the toast.
    writePendingAddedAccounts(knownAuthUsers)
    showToast(
      'Sign in to your other Google account in the new tab, then reload FTube.',
      { label: 'Reload', onAction: () => { location.reload() } },
      { durationMs: 5 * 60_000 },
    )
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
      else if (outcome === 'denied') showToast('Sign-in permission was declined.', { label: 'Try again', onAction: retry })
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
  startAgain()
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
 * The domains whose sites sign-out clears in FKN's jars: `clearCookies` reaches each one's whole site, so every
 * youtube.com and every google.com cookie.
 */
export const SIGN_OUT_DOMAINS = ['www.youtube.com', 'accounts.google.com']

const clearJar = (cookies: typeof OWN_JAR) => clearThirdPartyCookies({
  client: () => loadedLib(),
  domains: SIGN_OUT_DOMAINS,
  cookies,
  mountHiddenFrame: () => {
    const iframe = mountHiddenFrame()
    return { iframe, remove: () => iframe.remove() }
  },
  throwOnError: true,
})

/**
 * Signs out of YouTube on this device: in FTube's own jar at FKN and in the shared one, where every other fkn.app app is
 * signed out with it. A session of this browser stays in the browser. The engine is reset and the FKN page detached first,
 * in this tab and every other, so no request in flight sets a cookie again; then the cookies go. Every tab has to load again
 * after it. Google is not told, and a sign-in saved on the person's FKN account stays there for their other devices. Rejects
 * when the cookies could not be cleared, with the page still signed in: its next engine attaches the FKN page on the session's
 * jar again.
 */
export const endSignIn = async () => {
  const source = readAuthSource()
  if (source === 'cloud') await startPlatform()
  await startEngine().then((engine) => engine.resetIdentity()).catch(() => {})
  const authUser = readAuthUser()
  const channel = readChannel()
  // cleared first, so an engine started meanwhile attaches its page on a jar of its own
  clearPendingAddedAccounts()
  clearSignedIn()
  // before the jars are empty: a tab closed meanwhile must not find the session there at the next visit
  storeFollow('off')
  clearSeenSubscriptions()
  clearDismissedNotifications()
  clearUndo()
  resetEngine()
  stopAgentHost()
  sessionSync.post(SIGNING_OUT)
  try {
    if (source === 'cloud') {
      // the session's jar last, so that a failure leaves the page signed in as it was
      await clearJar(SHARED_JAR)
      await clearJar(OWN_JAR)
    } else if (getSettings().youtubeSignIn) {
      // beside a session of this browser, FTube's jar can hold the sign-in of another device. Nobody waits for FKN there:
      // this device looks for it no more
      await within(5_000, () => clearJar(OWN_JAR), () => {})
    }
  } catch (error) {
    markSignedIn(source)
    storeAuthUser(authUser)
    storeChannel(channel)
    // an engine or page started while the attach was awaited read the cleared flag and runs signed out
    resetEngine()
    stopAgentHost()
    throw error
  }
}

export const signOut = async () => {
  await endSignIn()
  endPlaces()
  sessionSync.post(SIGNED_OUT)
  startAgain()
}

/** Runs `forget` while no tab of FTube keeps anything. Then all of them load again, this one at the start page. */
export const forgetInEveryTab = async (forget: () => Promise<void>) => {
  await navigator.locks.request(FORGETTING, async () => {
    sessionSync.post(FORGET)
    forgetTab()
    await forget()
  }).catch(() => {}) // a browser that refuses a site its storage refuses the lock too
  startAgain()
}
