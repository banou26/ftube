import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const relayWorker = vi.fn<() => Promise<void>>()
const extensionFetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(null))
const getCookie = vi.fn(async (_details: { url: string, name: string }) => null)
const requestPermissions = vi.fn(async (_requests: unknown[]) => [{ allow: true }])
const isExtensionExposed = vi.fn(() => false)
const isBackgroundStopped = vi.fn((error: unknown) =>
  error instanceof Error && error.name === 'BackgroundStoppedError')

vi.mock('@fkn/lib', () => ({
  FORGEABLE_HEADERS: ['origin', 'referer', 'cookie'],
  extension: { fetch: extensionFetch, cookies: { get: getCookie }, permissions: { request: requestPermissions } },
  isBackgroundStopped,
  isExtensionExposed,
  promptInstall: async () => false,
  relayWorker,
  setMissingExtensionHandler: () => {},
}))

// the broker iframe loads as soon as it is appended, and the egress worker is inert
const installWindow = () => {
  vi.stubGlobal('Worker', class {
    postMessage() {}
    terminate() {}
  })
  vi.stubGlobal('window', { addEventListener: () => {} })
  vi.stubGlobal('document', {
    createElement: () => {
      const listeners = new Map<string, () => void>()
      return { addEventListener: (type: string, listener: () => void) => listeners.set(type, listener), listeners }
    },
    body: { appendChild: (element: { listeners: Map<string, () => void> }) => element.listeners.get('load')?.() },
  })
}

describe('starting the platform', () => {
  beforeEach(() => {
    vi.resetModules()
    relayWorker.mockReset()
    isExtensionExposed.mockReset().mockReturnValue(false)
    extensionFetch.mockReset().mockImplementation(async () => new Response(null))
    installWindow()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // @fkn/lib 0.9.13 made relayWorker async, and it rejects when the realm has no FKN transport; the real lib rejects again on a retry, so this pins only that the failure is not memoized
  it('fails the start when the worker cannot be relayed, without memoizing the failure', async () => {
    relayWorker.mockRejectedValue(new Error('FKN @fkn/lib: relayWorker found no FKN transport in this realm'))
    const { startPlatform } = await import('../../../src/engine/platform')
    await expect(startPlatform()).rejects.toThrow(/no FKN transport/)
    await expect(startPlatform()).rejects.toThrow(/no FKN transport/)
    expect(relayWorker).toHaveBeenCalledTimes(2)
  })

  it('starts once the worker is relayed', async () => {
    relayWorker.mockResolvedValue(undefined)
    const { startPlatform } = await import('../../../src/engine/platform')
    const platform = await startPlatform()
    expect(Object.keys(platform).sort()).toEqual(['abortEgress', 'browserSession', 'extFetch', 'openEgressPort', 'openExtFetchPort', 'promptInstall'])
    expect(relayWorker).toHaveBeenCalledTimes(1)
  })

  // the history import's only way to the browser's YouTube session, and every call goes to the extension, never to the cloud
  it('binds the browser session calls to the extension', async () => {
    relayWorker.mockResolvedValue(undefined)
    const { startPlatform } = await import('../../../src/engine/platform')
    const { browserSession } = await startPlatform()
    await browserSession.requestNetwork(['www.youtube.com'], 'reason')
    expect(requestPermissions).toHaveBeenCalledWith([{ category: 'network', hosts: ['www.youtube.com'], reason: 'reason' }])
    await browserSession.cookie({ url: 'https://www.youtube.com', name: 'SAPISID' })
    expect(getCookie).toHaveBeenCalledWith({ url: 'https://www.youtube.com', name: 'SAPISID' })
    const init: RequestInit = { method: 'POST', credentials: 'include' }
    await browserSession.fetch('https://www.youtube.com/youtubei/v1/browse', init)
    expect(extensionFetch).toHaveBeenCalledWith('https://www.youtube.com/youtubei/v1/browse', init)
  })

  it('skips mounting a duplicate broker iframe when running framed inside a sandbox shell', async () => {
    relayWorker.mockResolvedValue(undefined)
    const createElement = vi.fn()
    const appendChild = vi.fn()
    const selfWindow: Record<string, unknown> = { addEventListener: () => {} }
    selfWindow.parent = { framed: true }
    vi.stubGlobal('window', selfWindow)
    vi.stubGlobal('document', { createElement, body: { appendChild } })

    const { startPlatform } = await import('../../../src/engine/platform')
    await startPlatform()
    expect(createElement).not.toHaveBeenCalled()
    expect(appendChild).not.toHaveBeenCalled()
    expect(relayWorker).toHaveBeenCalledTimes(1)
  })

  it('keeps the egress worker alive across persisted pagehide transitions', async () => {
    relayWorker.mockResolvedValue(undefined)
    const terminate = vi.fn()
    vi.stubGlobal('Worker', class {
      postMessage() {}
      terminate = terminate
    })
    const listeners = new Map<string, Set<(event: { persisted?: boolean }) => void>>()
    const emitPagehide = (persisted: boolean) => {
      for (const listener of Array.from(listeners.get('pagehide') ?? [])) listener({ persisted })
    }
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: (event: { persisted?: boolean }) => void) => {
        let set = listeners.get(type)
        if (!set) {
          set = new Set()
          listeners.set(type, set)
        }
        set.add(listener)
      },
      removeEventListener: (type: string, listener: (event: { persisted?: boolean }) => void) => {
        listeners.get(type)?.delete(listener)
      },
    })

    const { startPlatform } = await import('../../../src/engine/platform')
    await startPlatform()

    emitPagehide(true)
    expect(terminate).not.toHaveBeenCalled()

    emitPagehide(false)
    expect(terminate).toHaveBeenCalledTimes(1)
  })

  it('retries a SABR videoplayback POST once through the extension when the service worker stopped mid-call', async () => {
    isExtensionExposed.mockReturnValue(true)
    relayWorker.mockResolvedValue(undefined)
    extensionFetch
      .mockRejectedValueOnce(Object.assign(new Error('stopped'), { name: 'BackgroundStoppedError' }))
      .mockResolvedValueOnce(new Response('ok-after-wake', { status: 200 }))

    const { startPlatform } = await import('../../../src/engine/platform')
    const { openExtFetchPort } = await startPlatform()
    const port = openExtFetchPort()
    const reply = await new Promise<{ response?: { status: number, body: ReadableStream<Uint8Array> | null } | null, error?: string }>((resolve) => {
      port.addEventListener('message', (event: MessageEvent) => resolve(event.data), { once: true })
      port.start()
      port.postMessage({ type: 'fetch', id: 1, url: 'https://rr1---sn-test.googlevideo.com/videoplayback?rn=1', options: { method: 'POST' } })
    })
    expect(reply.error).toBeUndefined()
    expect(reply.response?.status).toBe(200)
    expect(await new Response(reply.response?.body).text()).toBe('ok-after-wake')
    expect(extensionFetch).toHaveBeenCalledTimes(2)
    port.close()
  })

  it('caps BackgroundStoppedError retries at one attempt and never retries non-SABR POSTs', async () => {
    isExtensionExposed.mockReturnValue(true)
    relayWorker.mockResolvedValue(undefined)
    const stoppedError = () => Object.assign(new Error('stopped'), { name: 'BackgroundStoppedError' })
    const sendPortFetch = (port: MessagePort, id: number, url: string, method: string) =>
      new Promise<{ response?: { status: number } | null, error?: string }>((resolve) => {
        port.addEventListener('message', (event: MessageEvent) => resolve(event.data), { once: true })
        port.postMessage({ type: 'fetch', id, url, options: { method } })
      })

    const { startPlatform } = await import('../../../src/engine/platform')
    const { openExtFetchPort } = await startPlatform()
    const port = openExtFetchPort()
    port.start()

    extensionFetch.mockRejectedValueOnce(stoppedError()).mockRejectedValueOnce(stoppedError())
    const twiceStopped = await sendPortFetch(port, 1, 'https://rr1---sn-test.googlevideo.com/videoplayback?rn=1', 'POST')
    expect(twiceStopped).toEqual({ id: 1, response: null })
    expect(extensionFetch).toHaveBeenCalledTimes(2)

    extensionFetch.mockClear()
    extensionFetch.mockRejectedValueOnce(stoppedError())
    const nonSabrPost = await sendPortFetch(port, 2, 'https://www.youtube.com/youtubei/v1/like/like', 'POST')
    expect(nonSabrPost).toEqual({ id: 2, response: null })
    expect(extensionFetch).toHaveBeenCalledTimes(1)
    port.close()
  })

  it('starts immediately when the extension is exposed and spawns the egress worker lazily on tunnel fallback', async () => {
    isExtensionExposed.mockReturnValue(true)
    relayWorker.mockResolvedValue(undefined)
    let workerConstructions = 0
    vi.stubGlobal('Worker', class {
      constructor() { workerConstructions += 1 }
      postMessage() {}
      terminate() {}
    })
    extensionFetch
      .mockResolvedValueOnce(new Response('ext-ok', { status: 200 }))
      .mockRejectedValueOnce(new Error('ext failed'))
    let triggerBrokerLoad!: () => void
    vi.stubGlobal('document', {
      createElement: () => {
        const listeners = new Map<string, () => void>()
        return { addEventListener: (type: string, listener: () => void) => listeners.set(type, listener), listeners }
      },
      body: {
        appendChild: (element: { listeners: Map<string, () => void> }) => {
          triggerBrokerLoad = () => element.listeners.get('load')?.()
        },
      },
    })

    const { startPlatform } = await import('../../../src/engine/platform')
    const platform = await startPlatform()
    expect(workerConstructions).toBe(0)
    expect(relayWorker).not.toHaveBeenCalled()

    const port = platform.openExtFetchPort()
    const reply = await new Promise<{ response?: { status: number, body: ReadableStream<Uint8Array> | null } | null }>((resolve) => {
      port.addEventListener('message', (event: MessageEvent) => resolve(event.data), { once: true })
      port.start()
      port.postMessage({ type: 'fetch', id: 1, url: 'https://www.youtube.com/watch?v=1', options: { method: 'GET' } })
    })
    expect(reply.response?.status).toBe(200)
    expect(await new Response(reply.response?.body).text()).toBe('ext-ok')

    triggerBrokerLoad()
    await Promise.resolve()
    expect(workerConstructions).toBe(0)
    expect(relayWorker).not.toHaveBeenCalled()

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fallbackReply = await new Promise<{ response?: unknown, error?: string }>((resolve) => {
      port.addEventListener('message', (event: MessageEvent) => resolve(event.data), { once: true })
      port.postMessage({ type: 'fetch', id: 2, url: 'https://www.youtube.com/watch?v=2', options: { method: 'GET' } })
    })
    expect(fallbackReply).toEqual({ id: 2, response: null })
    expect(workerConstructions).toBe(1)
    expect(relayWorker).toHaveBeenCalledTimes(1)
    warn.mockRestore()
    port.close()
  })

  it('skips delayed relayWorker registration if pagehide aborts before the broker finishes loading', async () => {
    isExtensionExposed.mockReturnValue(true)
    relayWorker.mockResolvedValue(undefined)
    let triggerBrokerLoad!: () => void
    vi.stubGlobal('document', {
      createElement: () => {
        const listeners = new Map<string, () => void>()
        return { addEventListener: (type: string, listener: () => void) => listeners.set(type, listener), listeners }
      },
      body: {
        appendChild: (element: { listeners: Map<string, () => void> }) => {
          triggerBrokerLoad = () => element.listeners.get('load')?.()
        },
      },
    })
    const pageListeners = new Map<string, Set<(event: { persisted?: boolean }) => void>>()
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: (event: { persisted?: boolean }) => void) => {
        const set = pageListeners.get(type) ?? new Set()
        set.add(listener)
        pageListeners.set(type, set)
      },
      removeEventListener: (type: string, listener: (event: { persisted?: boolean }) => void) => {
        pageListeners.get(type)?.delete(listener)
      },
    })

    const { startPlatform } = await import('../../../src/engine/platform')
    await startPlatform()
    for (const listener of Array.from(pageListeners.get('pagehide') ?? [])) listener({ persisted: false })
    triggerBrokerLoad()
    await Promise.resolve()
    expect(relayWorker).not.toHaveBeenCalled()
  })

  it('waits for relayReady on tunnel fallback and surfaces broker load failures cleanly', async () => {
    isExtensionExposed.mockReturnValue(true)
    relayWorker.mockResolvedValue(undefined)
    extensionFetch.mockRejectedValueOnce(new Error('ext failed'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let failBrokerLoad!: () => void
    vi.stubGlobal('document', {
      createElement: () => {
        const listeners = new Map<string, () => void>()
        return { addEventListener: (type: string, listener: () => void) => listeners.set(type, listener), listeners }
      },
      body: {
        appendChild: (element: { listeners: Map<string, () => void> }) => {
          failBrokerLoad = () => element.listeners.get('error')?.()
        },
      },
    })

    const { startPlatform } = await import('../../../src/engine/platform')
    const platform = await startPlatform()
    const port = platform.openExtFetchPort()
    const replyPromise = new Promise<{ response?: unknown, error?: string }>((resolve) => {
      port.addEventListener('message', (event: MessageEvent) => resolve(event.data), { once: true })
      port.start()
      port.postMessage({ type: 'fetch', id: 1, url: 'https://www.youtube.com/watch?v=1', options: { method: 'GET' } })
    })

    failBrokerLoad()
    const reply = await replyPromise
    expect(reply.response).toBeUndefined()
    expect(reply.error).toContain('broker failed to load')
    port.close()
    warn.mockRestore()
  })

  it('resolves startPlatform as soon as late extension exposure arrives before the broker finishes loading', async () => {
    let exposed = false
    isExtensionExposed.mockImplementation(() => exposed)
    relayWorker.mockResolvedValue(undefined)
    let triggerBrokerLoad!: () => void
    const docListeners = new Map<string, Set<() => void>>()
    let observedCallback: (() => void) | undefined
    vi.stubGlobal('MutationObserver', class {
      constructor(callback: () => void) {
        observedCallback = callback
      }
      observe() {}
      disconnect() { observedCallback = undefined }
    })
    vi.stubGlobal('document', {
      documentElement: {},
      addEventListener: (type: string, listener: () => void) => {
        const set = docListeners.get(type) ?? new Set()
        set.add(listener)
        docListeners.set(type, set)
      },
      removeEventListener: (type: string, listener: () => void) => {
        docListeners.get(type)?.delete(listener)
      },
      createElement: () => {
        const listeners = new Map<string, () => void>()
        return { addEventListener: (type: string, listener: () => void) => listeners.set(type, listener), listeners }
      },
      body: {
        appendChild: (element: { listeners: Map<string, () => void> }) => {
          triggerBrokerLoad = () => element.listeners.get('load')?.()
        },
      },
    })

    const { armEarlyWatchPrefetch, startPlatform } = await import('../../../src/engine/platform')
    armEarlyWatchPrefetch('01HtjRF8I7E')
    let started = false
    const startPromise = startPlatform().then((api) => {
      started = true
      return api
    })

    await vi.waitFor(() => expect(docListeners.get('FKN_WEB_EXTENSION_MAIN_WORLD_CONTENT_SCRIPT_ENABLED_EVENT_KEY')?.size).toBe(1))
    expect(started).toBe(false)
    expect(extensionFetch).not.toHaveBeenCalled()

    exposed = true
    for (const listener of docListeners.get('FKN_WEB_EXTENSION_MAIN_WORLD_CONTENT_SCRIPT_ENABLED_EVENT_KEY') ?? []) listener()
    const platform = await startPromise
    expect(started).toBe(true)
    expect(relayWorker).not.toHaveBeenCalled()
    expect(observedCallback).toBeUndefined()
    expect(docListeners.get('FKN_WEB_EXTENSION_MAIN_WORLD_CONTENT_SCRIPT_ENABLED_EVENT_KEY')?.size).toBe(0)
    expect(extensionFetch).toHaveBeenCalledTimes(1)
    expect(extensionFetch.mock.calls[0]![0]).toBe('https://www.youtube.com/watch?v=01HtjRF8I7E&app=desktop')

    const port = platform.openExtFetchPort()
    const matchReply = await new Promise<{ response?: { status: number, body: ReadableStream<Uint8Array> | null } | null }>((resolve) => {
      port.addEventListener('message', (event: MessageEvent) => resolve(event.data), { once: true })
      port.start()
      port.postMessage({ type: 'fetch', id: 1, url: 'https://www.youtube.com/watch?v=01HtjRF8I7E&app=desktop', options: { method: 'GET' } })
    })
    expect(matchReply.response?.status).toBe(200)
    expect(extensionFetch).toHaveBeenCalledTimes(1)
    port.close()

    triggerBrokerLoad()
    await Promise.resolve()
    expect(relayWorker).not.toHaveBeenCalled()
  })

  it('skips consuming armed watch prefetch on visitor-header or non-GET requests and forwards abort', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    isExtensionExposed.mockReturnValue(true)
    relayWorker.mockResolvedValue(undefined)
    let prefetchSignal!: AbortSignal
    extensionFetch
      .mockImplementationOnce((_url: string, init: RequestInit) => {
        prefetchSignal = init.signal!
        return new Promise((_resolve, reject) => {
          prefetchSignal.addEventListener('abort', () => reject(prefetchSignal.reason), { once: true })
        })
      })
      .mockImplementation(async () => new Response('fresh', { status: 200 }))

    const { armEarlyWatchPrefetch, startPlatform } = await import('../../../src/engine/platform')
    armEarlyWatchPrefetch('01HtjRF8I7E')
    const platform = await startPlatform()
    expect(extensionFetch).toHaveBeenCalledTimes(1)

    const port = platform.openExtFetchPort()
    port.start()
    const sendPortFetch = (id: number, url: string, options: { method: string, headers?: Record<string, string> }) =>
      new Promise<{ response?: { status: number, body: ReadableStream<Uint8Array> | null } | null, error?: string }>((resolve) => {
        port.addEventListener('message', (event: MessageEvent) => {
          if (event.data?.id === id) resolve(event.data)
        })
        port.postMessage({ type: 'fetch', id, url, options })
      })

    const withVisitor = await sendPortFetch(1, 'https://www.youtube.com/watch?v=01HtjRF8I7E&app=desktop', {
      method: 'GET',
      headers: { 'x-goog-visitor-id': 'VISITOR' },
    })
    expect(withVisitor.response?.status).toBe(200)
    expect(extensionFetch).toHaveBeenCalledTimes(2)
    expect(prefetchSignal.aborted).toBe(false)

    const cancelPromise = sendPortFetch(2, 'https://www.youtube.com/watch?v=01HtjRF8I7E&app=desktop', { method: 'GET' })
    port.postMessage({ type: 'cancel', id: 2 })
    const cancelled = await cancelPromise
    expect(cancelled.error).toBeDefined()
    expect(prefetchSignal.aborted).toBe(true)

    armEarlyWatchPrefetch('dQw4w9WgXcQ')
    expect(extensionFetch).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(15_000)
    const afterExpiry = await sendPortFetch(3, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&app=desktop', { method: 'GET' })
    expect(afterExpiry.response?.status).toBe(200)
    expect(extensionFetch).toHaveBeenCalledTimes(4)

    port.close()
    vi.useRealTimers()
  })

  it('aborts the consumed earlyWatch signal once its response body finishes or is cancelled', async () => {
    isExtensionExposed.mockReturnValue(true)
    relayWorker.mockResolvedValue(undefined)
    const signals: AbortSignal[] = []
    const controllers: ReadableStreamDefaultController<Uint8Array>[] = []
    extensionFetch.mockImplementation(async (_url: string, init: RequestInit) => {
      signals.push(init.signal!)
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          controllers.push(controller)
          controller.enqueue(new TextEncoder().encode('watch-body'))
        },
      }), { status: 200 })
    })

    const { armEarlyWatchPrefetch, startPlatform } = await import('../../../src/engine/platform')
    armEarlyWatchPrefetch('01HtjRF8I7E')
    const platform = await startPlatform()
    const port = platform.openExtFetchPort()
    port.start()
    const sendPortFetch = (id: number, url: string) =>
      new Promise<{ response?: { status: number, body: ReadableStream<Uint8Array> | null } | null }>((resolve) => {
        port.addEventListener('message', (event: MessageEvent) => {
          if (event.data?.id === id) resolve(event.data)
        })
        port.postMessage({ type: 'fetch', id, url, options: { method: 'GET' } })
      })

    const eofReply = await sendPortFetch(1, 'https://www.youtube.com/watch?v=01HtjRF8I7E&app=desktop')
    expect(signals[0]!.aborted).toBe(false)
    controllers[0]!.close()
    expect(await new Response(eofReply.response?.body).text()).toBe('watch-body')
    await vi.waitFor(() => expect(signals[0]!.aborted).toBe(true))

    armEarlyWatchPrefetch('dQw4w9WgXcQ')
    const cancelReply = await sendPortFetch(2, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&app=desktop')
    expect(signals[1]!.aborted).toBe(false)
    await cancelReply.response?.body?.cancel()
    await vi.waitFor(() => expect(signals[1]!.aborted).toBe(true))
    port.close()
  })

  it('clears armed earlyWatch prefetch on pagehide and abortEgress, and runs late exposure after relay or relay-error wins', async () => {
    let exposed = false
    isExtensionExposed.mockImplementation(() => exposed)
    const signals: AbortSignal[] = []
    extensionFetch.mockImplementation(async (_url: string, init: RequestInit) => {
      signals.push(init.signal!)
      return new Response('watch-late', { status: 200 })
    })

    let brokerTrigger!: () => void
    const docListeners = new Map<string, Set<() => void>>()
    const pageListeners = new Map<string, Set<(event: { persisted?: boolean }) => void>>()
    vi.stubGlobal('MutationObserver', class {
      observe() {}
      disconnect() {}
    })
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: (event: { persisted?: boolean }) => void) => {
        const set = pageListeners.get(type) ?? new Set()
        set.add(listener)
        pageListeners.set(type, set)
      },
      removeEventListener: (type: string, listener: (event: { persisted?: boolean }) => void) => {
        pageListeners.get(type)?.delete(listener)
      },
    })
    vi.stubGlobal('document', {
      documentElement: {},
      addEventListener: (type: string, listener: () => void) => {
        const set = docListeners.get(type) ?? new Set()
        set.add(listener)
        docListeners.set(type, set)
      },
      removeEventListener: (type: string, listener: () => void) => {
        docListeners.get(type)?.delete(listener)
      },
      createElement: () => {
        const listeners = new Map<string, () => void>()
        return { addEventListener: (type: string, listener: () => void) => listeners.set(type, listener), listeners }
      },
      body: {
        appendChild: (element: { listeners: Map<string, () => void> }) => {
          brokerTrigger = () => element.listeners.get('load')?.()
        },
      },
    })

    relayWorker.mockResolvedValue(undefined)
    const mod1 = await import('../../../src/engine/platform')
    mod1.armEarlyWatchPrefetch('relay-wins')
    const platform1Promise = mod1.startPlatform()
    brokerTrigger()
    const platform1 = await platform1Promise
    expect(extensionFetch).not.toHaveBeenCalled()

    // Late exposure after relay won still starts the armed prefetch.
    exposed = true
    for (const listener of docListeners.get('FKN_WEB_EXTENSION_MAIN_WORLD_CONTENT_SCRIPT_ENABLED_EVENT_KEY') ?? []) listener()
    await vi.waitFor(() => expect(extensionFetch).toHaveBeenCalledTimes(1))
    expect(signals[0]!.aborted).toBe(false)

    // abortEgress aborts active prefetch and clears any pending armed URL.
    mod1.abortPlatformEgress()
    await vi.waitFor(() => expect(signals[0]!.aborted).toBe(true))
    mod1.armEarlyWatchPrefetch('after-abort')
    for (const listener of pageListeners.get('pagehide') ?? []) listener({ persisted: false })
    expect(extensionFetch).toHaveBeenCalledTimes(2)
    expect(signals[1]!.aborted).toBe(true)
    void platform1

    // Fresh module: relay-error succeeds when extension exposes first or at error time.
    vi.resetModules()
    extensionFetch.mockClear()
    exposed = false
    docListeners.clear()
    pageListeners.clear()
    vi.stubGlobal('document', {
      documentElement: {},
      addEventListener: (type: string, listener: () => void) => {
        const set = docListeners.get(type) ?? new Set()
        set.add(listener)
        docListeners.set(type, set)
      },
      removeEventListener: (type: string, listener: () => void) => {
        docListeners.get(type)?.delete(listener)
      },
      createElement: () => {
        const listeners = new Map<string, () => void>()
        return { addEventListener: (type: string, listener: () => void) => listeners.set(type, listener), listeners }
      },
      body: {
        appendChild: (element: { listeners: Map<string, () => void> }) => {
          brokerTrigger = () => element.listeners.get('error')?.()
        },
      },
    })
    relayWorker.mockRejectedValue(new Error('broker load error'))
    const mod2 = await import('../../../src/engine/platform')
    mod2.armEarlyWatchPrefetch('relay-err-ext')
    const platform2Promise = mod2.startPlatform()
    exposed = true
    brokerTrigger()
    await platform2Promise
    expect(extensionFetch).toHaveBeenCalledTimes(1)
    expect(extensionFetch.mock.calls[0]![0]).toBe('https://www.youtube.com/watch?v=relay-err-ext&app=desktop')
  })

  it('clears armed earlyWatch prefetch before tunnel fallback when /watch arrives prior to late exposure', async () => {
    let exposed = false
    isExtensionExposed.mockImplementation(() => exposed)
    extensionFetch.mockImplementation(async () => new Response('unexpected', { status: 200 }))

    let brokerTrigger!: () => void
    const docListeners = new Map<string, Set<() => void>>()
    vi.stubGlobal('MutationObserver', class {
      observe() {}
      disconnect() {}
    })
    vi.stubGlobal('document', {
      documentElement: {},
      addEventListener: (type: string, listener: () => void) => {
        const set = docListeners.get(type) ?? new Set()
        set.add(listener)
        docListeners.set(type, set)
      },
      removeEventListener: (type: string, listener: () => void) => {
        docListeners.get(type)?.delete(listener)
      },
      createElement: () => {
        const listeners = new Map<string, () => void>()
        return { addEventListener: (type: string, listener: () => void) => listeners.set(type, listener), listeners }
      },
      body: {
        appendChild: (element: { listeners: Map<string, () => void> }) => {
          brokerTrigger = () => element.listeners.get('load')?.()
        },
      },
    })

    relayWorker.mockResolvedValue(undefined)
    const { armEarlyWatchPrefetch, startPlatform } = await import('../../../src/engine/platform')
    armEarlyWatchPrefetch('tunnel-first')
    const startPromise = startPlatform()
    brokerTrigger()
    const platform = await startPromise

    const port = platform.openExtFetchPort()
    const tunnelReply = await new Promise<{ response?: unknown, error?: string }>((resolve) => {
      port.addEventListener('message', (event: MessageEvent) => resolve(event.data), { once: true })
      port.start()
      port.postMessage({
        type: 'fetch',
        id: 1,
        url: 'https://www.youtube.com/watch?v=tunnel-first&app=desktop',
        options: { method: 'GET' },
      })
    })
    expect(tunnelReply).toEqual({ id: 1, response: null })

    // Exposure arrives afterwards: late watcher was stopped, so no duplicate /watch prefetch fires.
    exposed = true
    for (const listener of docListeners.get('FKN_WEB_EXTENSION_MAIN_WORLD_CONTENT_SCRIPT_ENABLED_EVENT_KEY') ?? []) listener()
    await Promise.resolve()
    await Promise.resolve()
    expect(extensionFetch).not.toHaveBeenCalled()
    port.close()
  })
})
