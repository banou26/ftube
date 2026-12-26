import { expose } from 'osra'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { TransportResponse } from '../../../src/engine/protocol'
import { releaseWhenOver } from '../../../src/engine/platform'

type Extension = { fetch(url: string, init: { signal: AbortSignal }): Promise<ReadableStream<Uint8Array> | null> }

const extFetchState = vi.hoisted(() => ({
  extension: undefined as Extension | undefined,
  signals: [] as AbortSignal[],
}))

vi.mock('@fkn/lib', () => ({
  FORGEABLE_HEADERS: ['origin', 'referer', 'cookie'],
  extension: {
    fetch: async (url: string, init: { signal: AbortSignal }) => {
      extFetchState.signals.push(init.signal)
      if (!extFetchState.extension) return null
      const body = await extFetchState.extension.fetch(url, { signal: init.signal })
      return new Response(body, { status: 200 })
    },
    cookies: { get: async () => null },
    permissions: { request: async () => [] },
  },
  isBackgroundStopped: () => false,
  isExtensionExposed: () => true,
  promptInstall: async () => false,
  relayWorker: async () => {},
  cloud: { fetch: async () => new Response() },
  setMissingExtensionHandler: () => {},
}))

// a body that gives one chunk and then errors, as an upstream connection that drops mid-answer
const broken = () => {
  let pulls = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulls++ === 0) controller.enqueue(new TextEncoder().encode('partial'))
      else controller.error(new Error('upstream dropped'))
    },
  })
}

// the extension as @fkn/lib reaches it: osra over a port, a fetch that takes the request's signal and answers a body
const connect = async () => {
  const { port1, port2 } = new MessageChannel()
  void expose({
    fetch: async (url: string, _init: { signal: AbortSignal }) => {
      if (url === 'refused') throw new Error('extension refused the request')
      return url === 'broken' ? broken() : new Response(url === 'empty' ? null : `answer to ${url}`).body
    },
  } satisfies Extension, { transport: port1 })
  return expose<Extension>({}, { transport: port2 })
}

const answer = (body: ReadableStream<Uint8Array> | null): TransportResponse => ({ status: 200, statusText: 'OK', headers: [], body })

// node's own count: the build config's polyfills stand in for node:events and a bare `process`, not for globalThis.process
const events = (globalThis as unknown as { process: NodeJS.Process }).process.getBuiltinModule('node:events')

const listenersOf = (signals: AbortSignal[]) => signals.reduce((count, signal) => count + events.getEventListeners(signal, 'abort').length, 0)

describe('an extension fetch\'s signal', () => {
  it('keeps the listener osra adds until it aborts, one per request', async () => {
    const extension = await connect()
    const signals = await Promise.all(Array.from({ length: 20 }, async (_, index) => {
      const { signal } = new AbortController()
      await new Response(await extension.fetch(`r${index}`, { signal })).text()
      return signal
    }))
    expect(listenersOf(signals)).toBe(20)
  })

  it('is let go once each answer is read to its end, fails, is cancelled or has no body', async () => {
    const extension = await connect()
    const outcomes = ['read', 'cancelled', 'empty', 'broken', 'read'] as const
    const signals = await Promise.all(Array.from({ length: 20 }, async (_, index) => {
      const outcome = outcomes[index % outcomes.length]!
      const abort = new AbortController()
      const body = await extension.fetch(outcome === 'empty' || outcome === 'broken' ? outcome : `r${index}`, { signal: abort.signal })
      const response = releaseWhenOver(answer(body), () => abort.abort())
      if (outcome === 'read') expect(await new Response(response?.body).text()).toBe(`answer to r${index}`)
      if (outcome === 'cancelled') await response?.body?.cancel()
      if (outcome === 'broken') await expect(new Response(response?.body).text()).rejects.toThrow('upstream dropped')
      return abort.signal
    }))
    expect(listenersOf(signals)).toBe(0)
  })

  it('stays live while its answer is still being read, so a cancel still reaches the extension', async () => {
    let released = 0
    const response = releaseWhenOver(answer(new Response('abc').body), () => { released += 1 })
    const reader = response!.body!.getReader()
    expect((await reader.read()).done).toBe(false)
    expect(released).toBe(0)
    expect((await reader.read()).done).toBe(true)
    expect(released).toBe(1)
  })
})

describe('platform.extFetch signal release', () => {
  afterEach(() => {
    extFetchState.extension = undefined
    extFetchState.signals = []
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('lets each request\'s signal go once its answer is read, cancelled, empty, broken, or refused', async () => {
    vi.resetModules()
    vi.stubGlobal('Worker', class {
      postMessage() {}
      terminate() {}
    })
    vi.stubGlobal('fetch', async () => new Response('the code of the worker'))
    vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} })
    vi.stubGlobal('document', {
      createElement: () => {
        const listeners = new Map<string, () => void>()
        return { addEventListener: (type: string, listener: () => void) => listeners.set(type, listener), listeners }
      },
      body: { appendChild: (element: { listeners: Map<string, () => void> }) => element.listeners.get('load')?.() },
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    extFetchState.extension = await connect()
    const { startPlatform } = await import('../../../src/engine/platform')
    const { extFetch } = await startPlatform()

    const outcomes = ['read', 'cancelled', 'empty', 'broken', 'refused'] as const
    const results = await Promise.all(Array.from({ length: 20 }, async (_, id) => {
      const outcome = outcomes[id % outcomes.length]!
      const url = outcome === 'read' ? `r${id}` : outcome === 'cancelled' ? `c${id}` : outcome
      const reply = await extFetch(url, { method: 'GET' })
      if (outcome === 'refused') return reply
      if (outcome === 'cancelled') {
        await reply?.body?.cancel()
        return 'cancelled'
      }
      if (outcome === 'broken') {
        await expect(new Response(reply?.body).text()).rejects.toThrow('upstream dropped')
        return 'broken'
      }
      return await new Response(reply?.body).text()
    }))

    expect(results.filter((entry) => typeof entry === 'string' && entry.startsWith('answer to'))).toHaveLength(4)
    expect(results.filter((entry) => entry === '')).toHaveLength(4)
    expect(results.filter((entry) => entry === 'cancelled')).toHaveLength(4)
    expect(results.filter((entry) => entry === 'broken')).toHaveLength(4)
    expect(results.filter((entry) => entry === null)).toHaveLength(4)
    expect(extFetchState.signals).toHaveLength(20)
    expect(listenersOf(extFetchState.signals)).toBe(0)
    warn.mockRestore()
  })
})
