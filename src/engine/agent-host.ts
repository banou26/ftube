import type { AgentCancel, AgentControl, AgentRequest, AgentResponse, EngineReport } from './agent-protocol'

import { hasActiveVideoPlayback, startPlatform, waitForBroker } from './platform'
import { readAuthSource, readSignedIn } from './signed-in'
import { AGENT_INSTALL, AGENT_PAGE_ORIGIN, AGENT_PAGE_URL, DIRECT_STATES, ENGINES, MINT_KINDS } from './agent-protocol'

/** What the host needs of an attached engine page: the part of `@fkn/lib`'s `Frame` it calls. */
export type AgentFrame = {
  addScriptTag(options: { content: string, sourceUrl?: string }): Promise<void>
  postMessage(message: unknown, options: { targetOrigin: string, transfer: Transferable[] }): Promise<void>
  on(type: 'document', listener: () => void): void
  flushCookies(options: { signedIn: boolean }): Promise<void>
}

export type AgentHostState = 'idle' | 'attaching' | 'ready' | 'failed' | 'stopped'

export type AgentHostOptions = {
  /** Mounts a fresh frame and attaches the engine page in it; `detach` removes it. */
  attach: (onClose: () => void) => Promise<{ frame: AgentFrame, detach: () => void }>
  /** The agent bundle with its install call, as one classic script. */
  source: () => Promise<string>
  publish: (name: 'ytMint' | 'ytEngine' | 'ytDirect', value: string) => void
  now?: () => number
  /** Defer attaching the hidden FKN frame until `warm()` or the first bridged agent call. */
  lazy?: boolean
  /** Reports whether the page is hidden or unfocused so suspended timers never tear down a healthy frame. */
  isBackground?: () => boolean
  /** Subscribes to foreground/focus transitions to probe the frame or clear failed backoff immediately. */
  onForeground?: (listener: () => void) => () => void
}

/** The answer to every bridged call while the engine page cannot be had, so the frame falls back at once. */
export const AGENT_UNAVAILABLE = 'yt-client agent: the engine page is unavailable'
/** The answer to a call in flight when its page was replaced (a new document, a missed heartbeat). */
export const AGENT_REPLACED = 'yt-client agent: the engine page was replaced during the call'

const BROKER_REPLACED_PREFIX = 'FKN: the broker was replaced'
const HEARTBEAT_MS = 5_000
const SILENCE_MS = 15_000
// Clock jumps longer than Chrome's ~60 s hidden timer throttling indicate OS sleep or macOS App Nap suspension.
const WAKE_GAP_MS = 90_000
const INSTALL_TIMEOUT_MS = 15_000
const FOREGROUND_RETRY_MIN_MS = 2_000
// after a failed attach or install, the next attach waits this long, doubled per failure in a row up to the cap
export const RETRY_MS = 1_000
export const RETRY_MAX_MS = 30_000
const AGENT_SOURCE_URL = 'yt-client-botguard-agent.js'

const waitForReady = (port: MessagePort) => new Promise<void>((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error('yt-client agent: the agent never took its port')), INSTALL_TIMEOUT_MS)
  port.addEventListener('message', (event) => {
    if ((event.data as AgentControl | undefined)?.type !== 'ready') return
    clearTimeout(timeout)
    resolve()
  })
  port.start()
})

const isReport = (message: unknown): message is EngineReport =>
  (message as EngineReport | null)?.type === 'report'

const isCancel = (message: unknown): message is AgentCancel =>
  (message as AgentCancel | null)?.type === 'cancel'

/**
 * The app realm's side of the FKN page. One attachment per app realm, kept across engine resets;
 * each engine generation gets a bridge, whose frame end goes in `HOST_BOOTSTRAP` (or in
 * `HOST_RESTART` for an engine started again in a kept frame), and the host relays it to whichever
 * agent port is current. A `document` event installs the agent again on the same attachment, an
 * `onClose` broker-replacement callback attaches a fresh frame immediately (and a mid-handshake
 * broker replacement retries once immediately before backoff), and a ping (sent every 5000 ms)
 * that 15000 ms bring nothing back for attaches again. While the page is attaching a call waits,
 * unless the frame cancels it, and a cancel of a call in flight reaches the page. After a failed
 * attach or install, calls are answered `AGENT_UNAVAILABLE` at once until the backoff (`RETRY_MS`,
 * doubling) has passed; then the next call or bridge attaches again and the call waits for it.
 * `stop` detaches for good.
 */
export const createAgentHost = ({
  attach,
  source,
  publish,
  now = Date.now,
  lazy = false,
  isBackground = () => false,
  onForeground,
}: AgentHostOptions) => {
  let state: AgentHostState = lazy ? 'idle' : 'attaching'
  let awaitingConsent = false
  let failures = 0
  let retryAt = 0
  let generation = 0
  let attachmentId = 0
  let attachment: Awaited<ReturnType<AgentHostOptions['attach']>> | undefined
  let agent: MessagePort | undefined
  let bridge: MessagePort | undefined
  let heartbeat: ReturnType<typeof setInterval> | undefined
  // when the oldest ping nothing has answered yet went out
  let unanswered: number | undefined
  let lastTick = now()
  let graceProbed = false
  let lastForegroundRetry = Number.NEGATIVE_INFINITY
  const queued: AgentRequest[] = []
  const inFlight = new Set<number>()
  const installedListeners = new Set<() => void>()
  const consentWaitListeners = new Set<(waiting: boolean) => void>()
  const stateListeners = new Set<(next: AgentHostState) => void>()

  const setState = (next: AgentHostState) => {
    if (state === next) return
    state = next
    for (const listener of Array.from(stateListeners)) listener(next)
  }

  const setAwaitingConsent = (next: boolean) => {
    if (awaitingConsent === next) return
    awaitingConsent = next
    for (const listener of Array.from(consentWaitListeners)) listener(next)
  }

  const answerBridge = (id: number, error: string) => bridge?.postMessage({ id, error } satisfies AgentResponse)

  const dropAgent = () => {
    clearInterval(heartbeat)
    heartbeat = undefined
    unanswered = undefined
    graceProbed = false
    agent?.close()
    agent = undefined
    for (const id of inFlight) answerBridge(id, AGENT_REPLACED)
    inFlight.clear()
  }

  const fail = (error: unknown) => {
    dropAgent()
    setState('failed')
    failures++
    retryAt = now() + Math.min(RETRY_MS * 2 ** (failures - 1), RETRY_MAX_MS)
    for (const request of queued.splice(0)) answerBridge(request.id, AGENT_UNAVAILABLE)
    console.warn('[yt-client] the FKN page is unavailable until it attaches again:', error instanceof Error ? error.message : String(error))
  }

  const retry = () => {
    if (state === 'failed' && now() >= retryAt) void attachAgain()
  }

  const send = (request: AgentRequest) => {
    if (state === 'idle') void attachAgain()
    else retry()
    if (state === 'failed' || state === 'stopped') answerBridge(request.id, AGENT_UNAVAILABLE)
    else if (!agent) queued.push(request)
    else {
      inFlight.add(request.id)
      agent.postMessage(request)
    }
  }

  const take = (port: MessagePort) => {
    agent = port
    setState('ready')
    failures = 0
    unanswered = undefined
    graceProbed = false
    lastForegroundRetry = Number.NEGATIVE_INFINITY
    lastTick = now()
    port.addEventListener('message', (event) => {
      unanswered = undefined
      graceProbed = false
      const message = event.data as AgentResponse | AgentControl
      if ('id' in message && inFlight.delete(message.id)) {
        const body = 'result' in message && message.result && typeof message.result === 'object' && 'body' in message.result
          ? (message.result as { body?: unknown }).body
          : undefined
        if (body instanceof ArrayBuffer) bridge?.postMessage(message, [body])
        else bridge?.postMessage(message)
      }
    })
    // Pause eviction while backgrounded and grant one post-wake probe across App Nap clock jumps.
    heartbeat = setInterval(() => {
      const currentTime = now()
      const tickGap = currentTime - lastTick
      lastTick = currentTime
      if (isBackground()) {
        unanswered = undefined
        graceProbed = false
        return
      }
      if (unanswered !== undefined && currentTime - unanswered >= SILENCE_MS) {
        if (tickGap >= WAKE_GAP_MS && !graceProbed) {
          graceProbed = true
          unanswered = currentTime
          port.postMessage({ type: 'ping' } satisfies AgentControl)
        } else {
          void attachAgain()
        }
      } else {
        unanswered ??= currentTime
        port.postMessage({ type: 'ping' } satisfies AgentControl)
      }
    }, HEARTBEAT_MS)
    for (const request of queued.splice(0)) send(request)
    for (const listener of installedListeners) listener()
  }

  const install = async (frame: AgentFrame, prefetchedSource?: Promise<string>) => {
    const current = ++generation
    dropAgent()
    setAwaitingConsent(false)
    setState('attaching')
    const channel = new MessageChannel()
    try {
      const content = await (prefetchedSource ?? source())
      if (current !== generation) {
        channel.port1.close()
        return
      }
      setAwaitingConsent(true)
      try {
        await frame.addScriptTag({ content, sourceUrl: AGENT_SOURCE_URL })
      } finally {
        if (current === generation) setAwaitingConsent(false)
      }
      if (current !== generation) {
        channel.port1.close()
        return
      }
      const ready = waitForReady(channel.port1)
      // a failed postMessage leaves this wait to time out on its own, after the catch below has run
      ready.catch(() => {})
      await frame.postMessage({ type: AGENT_INSTALL }, { targetOrigin: AGENT_PAGE_ORIGIN, transfer: [channel.port2] })
      await ready
      if (current !== generation) {
        channel.port1.close()
        return
      }
      take(channel.port1)
    } catch (error) {
      channel.port1.close()
      if (current === generation) fail(error)
    }
  }

  const attachAgain = async (retriedReplacement = false) => {
    const current = ++generation
    const id = ++attachmentId
    dropAgent()
    attachment?.detach()
    attachment = undefined
    setAwaitingConsent(false)
    setState('attaching')
    const prefetchedSource = source()
    void prefetchedSource.catch(() => {})
    try {
      const next = await attach(() => {
        if (id === attachmentId) void attachAgain()
      })
      if (current !== generation) {
        next.detach()
        return
      }
      attachment = next
      next.frame.on('document', () => { if (attachment === next) void install(next.frame) })
      await install(next.frame, prefetchedSource)
    } catch (error) {
      if (current !== generation) return
      if (!retriedReplacement && error instanceof Error && error.message.startsWith(BROKER_REPLACED_PREFIX)) {
        void attachAgain(true)
        return
      }
      fail(error)
    }
  }

  const relay = (message: unknown) => {
    if (isReport(message)) {
      if (message.engine && ENGINES.includes(message.engine)) publish('ytEngine', message.engine)
      if (message.mint && MINT_KINDS.includes(message.mint)) publish('ytMint', message.mint)
      if (message.direct && DIRECT_STATES.includes(message.direct)) publish('ytDirect', message.direct)
      return
    }
    if (isCancel(message)) {
      const index = queued.findIndex(({ id }) => id === message.id)
      if (index !== -1) queued.splice(index, 1)
      else if (inFlight.has(message.id)) agent?.postMessage({ type: 'cancel', id: message.id } satisfies AgentCancel)
      return
    }
    const request = message as AgentRequest
    if (typeof request?.id === 'number') send(request)
  }

  /** A new bridge for a new engine generation: the previous one closes, and a live agent takes a fresh port. */
  const openBridge = () => {
    const previous = bridge
    previous?.close()
    // the previous generation's calls are cleared before the switch, so none is answered on the new bridge, whose ids start over
    queued.length = 0
    inFlight.clear()
    const channel = new MessageChannel()
    bridge = channel.port1
    channel.port1.addEventListener('message', (event) => relay(event.data))
    channel.port1.start()
    if (previous && state === 'ready' && attachment) void install(attachment.frame)
    retry()
    return channel.port2
  }

  const stopForeground = onForeground?.(() => {
    if (state === 'stopped') return
    if (state === 'failed') {
      const currentTime = now()
      if (currentTime - lastForegroundRetry < FOREGROUND_RETRY_MIN_MS) return
      lastForegroundRetry = currentTime
      retryAt = 0
      retry()
      return
    }
    if (state === 'ready' && agent) {
      const currentTime = now()
      lastTick = currentTime
      graceProbed = false
      unanswered ??= currentTime
      agent.postMessage({ type: 'ping' } satisfies AgentControl)
    }
  })

  /** Detaches the page and attaches no other: every call from then on is answered `AGENT_UNAVAILABLE`. */
  const stop = () => {
    stopForeground?.()
    generation++
    attachmentId++
    dropAgent()
    setAwaitingConsent(false)
    setState('stopped')
    consentWaitListeners.clear()
    stateListeners.clear()
    for (const request of queued.splice(0)) answerBridge(request.id, AGENT_UNAVAILABLE)
    attachment?.detach()
    attachment = undefined
  }

  /** Starts attaching if the host is still idle, or retries after backoff. */
  const warm = () => {
    if (state === 'idle') void attachAgain()
    else retry()
  }

  /** Calls `listener` each time the agent installs in the page; returns how to stop. */
  const onInstalled = (listener: () => void) => {
    installedListeners.add(listener)
    return () => { installedListeners.delete(listener) }
  }

  /** Tells FKN that YouTube knows the person on this page's cookies, so that it can keep them on their FKN account. */
  const keepSignIn = () => { void attachment?.frame.flushCookies({ signedIn: true }).catch(() => {}) }

  const onConsentWait = (listener: (waiting: boolean) => void) => {
    consentWaitListeners.add(listener)
    return () => { consentWaitListeners.delete(listener) }
  }

  const onState = (listener: (next: AgentHostState) => void) => {
    stateListeners.add(listener)
    return () => { stateListeners.delete(listener) }
  }

  if (!lazy) void attachAgain()
  return {
    openBridge,
    stop,
    warm,
    keepSignIn,
    onInstalled,
    isInstalled: () => state === 'ready',
    isAwaitingConsent: () => awaitingConsent,
    onConsentWait,
    getState: () => state,
    onState,
  }
}

// rendered rather than display: none, as the brief has it; whether an off screen cross-origin frame's timers slow is measured at Y1
const HIDDEN_FRAME_STYLE = 'position: fixed; left: -10px; top: -10px; width: 1px; height: 1px; border: 0; pointer-events: none;'

/** A frame for an FKN attachment, rendered 1 px off screen and out of the tab order. */
export const mountHiddenFrame = () => {
  const iframe = document.createElement('iframe')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.tabIndex = -1
  iframe.style.cssText = HIDDEN_FRAME_STYLE
  document.body.appendChild(iframe)
  return iframe
}

const attachEnginePage = async (signedIn: boolean, onClose: () => void) => {
  void startPlatform().catch(() => {})
  const { attachFrame } = await waitForBroker()
  const iframe = mountHiddenFrame()
  try {
    const frame = await attachFrame({
      iframe,
      blank: { url: AGENT_PAGE_URL },
      cookies: signedIn ? 'synced' : 'ephemeral',
      onClose,
    })
    return { frame, detach: () => iframe.remove() }
  } catch (error) {
    iframe.remove()
    throw error
  }
}

let host: (ReturnType<typeof createAgentHost> & { signedIn: boolean }) | undefined

/**
 * Starts attaching the FKN page, once per app realm until `stopAgentHost`. `signedIn` is the jar it attached on,
 * read from `yt-client:signed-in` at that start, and it is what the engine is told.
 */
export const startAgentHost = (options?: { lazy?: boolean }) => {
  if (host) {
    if (!options?.lazy) host.warm()
    return host
  }
  const signedIn = readSignedIn() && readAuthSource() === 'cloud'
  host = {
    ...createAgentHost({
      attach: (onClose) => attachEnginePage(signedIn, onClose),
      source: () => import('./agent-source').then(({ agentSource }) => agentSource(location.origin)),
      publish: (name, value) => { document.documentElement.dataset[name] = value },
      // Cloud signed-in sessions need the frame on FTube's jar immediately for pageCookie() and the session lane;
      // browser-session auth uses the extension directly and attaches ephemerally only for BotGuard minting.
      lazy: Boolean(options?.lazy && !signedIn),
      isBackground: () => typeof document !== 'undefined' && (
        document.visibilityState === 'hidden'
        || (typeof document.hasFocus === 'function' && !document.hasFocus() && !hasActiveVideoPlayback())
      ),
      onForeground: (listener) => {
        const onVisible = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') listener()
        }
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onVisible)
        }
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('focus', listener)
        }
        return () => {
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onVisible)
          }
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('focus', listener)
          }
        }
      },
    }),
    signedIn,
  }
  return host
}

/**
 * Says that YouTube answered as the person who is signed in, and whether that is on FTube's own jar at FKN. FKN asks them
 * the first time whether to save the sign-in to their FKN account, and from then on renews it, once an hour at most.
 */
export const keepSignIn = () => {
  if (!host?.signedIn) return false
  host.keepSignIn()
  return true
}

/** Triggers attachment on a lazy `agentHost` once initial browse UI has rendered. */
export const warmAgentHost = () => {
  host?.warm()
}

/** Returns whether the active agent host is waiting on an evaluation permission prompt. */
export const isAgentAwaitingConsent = () => Boolean(host?.isAwaitingConsent())

/** Returns whether the active agent host has finished installing in the engine frame. */
export const isAgentInstalled = () => Boolean(host?.isInstalled())

/** Returns the current lifecycle state of the active agent host, or `'idle'` before startup. */
export const getAgentState = (): AgentHostState => host?.getState() ?? 'idle'

/** Subscribes to lifecycle state changes on the active agent host; returns an unsubscribe callback. */
export const onAgentState = (listener: (state: AgentHostState) => void) => host?.onState(listener) ?? (() => {})

/** Detaches the FKN page, so nothing in flight on its jar can set a cookie again; the next start attaches anew. */
export const stopAgentHost = () => {
  host?.stop()
  host = undefined
}
