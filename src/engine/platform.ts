import type { BrowserSession } from '../history/browser-history'
import type { ExtFetchRequest, ExtFetchResponse, TransportResponse } from './protocol'

import { withLanguage } from './accept-language'
import { EGRESS_ABORT_ALL, EGRESS_KEY } from './protocol'

// `@fkn/lib` lives in the APP realm rather than the engine frame because importing it injects the `fkn.app/api` broker iframe into the importing document, and the broker renders the platform's own trusted UI (connect popup, relay picker, quota toast)
// the engine frame is `hidden`, so in there that iframe can be neither seen nor clicked and its overlay rAF loop does not tick: connecting an account was impossible, which left every WebVPN session on free-tier pacing, and free-tier pacing is what carries SABR media
// THIS REALM IS A RELAY: `relayWorker` hands the window's `fkn-api` channel to the worker, and since @fkn/lib 0.9.42 this realm's own broker calls (the install prompt, the overlay host) ride a channel of their own, `fkn-api-window`, never the relayed one

const BROKER_URL = 'https://fkn.app/api'
const BROKER_TIMEOUT_MS = 15_000

// appended before `@fkn/lib` is imported, which adopts an existing `iframe[src=...]` at module-evaluation time; owning the element is also what makes this realm the overlay host, since the lib binds hit-test retargeting to whoever mounted the iframe
// deliberately UNSTYLED: the lib stamps the whole overlay baseline on it (fixed, full viewport, `clip-path: inset(100%)` when idle, z-index max, all `!important`), and setting `hidden` here is what broke it before
const mountBroker = () => {
  // Inside a framed sandbox shell, @fkn/lib reaches the parent shell via fkn-api-port rather than adopting a local
  // iframe, so mounting one here would render an extra unstyled frame over the page.
  if ((window.parent && window.parent !== window) || document.querySelector?.(`iframe[src^="${BROKER_URL}"]`)) {
    return Promise.resolve()
  }
  const element = document.createElement('iframe')
  element.src = BROKER_URL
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

type ExtFetch = Extract<ExtFetchRequest, { type: 'fetch' }>

/**
 * Answers the extension fetches asked on `port` with `run`, and aborts one on its `cancel`. Each request's signal is
 * also aborted once its answer is over (`releaseWhenOver`) or `run` failed, which is what lets osra let it go.
 */
export const serveExtFetch = (port: MessagePort, run: (request: ExtFetch, signal: AbortSignal) => Promise<TransportResponse | null>) => {
  const aborts = new Map<number, AbortController>()
  port.addEventListener('message', (event) => {
    const request = event.data as ExtFetchRequest
    if (request.type === 'cancel') {
      aborts.get(request.id)?.abort()
      aborts.delete(request.id)
      return
    }
    const abort = new AbortController()
    aborts.set(request.id, abort)
    void run(request, abort.signal).then(
      (answer) => {
        aborts.delete(request.id)
        const response = releaseWhenOver(answer, () => abort.abort())
        // the response BODY transfers (a ReadableStream cannot be cloned), the REQUEST body never does: the tunnelled fallback reuses the same options object
        port.postMessage(
          { id: request.id, response } satisfies ExtFetchResponse,
          response?.body ? [response.body] : [],
        )
      },
      (error) => {
        aborts.delete(request.id)
        abort.abort()
        port.postMessage({
          id: request.id,
          error: error instanceof Error ? error.message : String(error),
        } satisfies ExtFetchResponse)
      },
    )
  })
  port.start()
}

let fknLib: typeof import('@fkn/lib') | undefined

const EXPOSURE_EVENT = 'FKN_WEB_EXTENSION_MAIN_WORLD_CONTENT_SCRIPT_ENABLED_EVENT_KEY'
const EARLY_WATCH_TTL_MS = 15_000

type EarlyWatch = {
  url: string
  controller: AbortController
  timer: ReturnType<typeof setTimeout>
  promise: Promise<Response | undefined>
}

let pendingEarlyWatchUrl: string | undefined
let earlyWatch: EarlyWatch | undefined

const clearEarlyWatch = (abort = true) => {
  const active = earlyWatch
  if (!active) return
  earlyWatch = undefined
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
    headers: withLanguage({ referer: 'https://www.youtube.com/' }),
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
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-fkn-extension'] })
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
  const worker = new Worker(new URL('./egress.worker.ts', import.meta.url), { type: 'module' })
  const relayAbort = new AbortController()
  const onPageHide = (event: PageTransitionEvent) => {
    if (event.persisted) return
    window.removeEventListener('pagehide', onPageHide)
    pendingEarlyWatchUrl = undefined
    clearEarlyWatch(true)
    relayAbort.abort()
    worker.terminate()
  }
  window.addEventListener('pagehide', onPageHide)

  const brokerLoaded = mountBroker()
  // Attach early rejection handler while @fkn/lib is still importing so an eager broker failure never goes unhandled.
  void brokerLoaded.catch(() => {})
  const lib = await import('@fkn/lib').then((module) => (fknLib = module))
  // the automatic install prompt is the one way the extension surface can pull the broker in, and a missing extension is the ORDINARY case here
  lib.setMissingExtensionHandler(null)
  const relayWorkerOnBrokerLoad = () =>
    brokerLoaded
      .then(() => {
        if (relayAbort.signal.aborted) return
        // async since @fkn/lib 0.9.13, and awaited so a rejection fails non-extension start rather than going unhandled
        // it rejects ONLY when this realm has no FKN transport (no document, or a broker iframe with no window), and the lib resolves that transport once per document, so a retry rejects the same way; a broker that loads but never answers resolves here, and the worker's calls then time out at the lib's API deadline
        return lib.relayWorker(worker, { unregisterSignal: relayAbort.signal })
      })
  let relayReady: Promise<void> = Promise.resolve()
  let stopLateExposure: (() => void) | undefined
  if (lib.isExtensionExposed()) {
    // When the FKN extension is already exposed in this page, extension.fetch and DOM transport work without waiting for
    // the remote broker iframe's HTTP load; connect the worker relay in the background once the broker finishes loading.
    relayReady = relayWorkerOnBrokerLoad()
    void relayReady.catch((error: unknown) => {
      if (!relayAbort.signal.aborted) console.warn('[yt-client] background broker relay did not start:', error)
    })
    startPendingEarlyWatch(lib)
  } else {
    // Race broker readiness against content-script exposure (e.g., Firefox's async loader) so late exposure never waits on the broker.
    const exposureRaceAbort = new AbortController()
    const abortExposureRace = () => exposureRaceAbort.abort()
    relayAbort.signal.addEventListener('abort', abortExposureRace, { once: true })
    const brokerRelay = relayWorkerOnBrokerLoad()
    const outcome = await Promise.race([
      brokerRelay.then(
        () => ({ winner: 'relay' as const }),
        (error: unknown) => ({ winner: 'relay-error' as const, error }),
      ),
      waitForExtensionExposure(() => lib.isExtensionExposed(), exposureRaceAbort.signal)
        .then(() => ({ winner: 'extension' as const })),
    ])
    abortExposureRace()
    relayAbort.signal.removeEventListener('abort', abortExposureRace)
    if (outcome.winner === 'extension') {
      relayReady = brokerRelay
      void relayReady.catch((error: unknown) => {
        if (!relayAbort.signal.aborted) console.warn('[yt-client] background broker relay did not start:', error)
      })
      startPendingEarlyWatch(lib)
    } else if (outcome.winner === 'relay-error') {
      if (lib.isExtensionExposed()) {
        relayReady = Promise.reject(outcome.error)
        void relayReady.catch((error: unknown) => {
          if (!relayAbort.signal.aborted) console.warn('[yt-client] background broker relay did not start:', error)
        })
        startPendingEarlyWatch(lib)
      } else {
        throw outcome.error
      }
    } else if (pendingEarlyWatchUrl) {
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

  // the one broker call this realm makes, and it is UI rather than egress
  const promptInstall = (reason?: string) => lib.promptInstall(reason)

  // one live port: handing the worker a new one releases the previous engine's
  const openEgressPort = () => {
    const channel = new MessageChannel()
    worker.postMessage({ type: EGRESS_KEY, port: channel.port1 }, [channel.port1])
    return channel.port2
  }

  // probed rather than version-gated: @fkn/lib builds up to 0.9.3 rescue only `origin` and `referer`, and would discard a cookie silently
  const forgeableCookie = ((lib as { FORGEABLE_HEADERS?: string[] }).FORGEABLE_HEADERS ?? []).includes('cookie')

  const fallbackToTunnel = async (signal: AbortSignal) => {
    if (signal.aborted) throw signal.reason
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => reject(signal.reason)
      signal.addEventListener('abort', onAbort, { once: true })
      relayReady.then(
        () => {
          signal.removeEventListener('abort', onAbort)
          resolve()
        },
        (error: unknown) => {
          signal.removeEventListener('abort', onAbort)
          reject(error)
        },
      )
    })
    return null
  }

  let lastEgressMode: boolean | undefined
  let warnedExtFetchFailure = false
  const runExtFetch = async (request: ExtFetch, signal: AbortSignal) => {
    if (pendingEarlyWatchUrl === request.url) {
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
    if (!forgeableCookie && carriesIdentity(request.options.headers)) return fallbackToTunnel(signal)
    if (
      earlyWatch
      && earlyWatch.url === request.url
      && (request.options.method ?? 'GET').toUpperCase() === 'GET'
      && !carriesIdentity(request.options.headers)
      && !hasVisitorHeader(request.options.headers)
    ) {
      const hit = earlyWatch
      earlyWatch = undefined
      clearTimeout(hit.timer)
      const onAbort = () => hit.controller.abort(signal.reason)
      signal.addEventListener('abort', onAbort, { once: true })
      let prefetched: Response | undefined
      try {
        prefetched = await hit.promise
      } finally {
        signal.removeEventListener('abort', onAbort)
      }
      if (signal.aborted) throw signal.reason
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
    const redirect = mayHonourManualRedirect(request.options.method)
      ? request.options.redirect ?? 'follow'
      : 'follow'
    // a throw here is answered as null for a named upstream bug: @fkn/lib's forgeable-header validator `(headers ?? []).map(([name]) => ...)` wants an array of [name, value] pairs and throws `(p ?? []).map is not a function` (surfacing as `botguard: challenge failed`) when the lib and the extension build disagree about that shape, which they can since they are separate artifacts on separate release cadences
    // without the catch that throw reaches the attestation calls, no minter session is ever built, and the whole session stays on cold-start tokens at the ~60s preview cap
    // an abort is rethrown rather than swallowed: it is this caller's own cancellation and the tunnel must not re-issue behind it
    const send = () => lib.extension.fetch(request.url, {
      method: request.options.method,
      headers: request.options.headers,
      body: request.options.body ?? undefined,
      redirect,
      signal,
    })
    const response = await send()
      .catch((error: unknown) => {
        // Retry once on an idle MV3 service-worker stop for idempotent requests and SABR fetches rather than dropping to the WebVPN tunnel.
        if (!signal.aborted && lib.isBackgroundStopped?.(error) && mayRetryOnBackgroundStop(request.url, request.options.method)) {
          return send()
        }
        throw error
      })
      .catch((error: unknown) => {
        if (signal.aborted) throw error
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
    if (!response) return fallbackToTunnel(signal)
    if (isOpaqueRedirect(response)) return fallbackToTunnel(signal)
    return {
      status: response.status,
      statusText: response.statusText,
      headers: [...response.headers] as [string, string][],
      body: response.body,
    } satisfies TransportResponse
  }

  let extFetchPort: MessagePort | undefined
  const openExtFetchPort = () => {
    extFetchPort?.close()
    const channel = new MessageChannel()
    extFetchPort = channel.port1
    serveExtFetch(channel.port1, runExtFetch)
    return channel.port2
  }

  // the history import's only way to the browser's own YouTube session: each call goes to the extension alone, never to the broker or a relay
  const browserSession: BrowserSession = {
    requestNetwork: (hosts, reason) => lib.extension.permissions.request([{ category: 'network', hosts, reason }]),
    cookie: (details) => lib.extension.cookies.get(details),
    fetch: (url, init) => lib.extension.fetch(url, init),
  }

  return {
    openEgressPort,
    openExtFetchPort,
    promptInstall,
    browserSession,
    abortEgress: () => {
      pendingEarlyWatchUrl = undefined
      stopLateExposure?.()
      clearEarlyWatch(true)
      worker.postMessage({ type: EGRESS_ABORT_ALL })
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

export type Platform = Awaited<ReturnType<typeof create>>
