import type { AgentApi, AgentCancel, AgentControl, AgentRequest, AgentResponse, PageRequest, PageResponse } from './agent-protocol'

import { BG } from 'bgutils-js'
import type { WebPoSignalOutput } from 'bgutils-js'

import { AGENT_INSTALL, isAgentMethod } from './agent-protocol'

/** The page as the agent needs it: where the app's message arrives, and the global the interpreter defines. */
export type AgentScope = {
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void
}

export type AgentOptions = {
  scope: AgentScope
  /** The only origin a port is taken from: the app's, which the page sees as `event.origin`. */
  appOrigin: string
  /** Runs an inline script in the page and answers how to remove it. */
  runScript: (source: string) => () => void
  /** The page's own fetch, which sends its jar's cookies. */
  fetch: typeof globalThis.fetch
  /** The page's `document.cookie`. */
  readCookie: () => string
}

const AGENT_MARK = '__ytClientAgent'

type Session = {
  client: InstanceType<typeof BG.BotGuardClient>
  signals: WebPoSignalOutput
  minter?: InstanceType<typeof BG.WebPoMinter>
  removeScript(): void
}

/**
 * Installs the agent in a page: BotGuard's VM half, the page's own fetch and its cookies, answered as
 * `AgentApi` on one port taken from the app's origin. Idempotent, since the page's `document` event
 * can fire twice for one document: a second call answers 'already' and adds nothing. A new port
 * replaces the previous one, aborts its fetches and shuts down every session made through it.
 */
export const installAgent = ({ scope, appOrigin, runScript, fetch, readCookie }: AgentOptions): 'installed' | 'already' => {
  const global = scope as unknown as Record<string, unknown>
  if (global[AGENT_MARK]) return 'already'
  // not enumerable, so the page's own listing of its window shows nothing of ours
  Object.defineProperty(global, AGENT_MARK, { value: true })

  const sessions = new Map<number, Session>()
  const fetches = new Map<number, AbortController>()
  let lastSession = 0
  let port: MessagePort | undefined

  const sessionOf = (id: number) => {
    const session = sessions.get(id)
    if (!session) throw new Error(`yt-client agent: no session ${id}`)
    return session
  }

  const pageFetch = async (url: string, { method, headers = {}, body }: PageRequest, signal?: AbortSignal): Promise<PageResponse> => {
    // the jar's own cookies go with credentials, so a cookie header the caller built from them is dropped
    const sent = Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== 'cookie'))
    const response = await fetch(url, { method, headers: sent, body, credentials: 'include', redirect: 'follow', signal })
    return { status: response.status, statusText: response.statusText, headers: [...response.headers], body: await response.arrayBuffer() }
  }

  const methods: AgentApi = {
    create: async ({ interpreter, program, globalName, config }) => {
      global.yt = { config_: config }
      const removeScript = runScript(interpreter)
      if (!(globalName in global)) {
        removeScript()
        throw new Error(`the interpreter did not define ${globalName} (script evaluated but its global is absent)`)
      }
      const client = await BG.BotGuardClient.create({ globalObj: global, globalName, program }).catch((error: unknown) => {
        removeScript()
        throw error
      })
      const id = ++lastSession
      sessions.set(id, { client, signals: [], removeScript })
      return id
    },
    snapshot: async (id) => {
      const session = sessionOf(id)
      return session.client.snapshot({ webPoSignalOutput: session.signals })
    },
    minter: async (id, token) => {
      const session = sessionOf(id)
      session.minter = await BG.WebPoMinter.create(token, session.signals)
    },
    mint: async (id, identifier) => {
      const { minter } = sessionOf(id)
      if (!minter) throw new Error(`yt-client agent: session ${id} has no minter yet`)
      return minter.mintAsWebsafeString(identifier)
    },
    shutdown: async (id) => {
      const session = sessions.get(id)
      if (!session) return
      sessions.delete(id)
      session.removeScript()
      await session.client.shutdown().catch(() => {})
    },
    decipher: async (script) => {
      const slot = `__ftubeDecipher_${++lastSession}_${crypto.randomUUID().replace(/-/g, '')}`
      const wrapped = `(() => {
  try {
    const value = (function () {\n${script}\n})();
    globalThis[${JSON.stringify(slot)}] = { ok: true, value };
  } catch (error) {
    globalThis[${JSON.stringify(slot)}] = { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
})();`
      const removeScript = runScript(wrapped)
      const shared = globalThis as Record<string, unknown>
      try {
        const result = (global[slot] ?? shared[slot]) as { ok: true, value: unknown } | { ok: false, error: string } | undefined
        if (!result) throw new Error('yt-client agent: decipher script did not run')
        if (!result.ok) throw new Error(result.error)
        return result.value
      } finally {
        delete global[slot]
        delete shared[slot]
        removeScript()
      }
    },
    fetch: (url, request) => pageFetch(url, request),
    cookie: async () => readCookie(),
  }

  const run = (request: AgentRequest) => {
    if (request.method !== 'fetch') return (methods[request.method] as (...args: unknown[]) => Promise<unknown>)(...request.args)
    const abort = new AbortController()
    fetches.set(request.id, abort)
    return pageFetch(...request.args, abort.signal).finally(() => fetches.delete(request.id))
  }

  const answer = async (target: MessagePort, request: AgentRequest | AgentControl | AgentCancel) => {
    if ('type' in request) {
      if (request.type === 'ping') target.postMessage({ type: 'pong' } satisfies AgentControl)
      if (request.type === 'cancel') fetches.get(request.id)?.abort()
      return
    }
    if (typeof request.id !== 'number') return
    if (!isAgentMethod(request.method)) {
      target.postMessage({ id: request.id, error: `yt-client agent: unknown method "${String(request.method)}"` } satisfies AgentResponse)
      return
    }
    try {
      const result = await run(request)
      const body = result && typeof result === 'object' && 'body' in result
        ? (result as { body?: unknown }).body
        : undefined
      if (body instanceof ArrayBuffer) target.postMessage({ id: request.id, result } satisfies AgentResponse, [body])
      else target.postMessage({ id: request.id, result } satisfies AgentResponse)
    } catch (error) {
      target.postMessage({ id: request.id, error: error instanceof Error ? error.message : String(error) } satisfies AgentResponse)
    }
  }

  const take = (next: MessagePort) => {
    port?.close()
    for (const abort of fetches.values()) abort.abort()
    for (const id of sessions.keys()) void methods.shutdown(id)
    port = next
    next.addEventListener('message', (event) => {
      if (event.data && typeof event.data === 'object') void answer(next, event.data as AgentRequest | AgentControl | AgentCancel)
    })
    next.start()
    next.postMessage({ type: 'ready' } satisfies AgentControl)
  }

  scope.addEventListener('message', (event) => {
    if (event.origin !== appOrigin) return
    if ((event.data as { type?: unknown } | null)?.type !== AGENT_INSTALL) return
    const [next, ...extra] = event.ports
    if (!next || extra.length) return
    take(next)
  })
  return 'installed'
}

/** The page's own binding, which the IIFE bundle exposes as `YtClientAgent.install`. */
export const install = (appOrigin: string) => installAgent({
  scope: window,
  appOrigin,
  runScript: (source) => {
    const element = document.createElement('script')
    element.textContent = source
    document.head.appendChild(element)
    return () => element.remove()
  },
  fetch: (input, init) => fetch(input, init),
  readCookie: () => document.cookie,
})
