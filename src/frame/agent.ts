import type { AgentApi, AgentCancel, AgentMethod, AgentResponse, EngineReport, PageRequest, PageResponse } from '../engine/agent-protocol'

import { AGENT_METHODS } from '../engine/agent-protocol'

// past this a BotGuard call counts as the FKN page's failure; under botguard.ts's 10000 ms wait so a new session still lands inside it
const AGENT_CALL_TIMEOUT_MS = 5_000
const MIN_POST_CONSENT_TIMEOUT_MS = 1_000

export type AgentConsentOptions = {
  isAwaitingConsent?: () => boolean
  onConsentWait?: (listener: (waiting: boolean) => void) => () => void
}

type PendingEntry = {
  resolve(value: unknown): void
  reject(error: Error): void
  pauseOnConsent: boolean
  configuredTimeoutMs?: number
  remainingMs?: number
  armedAt?: number
  timeout?: ReturnType<typeof setTimeout>
  onTimeout?: () => void
}

let port: MessagePort | undefined
let awaitingConsent = false
let unsubscribeConsentWait: (() => void) | undefined
let requestId = 0
const pending = new Map<number, PendingEntry>()

/** Returns whether the connected engine page is currently waiting for a permission prompt answer. */
export const isAgentAwaitingConsent = () => awaitingConsent

/** Connects the engine to the app realm's bridge to the FKN page (agent-host.ts), ending every call left on the last one. */
export const connectAgent = (next: MessagePort, options?: AgentConsentOptions) => {
  unsubscribeConsentWait?.()
  unsubscribeConsentWait = undefined
  port?.close()
  for (const request of pending.values()) {
    clearTimeout(request.timeout)
    request.reject(new Error('yt-client agent: the bridge to the FKN page was replaced'))
  }
  pending.clear()
  awaitingConsent = Boolean(options?.isAwaitingConsent?.())
  next.addEventListener('message', (event) => {
    const message = event.data as AgentResponse
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    if (message.error !== undefined) request.reject(new Error(message.error))
    else request.resolve(message.result)
  })
  next.start()
  port = next
  if (options?.onConsentWait) {
    unsubscribeConsentWait = options.onConsentWait((waiting) => {
      awaitingConsent = waiting
      const now = Date.now()
      if (waiting) {
        for (const entry of pending.values()) {
          if (!entry.pauseOnConsent || entry.timeout === undefined || entry.remainingMs === undefined) continue
          clearTimeout(entry.timeout)
          entry.timeout = undefined
          const elapsed = entry.armedAt === undefined ? 0 : Math.max(0, now - entry.armedAt)
          entry.remainingMs = Math.max(MIN_POST_CONSENT_TIMEOUT_MS, entry.remainingMs - elapsed)
          entry.armedAt = undefined
        }
        return
      }
      for (const entry of pending.values()) {
        if (!entry.pauseOnConsent || entry.timeout !== undefined || entry.remainingMs === undefined || !entry.onTimeout) continue
        entry.armedAt = now
        entry.timeout = setTimeout(entry.onTimeout, entry.remainingMs)
      }
    })
  }
}

const notConnected = () => new Error('yt-client agent: the FKN page is not connected')

// a call with no deadline ends with its signal: the page's fetch is then aborted where it runs
const call = (
  target: MessagePort,
  method: AgentMethod,
  args: unknown[],
  { timeoutMs, signal, pauseOnConsent = false }: { timeoutMs?: number, signal?: AbortSignal, pauseOnConsent?: boolean } = {},
) =>
  new Promise<unknown>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    const id = ++requestId
    const entry: PendingEntry = {
      resolve: (value) => {
        settle()
        resolve(value)
      },
      reject: (error) => {
        settle()
        reject(error)
      },
      pauseOnConsent,
      configuredTimeoutMs: timeoutMs,
      remainingMs: timeoutMs,
    }
    const giveUp = (error: unknown) => {
      if (!pending.delete(id)) return
      target.postMessage({ type: 'cancel', id } satisfies AgentCancel)
      settle()
      reject(error)
    }
    const onAbort = () => giveUp(signal!.reason)
    signal?.addEventListener('abort', onAbort, { once: true })
    const settle = () => {
      clearTimeout(entry.timeout)
      entry.timeout = undefined
      signal?.removeEventListener('abort', onAbort)
    }
    if (timeoutMs !== undefined) {
      entry.onTimeout = () => giveUp(new Error(`yt-client agent: ${method} timed out after ${entry.configuredTimeoutMs ?? timeoutMs} ms`))
      if (!(pauseOnConsent && awaitingConsent)) {
        entry.armedAt = Date.now()
        entry.timeout = setTimeout(entry.onTimeout, timeoutMs)
      }
    }
    pending.set(id, entry)
    target.postMessage({ id, method, args })
  })

/** BotGuard's half in the FKN page, each call bounded by 5000 ms outside consent waits, or undefined when no bridge was connected. */
export const engineAgent = (): AgentApi | undefined => {
  const target = port
  if (!target) return undefined
  return Object.fromEntries(
    AGENT_METHODS.map((method) => [method, (...args: unknown[]) => call(target, method, args, { timeoutMs: AGENT_CALL_TIMEOUT_MS, pauseOnConsent: true })]),
  ) as AgentApi
}

/** A request through the FKN page's own fetch, on its jar. It has no deadline: `signal` ends it, in the page too. */
export const pageFetch = async (url: string, request: PageRequest, signal?: AbortSignal) => {
  if (!port) throw notConnected()
  return await call(port, 'fetch', [url, request], { signal }) as PageResponse
}

/** The FKN page's `document.cookie`, bounded by `timeoutMs`. */
export const pageCookie = async (timeoutMs = AGENT_CALL_TIMEOUT_MS) => {
  if (!port) throw notConnected()
  return await call(port, 'cookie', [], { timeoutMs }) as string
}

/** Tells the app realm the last mint's kind, the session's VM or the direct lane's state; nothing is sent with no bridge. */
export const reportEngine = (report: Omit<EngineReport, 'type'>) => {
  port?.postMessage({ type: 'report', ...report } satisfies EngineReport)
}
