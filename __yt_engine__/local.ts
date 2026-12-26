import type { startAgentHost } from '../src/engine/agent-host'
import type { Platform } from '../src/engine/platform'
import type { SessionRead } from '../src/engine/session-recovery'
import type { EgressApi } from '../src/engine/protocol'
import type { Lane } from '../src/frame/lanes'
import type { FrameApi } from '../src/frame/protocol'

import { expose } from 'osra'

import { throughFkn } from '../src/engine/line'
import { EGRESS_KEY } from '../src/engine/protocol'
import { applyLateSession, watchSessionRecovery } from '../src/engine/session-recovery'
import { BROWSER_SIGN_IN_REASON, clearSignedIn, readAuthSource, readAuthUser, readChannel, readSignedIn } from '../src/engine/signed-in'
import { connectAgent, pageCookie, pageFetch, reportEngine } from '../src/frame/agent'
import { askThroughFrame, openAskFrame } from '../src/frame/ask-frame'
import { resetPoTokenSession } from '../src/frame/botguard'
import { connectDirectEgress, egressFetch } from '../src/frame/egress'
import { createCatalogLane, createSessionLane, createYoutubeFetch } from '../src/frame/lanes'
import { normalizeSessionCookie, readSession, realm } from '../src/frame/realm'
import { resetWatchPageState } from '../src/frame/watch-page'
import { isSandboxHostname } from '../src/origins'

const SESSION_READ_MS = 30_000
const BROWSER_EXPOSURE_WAIT_MS = 1_500
const LATE_BROWSER_EXPOSURE_WAIT_MS = 60_000
const YOUTUBE_HOST = 'www.youtube.com'
const YOUTUBE_ORIGIN = 'https://www.youtube.com'
const ENGINE_STALE_ERROR = 'yt-client: engine start superseded'

type BrowserSessionRead = SessionRead & { exposureMissed?: boolean, recheck?: () => Promise<SessionRead> }

const readBrowserSession = async (
  browserSession: Platform['browserSession'],
  current: () => boolean,
): Promise<BrowserSessionRead> => {
  if (typeof browserSession?.isExposed !== 'function' || typeof browserSession?.cookie !== 'function') {
    return {}
  }
  if (browserSession.isOutdated?.()) return {}
  const usable = () => (browserSession.isUsable ? browserSession.isUsable() : browserSession.isExposed())
  if (!usable()) {
    const exposed = typeof browserSession.waitForExposure === 'function'
      ? await browserSession.waitForExposure(BROWSER_EXPOSURE_WAIT_MS)
      : false
    if (!exposed) return { exposureMissed: !browserSession.isOutdated?.() }
  }
  const retryOnBgStop = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run()
    } catch (error) {
      if (browserSession.isBackgroundStopped?.(error)) return await run()
      throw error
    }
  }
  if (!current()) return {}
  try {
    const [grant] = await retryOnBgStop(() => browserSession.requestNetwork([YOUTUBE_HOST], BROWSER_SIGN_IN_REASON))
    if (!grant?.allow) return { denied: grant?.allow === false }
  } catch (error) {
    return { denied: browserSession.isPermissionDenied?.(error) }
  }

  // Retries only read the browser cookies under the original grant.
  const recheck = async (): Promise<SessionRead> => {
    if (!current() || !usable() || browserSession.isOutdated?.()) return {}
    try {
      const [login, sapisid, secure] = await retryOnBgStop(() => Promise.all(
        ['LOGIN_INFO', 'SAPISID', '__Secure-3PAPISID'].map(name => browserSession.cookie({ url: YOUTUBE_ORIGIN, name })),
      ))
      const value = sapisid?.value || secure?.value
      if (login?.value && value) return { cookie: `SAPISID=${value}` }
      return { emptyJar: login === null && sapisid === null && secure === null }
    } catch (error) {
      return { denied: browserSession.isPermissionDenied?.(error) }
    }
  }
  const result = await recheck()
  return result.cookie || result.denied ? result : { recheck }
}

let lastSignedIn: boolean | undefined
let activeOwner: symbol | undefined

export type LocalEngineHandle = {
  api: FrameApi
  signedIn: boolean
  close: () => void
}

/**
 * Boots the engine directly inside the app realm (no hidden iframe or extra JS realm), connecting direct extension
 * fetch and lazy libcurl/relay fallback to `platform` and the FKN attachment page bridge to `agentHost`.
 */
export const startLocalEngine = async ({
  platform,
  agentHost,
  direct,
  isCurrent = () => true,
}: {
  platform: Platform
  agentHost: Pick<ReturnType<typeof startAgentHost>, 'openBridge' | 'signedIn' | 'onInstalled' | 'isInstalled'>
    & Partial<Pick<ReturnType<typeof startAgentHost>, 'isAwaitingConsent' | 'onConsentWait'>>
  direct: boolean
  isCurrent?: () => boolean
}): Promise<LocalEngineHandle> => {
  if (!isCurrent()) throw new Error(ENGINE_STALE_ERROR)
  const owner = Symbol('local-engine')
  activeOwner = owner
  const isActive = () => isCurrent() && activeOwner === owner
  const stage = (value: string) => {
    if (isActive() && typeof document !== 'undefined') document.documentElement.dataset.stage = value
  }
  let egressPort: MessagePort | undefined
  let remotePromise: Promise<EgressApi> | undefined
  const abortIfStale = () => {
    if (isActive()) return
    egressPort?.close()
    egressPort = undefined
    remotePromise = undefined
    if (activeOwner === owner) activeOwner = undefined
    throw new Error(ENGINE_STALE_ERROR)
  }

  stage('bootstrap')
  const getRemote = () => {
    if (!isActive()) return Promise.reject(new Error(ENGINE_STALE_ERROR))
    if (!remotePromise) {
      egressPort = platform.openEgressPort()
      egressPort.start()
      remotePromise = expose<EgressApi>({}, { key: EGRESS_KEY, transport: { receive: egressPort, emit: egressPort } })
    }
    return remotePromise
  }

  const egressPrefix = `frame:${crypto.randomUUID().slice(0, 8)}`
  let egressSeq = 0
  connectDirectEgress(async (url, options, signal) => {
    if (!isActive()) throw new Error(ENGINE_STALE_ERROR)
    const viaExtension = await platform.extFetch(url, options, signal)
    if (viaExtension) return viaExtension
    if (!isActive()) throw new Error(ENGINE_STALE_ERROR)
    if (signal?.aborted) throw signal.reason
    const egressRequestId = `${egressPrefix}:${++egressSeq}`
    signal?.addEventListener('abort', () => {
      void getRemote().then((api) => api.cancelLibcurlFetch(egressRequestId)).catch(() => {})
    }, { once: true })
    return throughFkn((await getRemote()).libcurlFetch(egressRequestId, url, options))
  }, async () => await (await remotePromise)?.leaveServer() ?? false)
  connectAgent(agentHost.openBridge(), {
    isAwaitingConsent: agentHost.isAwaitingConsent,
    onConsentWait: agentHost.onConsentWait,
  })

  stage('session')
  const useBrowserSession = !agentHost.signedIn && readSignedIn() && readAuthSource() === 'browser'
  const source = useBrowserSession ? 'browser' : 'cloud'
  const authUser = readAuthUser()
  const channel = readChannel()
  const current = () => isActive() && readSignedIn() && readAuthSource() === source
    && readAuthUser() === authUser && readChannel() === channel
  let browserReadTimedOut = false
  let lateBrowserRead: Promise<BrowserSessionRead> | undefined
  let session: BrowserSessionRead
  if (useBrowserSession) {
    const browserRead = readBrowserSession(platform.browserSession, current)
    lateBrowserRead = browserRead
    let readTimer: ReturnType<typeof setTimeout> | undefined
    const timeoutResult = new Promise<BrowserSessionRead & { timedOut: true }>((resolve) => {
      readTimer = setTimeout(() => resolve({ timedOut: true }), SESSION_READ_MS)
    })
    const outcome = await Promise.race([
      browserRead.then((result) => ({ ...result, timedOut: false as const })),
      timeoutResult,
    ])
    clearTimeout(readTimer)
    browserReadTimedOut = outcome.timedOut
    session = outcome
  } else {
    session = agentHost.signedIn
      ? { cookie: await readSession(() => pageCookie(SESSION_READ_MS), { isActive: current, timeoutMs: SESSION_READ_MS }) }
      : {}
  }
  abortIfStale()
  if (!current()) session = {}
  if (session.denied) clearSignedIn()
  realm.cookie = session.cookie
  realm.signedOut = false
  const nextSignedIn = realm.cookie !== undefined
  if (lastSignedIn !== undefined && lastSignedIn !== nextSignedIn) {
    await resetPoTokenSession({ dropPending: true })
    abortIfStale()
  }
  lastSignedIn = nextSignedIn
  let stopLate: (() => void) | undefined
  let lateExposureAbort: AbortController | undefined
  const resumeBrowser = (result: BrowserSessionRead) => {
    if (!current()) return
    if (result.recheck) stopLate = watchSessionRecovery({ current, read: result.recheck })
    else applyLateSession(result)
  }
  if (!nextSignedIn && current()) {
    if (agentHost.signedIn) {
      stopLate = watchSessionRecovery({
        current,
        onInstalled: agentHost.onInstalled,
        read: async () => {
          if (!agentHost.isInstalled()) return {}
          const cookie = normalizeSessionCookie(await pageCookie())
          return cookie ? { cookie } : { emptyJar: true }
        },
      })
    } else if (browserReadTimedOut && lateBrowserRead) {
      void lateBrowserRead.then(resumeBrowser, () => {})
    } else if (useBrowserSession && session.exposureMissed && typeof platform.browserSession.waitForExposure === 'function') {
      lateExposureAbort = new AbortController()
      void platform.browserSession.waitForExposure(LATE_BROWSER_EXPOSURE_WAIT_MS, lateExposureAbort.signal).then(async exposed => {
        if (!exposed || !current()) return
        resumeBrowser(await readBrowserSession(platform.browserSession, current))
      }, () => {})
    } else if (session.recheck) {
      resumeBrowser(session)
    }
  }

  const onSessionSignedOut = () => {
    // A lookup started before reset can finish after another engine took over.
    if (!isActive()) return
    realm.signedOut = true
    clearSignedIn()
  }
  const browserPageFetch: typeof pageFetch = async (url, request, signal) => {
    try {
      return await platform.browserSession.pageFetch(url, request, signal)
    } catch (error) {
      if (platform.browserSession.isPermissionDenied?.(error)) onSessionSignedOut()
      throw error
    }
  }

  // FKN's sandbox lets no script run in such a frame
  const answered = !isSandboxHostname(location.hostname)
  if (answered && direct && !nextSignedIn) void openAskFrame()
  const directFetch = direct
    ? (url: string, init: RequestInit) => init.method === 'POST' ? askThroughFrame(url, init) : fetch(url, init)
    : undefined
  const catalogLane = createCatalogLane({
    extFetch: platform.extFetch,
    relayFetch: async (url, options) => {
      if (!isActive()) throw new Error(ENGINE_STALE_ERROR)
      return platform.relayFetch(url, options)
    },
  })
  const mediaLane: Lane = (url, { method, headers, body }, signal) =>
    egressFetch(url, { method, headers, body: body ?? null, redirect: 'follow' }, signal)
  realm.fetch = createYoutubeFetch({
    signedIn: nextSignedIn,
    direct: directFetch,
    answered,
    catalog: catalogLane,
    session: createSessionLane(
      useBrowserSession ? browserPageFetch : pageFetch,
      onSessionSignedOut,
      session.cookie === undefined ? undefined : readChannel(),
      session.cookie === undefined ? undefined : readAuthUser(),
      { relayNonce: !useBrowserSession },
    ),
    media: mediaLane,
    report: (value) => reportEngine({ direct: value }),
  })
  // ANDROID_VR caption requests cannot use Web cookies or SAPISIDHASH, so keep a separate unauthenticated fetcher
  realm.anonymousFetch = createYoutubeFetch({
    signedIn: false,
    direct: directFetch,
    answered,
    catalog: catalogLane,
    session: catalogLane,
    media: mediaLane,
    report: () => {},
  })

  stage('engine')
  const [{ closeEngineSessions, createDirectFrameApi }, { initInnertube, resetInnertubeState }] = await Promise.all([
    import('../src/frame/index'),
    import('../src/frame/innertube'),
  ])
  abortIfStale()
  initInnertube()
  const api = createDirectFrameApi()
  stage('ready')
  return {
    api,
    signedIn: nextSignedIn,
    close: () => {
      stopLate?.()
      lateExposureAbort?.abort()
      egressPort?.close()
      egressPort = undefined
      remotePromise = undefined
      if (activeOwner !== owner) return
      activeOwner = undefined
      closeEngineSessions()
      resetInnertubeState()
      resetWatchPageState()
    },
  }
}
