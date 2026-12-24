import type { BrowserSession } from '../history/browser-history'
import type { PageRequest, PageResponse } from './agent-protocol'
import type { TransportRequest, TransportResponse } from './protocol'

import { withLanguage } from './accept-language'
import { fastPlayerRequestBody, PLAYER_ENDPOINT } from './last-player'
import { EGRESS_ABORT_ALL, EGRESS_KEY } from './protocol'
import { createRelayFetch } from './relay-nonce'

// `@fkn/lib` lives in the APP realm rather than the engine frame because importing it injects the `fkn.app/api` broker iframe into the importing document, and the broker renders the platform's own trusted UI (connect popup, relay picker, quota toast)
// the engine frame is `hidden`, so in there that iframe can be neither seen nor clicked and its overlay rAF loop does not tick: connecting an account was impossible, which left every WebVPN session on free-tier pacing, and free-tier pacing is what carries SABR media
// THIS REALM IS A RELAY: `relayWorker` hands the window's `fkn-api` channel to the worker, and since @fkn/lib 0.9.42 this realm's own broker calls (the install prompt, the overlay host) ride a channel of their own, `fkn-api-window`, never the relayed one

const BROKER_URL = 'https://fkn.app/api'
const BROKER_TIMEOUT_MS = 15_000
// the broker frame exactly, and its variant for a cross-origin isolated page: fkn.app serves its other embedded pages
// as `/api?page=<name>`, which a frame merely starting with BROKER_URL would also match
export const BROKER_FRAME_SELECTOR = `iframe[src="${BROKER_URL}"], iframe[src="${BROKER_URL}?coi=1"]`

// appended before `@fkn/lib` is imported, which adopts an existing `iframe[src=...]` at module-evaluation time; owning the element is also what makes this realm the overlay host, since the lib binds hit-test retargeting to whoever mounted the iframe
// deliberately UNSTYLED: the lib stamps the whole overlay baseline on it (fixed, full viewport, `clip-path: inset(100%)` when idle, z-index max, all `!important`), and setting `hidden` here is what broke it before
const mountBroker = () => {
  // Inside a framed sandbox shell, @fkn/lib reaches the parent shell via fkn-api-port rather than adopting a local
  // iframe, so mounting one here would render an extra unstyled frame over the page.
  if ((window.parent && window.parent !== window) || document.querySelector?.(BROKER_FRAME_SELECTOR)) {
    return Promise.resolve()
  }
  const element = document.createElement('iframe')
  element.src = BROKER_URL
  // The frame stays whatever becomes of it: `@fkn/lib` took it for good, loads it again itself, and reaches no other. So the
  // next start finds it here, and a page that took longer than this on a slow line is still used once it is there
  const loaded = new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('yt-client: FKN broker load timed out')), BROKER_TIMEOUT_MS)
    element.addEventListener('load', () => {
      clearTimeout(timeout)
      resolve()
    }, { once: true })
    element.addEventListener('error', () => {
      clearTimeout(timeout)
      reject(new Error('yt-client: FKN broker failed to load'))
    }, { once: true })
  })
  document.body.appendChild(element)
  return loaded
}

// `extension.fetch` normalises through `new Request`, which drops `cookie`, and `authorization` carries a SAPISIDHASH the server recomputes from that cookie
const IDENTITY_HEADERS = ['cookie', 'authorization']

export const carriesIdentity = (headers: Record<string, string> | undefined) =>
  !!headers && Object.keys(headers).some((name) => IDENTITY_HEADERS.includes(name.toLowerCase()))

// an opaque redirect answers status 0, which the engine's `new Response(body, { status })` rejects outright
export const isOpaqueRedirect = (response: { status: number, type?: string }) =>
  response.status === 0 || response.type === 'opaqueredirect'

// falling back means RE-ISSUING, and the first attempt already reached the server, so only these may honour a manual redirect
// writes are NOT kept off the extension path: SABR's segment POSTs ask for `manual`, and refusing them there would send every segment through the tunnel
// a write is sent with `follow` instead, so the browser resolves the redirect itself and the answer can never be the opaque one that would need replaying
const REPLAYABLE_METHODS = ['GET', 'HEAD']

export const mayHonourManualRedirect = (method: string | undefined) =>
  REPLAYABLE_METHODS.includes((method ?? 'GET').toUpperCase())

const isSabrVideoplaybackPost = (url: string, method: string | undefined) => {
  if ((method ?? 'GET').toUpperCase() !== 'POST') return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.hostname.endsWith('.googlevideo.com') && parsed.pathname === '/videoplayback'
  } catch {
    return false
  }
}

/** Whether an `extension.fetch` call stopped by an idle MV3 worker restart is safe to retry once. */
export const mayRetryOnBackgroundStop = (url: string, method: string | undefined) =>
  mayHonourManualRedirect(method) || isSabrVideoplaybackPost(url, method)

const YOUTUBE_WEB_HOST = 'www.youtube.com'
const YOUTUBE_WEB_ORIGIN = 'https://www.youtube.com'
const READ_INNERTUBE_POST_PATHS = new Set([
  '/youtubei/v1/account/accounts_list',
  '/youtubei/v1/browse',
  '/youtubei/v1/next',
  '/youtubei/v1/search',
  '/youtubei/v1/player',
  '/youtubei/v1/guide',
  '/youtubei/v1/config',
  '/youtubei/v1/navigation/resolve_url',
])

const isYoutubeWebUrl = (url: string): boolean => {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.hostname === YOUTUBE_WEB_HOST
  } catch {
    return false
  }
}

const mayRetryBrowserSessionFetch = (url: string, method: string): boolean => {
  if (mayHonourManualRedirect(method)) return true
  if (method.toUpperCase() !== 'POST') return false
  try {
    return READ_INNERTUBE_POST_PATHS.has(new URL(url).pathname)
  } catch {
    return false
  }
}

const buildBrowserSessionHeaders = (
  headers: Record<string, string> | undefined,
  youtubeWeb: boolean,
  includeOrigin: boolean,
): Record<string, string> => {
  const next: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers ?? {})) {
    const lower = key.trim().toLowerCase()
    if (lower === 'cookie') continue
    if (youtubeWeb && (lower === 'referer' || lower === 'origin')) continue
    next[key] = value
  }
  if (youtubeWeb) {
    next.referer = `${YOUTUBE_WEB_ORIGIN}/`
    if (includeOrigin) next.origin = YOUTUBE_WEB_ORIGIN
  }
  return next
}

/** Browser-session extension operations exposed to FTube's auth boot and session lane. */
export type PlatformBrowserSession = BrowserSession & {
  isExposed: () => boolean
  isUsable?: () => boolean
  isOutdated?: () => boolean
  waitForExposure: (timeoutMs: number, signal?: AbortSignal) => Promise<boolean>
  isPermissionDenied: (error: unknown) => boolean
  isBackgroundStopped: (error: unknown) => boolean
  pageFetch: (url: string, request: PageRequest, signal?: AbortSignal) => Promise<PageResponse>
}

/**
 * `response` with a body that calls `release` once it is read to its end, fails or is cancelled; with no body,
 * `release` runs at once. osra (0.6.5) keeps a signal it forwarded to the extension, with a port and three listeners
 * on this side and more in the extension's content script, until that signal aborts, so `release` aborts the
 * request's signal once its answer is over (measured 2026-11-10: about 75 listeners kept per watch page read of a
 * refused playback).
 */
export const releaseWhenOver = (response: TransportResponse | null, release: () => void): TransportResponse | null => {
  if (!response?.body) {
    release()
    return response
  }
  const reader = response.body.getReader()
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const chunk = await reader.read().catch((error: unknown) => {
        release()
        throw error
      })
      if (!chunk.done) return controller.enqueue(chunk.value)
      controller.close()
      release()
    },
    async cancel(reason) {
      release()
      await reader.cancel(reason)
    },
  })
  return { ...response, body }
}

let fknLib: typeof import('@fkn/lib') | undefined
let brokerMountedPromise: Promise<void> | undefined
let fknLibPromise: Promise<typeof import('@fkn/lib')> | undefined
let shellUpdateTakenHandler: (() => void) | undefined
let unsubscribeShellUpdateTaken: (() => void) | undefined

const bindShellUpdateTaken = (module: typeof import('@fkn/lib') | undefined) => {
  unsubscribeShellUpdateTaken?.()
  unsubscribeShellUpdateTaken = undefined
  if (!shellUpdateTakenHandler || typeof module?.shell?.onUpdateTaken !== 'function') return
  unsubscribeShellUpdateTaken = module.shell.onUpdateTaken(() => {
    shellUpdateTakenHandler?.()
  })
}

const ensureBrokerMounted = () => (brokerMountedPromise ??= mountBroker().catch((error: unknown) => {
  brokerMountedPromise = undefined
  throw error
}))

const ensureFknLib = () => (fknLibPromise ??= import('@fkn/lib').then((module) => {
  fknLib = module
  // the automatic install prompt is the one way the extension surface can pull the broker in, and a missing extension is the ORDINARY case here
  module.setMissingExtensionHandler(null)
  bindShellUpdateTaken(module)
  return module
}).catch((error: unknown) => {
  fknLibPromise = undefined
  throw error
}))

const EXPOSURE_EVENT = 'FKN_WEB_EXTENSION_MAIN_WORLD_CONTENT_SCRIPT_ENABLED_EVENT_KEY'
const EARLY_WATCH_TTL_MS = 15_000

type EarlyWatch = {
  url: string
  controller: AbortController
  timer: ReturnType<typeof setTimeout>
  promise: Promise<Response | undefined>
}

type EarlyPlayer = {
  videoId: string
  controller: AbortController
  timer: ReturnType<typeof setTimeout>
  promise: Promise<Response | undefined>
}

let pendingEarlyWatchUrl: string | undefined
let earlyWatch: EarlyWatch | undefined
let earlyPlayer: EarlyPlayer | undefined

const clearEarlyWatch = (abort = true) => {
  const active = earlyWatch
  if (!active) return
  earlyWatch = undefined
  clearTimeout(active.timer)
  if (!abort) return
  active.controller.abort()
  void active.promise.then((response) => response?.body?.cancel().catch(() => {})).catch(() => {})
}

const clearEarlyPlayer = (abort = true) => {
  const active = earlyPlayer
  if (!active) return
  earlyPlayer = undefined
  clearTimeout(active.timer)
  if (!abort) return
  active.controller.abort()
  void active.promise.then((response) => response?.body?.cancel().catch(() => {})).catch(() => {})
}

const hasVisitorHeader = (headers: Record<string, string> | undefined) =>
  !!headers && Object.keys(headers).some((name) => name.toLowerCase() === 'x-goog-visitor-id')

const startPendingEarlyWatch = (lib: typeof import('@fkn/lib')) => {
  const url = pendingEarlyWatchUrl
  if (!url || !lib.isExtensionExposed()) return
  pendingEarlyWatchUrl = undefined
  clearEarlyWatch(true)
  const controller = new AbortController()
  const send = () => lib.extension.fetch(url, {
    method: 'GET',
    headers: withLanguage({}),
    redirect: 'follow',
    signal: controller.signal,
  })
  const promise = send().catch((error: unknown) => {
    if (!controller.signal.aborted && lib.isBackgroundStopped?.(error)) {
      return send().catch(() => undefined)
    }
    return undefined
  })
  const timer = setTimeout(() => {
    if (earlyWatch?.promise === promise) clearEarlyWatch(true)
  }, EARLY_WATCH_TTL_MS)
  ;(timer as { unref?: () => void }).unref?.()
  earlyWatch = { url, controller, timer, promise }
}

/**
 * Queues a signed-out `/watch` GET through the FKN extension as soon as `@fkn/lib` and extension exposure are ready,
 * so the watch-page fetch overlaps engine iframe boot. Consumed once by the matching `runExtFetch` call.
 */
export const armEarlyWatchPrefetch = (videoId: string) => {
  if (!videoId) return
  pendingEarlyWatchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&app=desktop`
  if (fknLib?.isExtensionExposed()) startPendingEarlyWatch(fknLib)
}

/**
 * Starts a direct CORS `/youtubei/v1/player` read on warm reloads when a cached player is already known, skipping
 * `visitorData` so startup gets an ad-free stream manifest before the engine module finishes loading.
 */
export const armEarlyPlayerPrefetch = (videoId: string, signatureTimestamp: number) => {
  if (!videoId || !(signatureTimestamp > 0)) return
  clearEarlyPlayer(true)
  const controller = new AbortController()
  const promise = fetch(PLAYER_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'text/plain;charset=UTF-8' },
    body: fastPlayerRequestBody(videoId, signatureTimestamp),
    credentials: 'omit',
    mode: 'cors',
    redirect: 'follow',
    signal: controller.signal,
  }).catch(() => undefined)
  const timer = setTimeout(() => {
    if (earlyPlayer?.promise === promise) clearEarlyPlayer(true)
  }, EARLY_WATCH_TTL_MS)
  ;(timer as { unref?: () => void }).unref?.()
  earlyPlayer = { videoId, controller, timer, promise }
}

/** Claims the in-flight warm-reload `/player` response for `videoId`, or cancels any stale entry for another video. */
export const takeEarlyPlayerPrefetch = (videoId: string): Promise<Response | undefined> | undefined => {
  const active = earlyPlayer
  if (!active) return undefined
  if (active.videoId !== videoId) {
    clearEarlyPlayer(true)
    return undefined
  }
  clearEarlyPlayer(false)
  return active.promise
}

const waitForExtensionExposure = (isExposed: () => boolean, signal: AbortSignal) => {
  if (isExposed() || signal.aborted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    let settled = false
    let observer: MutationObserver | undefined
    const cleanup = () => {
      document.removeEventListener?.(EXPOSURE_EVENT, check)
      observer?.disconnect()
      observer = undefined
      signal.removeEventListener('abort', onAbort)
    }
    const finish = () => {
      if (settled) return
      settled = true
      cleanup()
      resolve()
    }
    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
    }
    const check = () => {
      if (isExposed()) finish()
    }
    signal.addEventListener('abort', onAbort, { once: true })
    document.addEventListener?.(EXPOSURE_EVENT, check)
    if (typeof MutationObserver === 'function' && document.documentElement) {
      observer = new MutationObserver(check)
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-fkn-extension', 'data-fkn-extension-abi', 'data-fkn-extension-ops'],
      })
    }
    check()
  })
}

/**
 * `@fkn/lib`, once the platform's start imported it, else undefined. For a click handler that must call the lib
 * before any await: the lib can only be imported after the broker frame is mounted, so it is never imported statically.
 */
export const loadedLib = () => fknLib

const create = async () => {
  let worker: Worker | undefined
  let pendingEgressPort: MessagePort | undefined
  let relayReady: Promise<void> | undefined
  const relayAbort = new AbortController()
  const onPageHide = (event: PageTransitionEvent) => {
    if (event.persisted) return
    window.removeEventListener('pagehide', onPageHide)
    pendingEarlyWatchUrl = undefined
    clearEarlyWatch(true)
    clearEarlyPlayer(true)
    relayAbort.abort()
    pendingEgressPort?.close()
    pendingEgressPort = undefined
    worker?.terminate()
  }
  window.addEventListener('pagehide', onPageHide)

  const brokerLoaded = ensureBrokerMounted()
  // Attach early rejection handler while @fkn/lib is still importing so an eager broker failure never goes unhandled.
  void brokerLoaded.catch(() => {})
  const lib = await ensureFknLib()

  const ensureWorker = () => {
    if (worker) return worker
    worker = new Worker(new URL('./egress.worker.ts', import.meta.url), { type: 'module' })
    if (pendingEgressPort) {
      worker.postMessage({ type: EGRESS_KEY, port: pendingEgressPort }, [pendingEgressPort])
      pendingEgressPort = undefined
    }
    return worker
  }

  const ensureRelay = () => {
    relayReady ??= brokerLoaded
      .then(() => {
        if (relayAbort.signal.aborted) return
        // async since @fkn/lib 0.9.13, and awaited so a rejection fails non-extension start rather than going unhandled
        // it rejects ONLY when this realm has no FKN transport (no document, or a broker iframe with no window), and the lib resolves that transport once per document, so a retry rejects the same way; a broker that loads but never answers resolves here, and the worker's calls then time out at the lib's API deadline
        return lib.relayWorker(ensureWorker(), { unregisterSignal: relayAbort.signal })
      })
      .catch((error: unknown) => {
        relayReady = undefined
        throw error
      })
    return relayReady
  }

  let stopLateExposure: (() => void) | undefined
  if (lib.isExtensionExposed()) {
    // When the FKN extension is exposed in this page, extension.fetch works immediately without spawning the 2 MB egress
    // worker or waiting for the broker iframe; the worker spawns lazily only if a request actually falls back to the tunnel.
    startPendingEarlyWatch(lib)
  } else {
    // Race broker readiness against content-script exposure (e.g., Firefox's async loader) so late exposure never waits on the broker.
    const exposureRaceAbort = new AbortController()
    const abortExposureRace = () => exposureRaceAbort.abort()
    relayAbort.signal.addEventListener('abort', abortExposureRace, { once: true })
    const brokerLoadOutcome = brokerLoaded.then(
      () => ({ winner: 'broker' as const }),
      (error: unknown) => ({ winner: 'broker-error' as const, error }),
    )
    const outcome = await Promise.race([
      brokerLoadOutcome,
      waitForExtensionExposure(() => lib.isExtensionExposed(), exposureRaceAbort.signal)
        .then(() => ({ winner: 'extension' as const })),
    ])
    abortExposureRace()
    relayAbort.signal.removeEventListener('abort', abortExposureRace)
    if (outcome.winner === 'extension') {
      startPendingEarlyWatch(lib)
    } else if (outcome.winner === 'broker-error') {
      if (lib.isExtensionExposed()) {
        startPendingEarlyWatch(lib)
      } else {
        throw outcome.error
      }
    } else if (lib.isExtensionExposed()) {
      startPendingEarlyWatch(lib)
    } else {
      // Broker loaded without the extension: spawn and connect the relay worker now so tunnel egress is ready.
      await ensureRelay()
      if (pendingEarlyWatchUrl) {
        const lateAbort = new AbortController()
        const stopLate = () => {
          clearTimeout(lateTimer)
          lateAbort.abort()
          relayAbort.signal.removeEventListener('abort', stopLate)
          if (stopLateExposure === stopLate) stopLateExposure = undefined
        }
        const lateTimer = setTimeout(stopLate, EARLY_WATCH_TTL_MS)
        ;(lateTimer as { unref?: () => void }).unref?.()
        relayAbort.signal.addEventListener('abort', stopLate, { once: true })
        stopLateExposure = stopLate
        void waitForExtensionExposure(() => lib.isExtensionExposed(), lateAbort.signal)
          .then(() => {
            stopLate()
            if (!relayAbort.signal.aborted) startPendingEarlyWatch(lib)
          })
      }
    }
  }

  // the one broker call this realm makes, and it is UI rather than egress
  const promptInstall = (reason?: string) => lib.promptInstall(reason)

  // one live port: handing the worker a new one releases the previous engine's (or hold until the worker spawns)
  const openEgressPort = () => {
    const channel = new MessageChannel()
    if (worker) {
      worker.postMessage({ type: EGRESS_KEY, port: channel.port1 }, [channel.port1])
    } else {
      pendingEgressPort?.close()
      pendingEgressPort = channel.port1
    }
    return channel.port2
  }

  // probed rather than version-gated: @fkn/lib builds up to 0.9.3 rescue only `origin` and `referer`, and would discard a cookie silently
  const forgeableCookie = ((lib as { FORGEABLE_HEADERS?: string[] }).FORGEABLE_HEADERS ?? []).includes('cookie')

  const fallbackToTunnel = async (signal?: AbortSignal) => {
    if (signal?.aborted) throw signal.reason
    const relay = ensureRelay()
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => reject(signal?.reason)
      signal?.addEventListener('abort', onAbort, { once: true })
      relay.then(
        () => {
          signal?.removeEventListener('abort', onAbort)
          resolve()
        },
        (error: unknown) => {
          signal?.removeEventListener('abort', onAbort)
          reject(error)
        },
      )
    })
    return null
  }

  let lastEgressMode: boolean | undefined
  let warnedExtFetchFailure = false
  const extFetch = async (url: string, requestOptions: TransportRequest, signal?: AbortSignal): Promise<TransportResponse | null> => {
    if (signal?.aborted) throw signal.reason
    if (pendingEarlyWatchUrl === url) {
      pendingEarlyWatchUrl = undefined
      stopLateExposure?.()
    }
    const exposed = lib.isExtensionExposed()
    if (exposed !== lastEgressMode) {
      lastEgressMode = exposed
      console.info(`[yt-client] egress → ${exposed
        ? `FKN extension (direct native fetch${forgeableCookie ? '' : ', anonymous requests only'})`
        : 'FKN relay + webvpn tunnel'}`)
    }
    if (!exposed) return fallbackToTunnel(signal)
    // null is exactly the not-exposed answer, so the caller falls back to the tunnel with no extra branch on either side
    if (!forgeableCookie && carriesIdentity(requestOptions.headers)) return fallbackToTunnel(signal)
    if (
      earlyWatch
      && earlyWatch.url === url
      && (requestOptions.method ?? 'GET').toUpperCase() === 'GET'
      && !carriesIdentity(requestOptions.headers)
      && !hasVisitorHeader(requestOptions.headers)
    ) {
      const hit = earlyWatch
      earlyWatch = undefined
      clearTimeout(hit.timer)
      const onAbort = () => hit.controller.abort(signal?.reason)
      signal?.addEventListener('abort', onAbort, { once: true })
      let prefetched: Response | undefined
      try {
        prefetched = await hit.promise
      } finally {
        signal?.removeEventListener('abort', onAbort)
      }
      if (signal?.aborted) throw signal.reason
      if (prefetched && !isOpaqueRedirect(prefetched)) {
        return releaseWhenOver({
          status: prefetched.status,
          statusText: prefetched.statusText,
          headers: [...prefetched.headers] as [string, string][],
          body: prefetched.body,
        }, () => hit.controller.abort())!
      }
      hit.controller.abort()
      void prefetched?.body?.cancel().catch(() => {})
    }
    // `extension.fetch`, NOT the root `fetch`: the root auto-selects and could put a CLOUD request in the relaying realm
    const redirect = mayHonourManualRedirect(requestOptions.method)
      ? requestOptions.redirect ?? 'follow'
      : 'follow'
    // a throw here is answered as null for a named upstream bug: @fkn/lib's forgeable-header validator `(headers ?? []).map(([name]) => ...)` wants an array of [name, value] pairs and throws `(p ?? []).map is not a function` (surfacing as `botguard: challenge failed`) when the lib and the extension build disagree about that shape, which they can since they are separate artifacts on separate release cadences
    // without the catch that throw reaches the attestation calls, no minter session is ever built, and the whole session stays on cold-start tokens at the ~60s preview cap
    // an abort is rethrown rather than swallowed: it is this caller's own cancellation and the tunnel must not re-issue behind it
    const requestAbort = new AbortController()
    const onCallerAbort = () => requestAbort.abort(signal?.reason)
    signal?.addEventListener('abort', onCallerAbort, { once: true })
    const releaseSignal = () => {
      signal?.removeEventListener('abort', onCallerAbort)
      requestAbort.abort()
    }
    const send = () => lib.extension.fetch(url, {
      method: requestOptions.method,
      headers: requestOptions.headers,
      body: requestOptions.body ?? undefined,
      redirect,
      signal: requestAbort.signal,
    })
    let response: Response | undefined
    try {
      response = await send()
        .catch((error: unknown) => {
          // Retry once on an idle MV3 service-worker stop for idempotent requests and SABR fetches rather than dropping to the WebVPN tunnel.
          if (!signal?.aborted && lib.isBackgroundStopped?.(error) && mayRetryOnBackgroundStop(url, requestOptions.method)) {
            return send()
          }
          throw error
        })
        .catch((error: unknown) => {
          if (signal?.aborted) throw error
          if (!warnedExtFetchFailure) {
            warnedExtFetchFailure = true
            // message AND stack, as separate arguments: FIREFOX'S `error.stack` DOES NOT INCLUDE THE MESSAGE the way V8's does
            console.warn(
              '[yt-client] extension fetch failed, falling back to the tunnel for this and later requests:',
              error instanceof Error ? error.message : String(error),
              error instanceof Error ? error.stack : undefined,
            )
          }
          return undefined
        })
    } catch (error) {
      releaseSignal()
      throw error
    }
    if (!response) {
      releaseSignal()
      return fallbackToTunnel(signal)
    }
    if (isOpaqueRedirect(response)) {
      releaseSignal()
      void response.body?.cancel().catch(() => {})
      return fallbackToTunnel(signal)
    }
    return releaseWhenOver({
      status: response.status,
      statusText: response.statusText,
      headers: [...response.headers] as [string, string][],
      body: response.body,
    }, releaseSignal)
  }

  // The page's own call, on the channel it keeps beside the one it hands to the worker (@fkn/lib 0.9.42), so an answer
  // waits neither for the worker's code nor on its way through it. Only where `extFetch` answered null: that relayed the
  // worker first, which ends every call the page has under way.
  const relayFetch = createRelayFetch(lib.cloud.fetch)

  const isPermissionDenied = (error: unknown) =>
    Boolean((lib as Partial<typeof import('@fkn/lib')>).isPermissionDenied?.(error))
    || (error instanceof Error && error.name === 'PermissionDeniedError')

  const isBackgroundStopped = (error: unknown) =>
    Boolean((lib as Partial<typeof import('@fkn/lib')>).isBackgroundStopped?.(error))
    || (error instanceof Error && error.name === 'BackgroundStoppedError')

  const handshakeStatus = () => (lib as Partial<typeof import('@fkn/lib')>).readExtensionHandshake?.().status
  const isOutdated = () => handshakeStatus() === 'outdated'
  const isUsable = () => lib.isExtensionExposed() && !isOutdated()

  const waitForExposure = (timeoutMs: number, signal?: AbortSignal): Promise<boolean> => {
    if (isUsable()) return Promise.resolve(true)
    if (isOutdated() || signal?.aborted) return Promise.resolve(false)
    const controller = new AbortController()
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    return new Promise<boolean>((resolve) => {
      const done = (exposed: boolean) => {
        if (settled) return
        settled = true
        if (timer !== undefined) clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        controller.abort()
        resolve(exposed)
      }
      const onAbort = () => done(false)
      signal?.addEventListener('abort', onAbort, { once: true })
      timer = setTimeout(() => done(isUsable()), timeoutMs)
      ;(timer as { unref?: () => void }).unref?.()
      void waitForExtensionExposure(() => isUsable() || isOutdated(), controller.signal)
        .then(() => done(isUsable()))
    })
  }

  const pageFetch = async (url: string, request: PageRequest, signal?: AbortSignal): Promise<PageResponse> => {
    if (signal?.aborted) throw signal.reason
    const method = (request.method ?? 'GET').toUpperCase()
    const youtubeWeb = isYoutubeWebUrl(url)
    const includeOrigin = method !== 'GET' && method !== 'HEAD'
    const headers = buildBrowserSessionHeaders(request.headers, youtubeWeb, includeOrigin)
    const requestAbort = new AbortController()
    const onCallerAbort = () => requestAbort.abort(signal?.reason)
    signal?.addEventListener('abort', onCallerAbort, { once: true })
    const runOnce = async (): Promise<PageResponse> => {
      const response = await lib.extension.fetch(url, {
        method,
        headers,
        body: includeOrigin ? (request.body ?? undefined) : undefined,
        credentials: youtubeWeb ? 'include' : 'omit',
        redirect: 'follow',
        signal: requestAbort.signal,
      })
      const body = await response.arrayBuffer()
      return {
        status: response.status,
        statusText: response.statusText,
        headers: [...response.headers] as [string, string][],
        body,
      }
    }
    try {
      return await runOnce().catch((error: unknown) => {
        if (!signal?.aborted && isBackgroundStopped(error) && mayRetryBrowserSessionFetch(url, method)) {
          return runOnce()
        }
        throw error
      })
    } finally {
      signal?.removeEventListener('abort', onCallerAbort)
      requestAbort.abort()
    }
  }

  // the browser session's only way to the user's own YouTube session: every call goes to the extension alone, never to the broker or a relay
  const browserSession: PlatformBrowserSession = {
    requestNetwork: (hosts, reason) => lib.extension.permissions.request([{ category: 'network', hosts, reason }]),
    cookie: (details) => lib.extension.cookies.get(details),
    fetch: (url, init) => lib.extension.fetch(url, init),
    isExposed: () => lib.isExtensionExposed(),
    isUsable,
    isOutdated,
    waitForExposure,
    isPermissionDenied,
    isBackgroundStopped,
    pageFetch,
  }

  return {
    extFetch,
    relayFetch,
    openEgressPort,
    promptInstall,
    browserSession,
    abortEgress: () => {
      pendingEarlyWatchUrl = undefined
      stopLateExposure?.()
      clearEarlyWatch(true)
      clearEarlyPlayer(true)
      worker?.postMessage({ type: EGRESS_ABORT_ALL })
    },
  }
}

let platform: ReturnType<typeof create> | undefined

/**
 * Starts the FKN platform for this document, once.
 *
 * Deliberately memoized rather than tied to the engine: surviving engine
 * resets is half the point of living up here. A FAILED start is not memoized,
 * though - the engine frame used to get a fresh broker attempt on every boot, and
 * caching the rejection would turn one transient failure into a dead client
 * until reload.
 */
export const startPlatform = () => (platform ??= create().catch((error: unknown) => {
  platform = undefined
  throw error
}))

/** Resolves `@fkn/lib` once the FKN broker frame is loaded, without waiting on extension exposure or relay worker setup. */
export const waitForBroker = async () => {
  const brokerLoaded = ensureBrokerMounted()
  void brokerLoaded.catch(() => {})
  const [lib] = await Promise.all([ensureFknLib(), brokerLoaded])
  return lib
}

/**
 * Asks the platform to show its extension install prompt, and answers whether
 * the extension is exposed afterwards: true once it is, false if the reader
 * dismissed the prompt.
 *
 * `reason` is the one app-specific line the platform prompt shows, so it should
 * say why THIS app is asking.
 */
export const promptExtensionInstall = async (reason?: string) => {
  const api = await startPlatform()
  return api.promptInstall(reason)
}

/** Drops the egress worker's in-flight requests. Safe before the first start. */
export const abortPlatformEgress = () => {
  void platform?.then((api) => api.abortEgress()).catch(() => {})
}

/** Reports whether any `<video>` in the document is actively playing (including rebuffering or seeking). */
export const hasActiveVideoPlayback = (
  videos: Iterable<Pick<HTMLVideoElement, 'paused' | 'ended'>> = typeof document !== 'undefined' ? document.querySelectorAll('video') : [],
): boolean => {
  for (const video of videos) {
    if (!video.paused && !video.ended) return true
  }
  return false
}

/** Intercepts FKN shell update reloads so active video playback is not forcibly interrupted. */
export const setShellUpdateTakenHandler = (handler: (() => void) | undefined) => {
  shellUpdateTakenHandler = handler
  bindShellUpdateTaken(fknLib)
}

export type Platform = Awaited<ReturnType<typeof create>>
