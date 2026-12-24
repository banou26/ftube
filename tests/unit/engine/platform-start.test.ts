import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const relayWorker = vi.fn<() => Promise<void>>()
const extensionFetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(null))
const getCookie = vi.fn(async (_details: { url: string, name: string }) => null)
const requestPermissions = vi.fn(async (_requests: unknown[]) => [{ allow: true }])
const isExtensionExposed = vi.fn(() => false)
const readExtensionHandshake = vi.fn<() => { status: 'absent' | 'outdated' | 'ok', abi?: number, required?: number }>(() => ({ status: 'absent' }))
const isBackgroundStopped = vi.fn((error: unknown) =>
  error instanceof Error && error.name === 'BackgroundStoppedError')

vi.mock('@fkn/lib', () => ({
  FORGEABLE_HEADERS: ['origin', 'referer', 'cookie'],
  cloud: { fetch: vi.fn() },
  extension: { fetch: extensionFetch, cookies: { get: getCookie }, permissions: { request: requestPermissions } },
  isBackgroundStopped,
  isExtensionExposed,
  readExtensionHandshake,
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
    readExtensionHandshake.mockReset().mockReturnValue({ status: 'absent' })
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
    expect(Object.keys(platform).sort()).toEqual(['abortEgress', 'browserSession', 'extFetch', 'openEgressPort', 'promptInstall', 'relayFetch'])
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

  it("goes on after 15 s where FKN's page is late, and keeps its frame, since @fkn/lib reaches no other", async () => {
    vi.useFakeTimers()
    relayWorker.mockResolvedValue(undefined)
    const frames: object[] = []
    vi.stubGlobal('document', {
      createElement: () => {
        const frame = { addEventListener: () => {}, remove: () => { frames.splice(frames.indexOf(frame), 1) } }
        return frame
      },
      querySelector: () => frames[0] ?? null,
      body: { appendChild: (frame: object) => { frames.push(frame) } },
    })
    const { startPlatform } = await import('../../../src/engine/platform')
    const started = startPlatform()
    await vi.advanceTimersByTimeAsync(14_999)
    expect(relayWorker).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await started
    expect(relayWorker).toHaveBeenCalledOnce()
    expect(frames).toHaveLength(1)
    vi.useRealTimers()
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
    const { extFetch } = await startPlatform()
    const reply = await extFetch('https://rr1---sn-test.googlevideo.com/videoplayback?rn=1', { method: 'POST' })
    expect(reply?.status).toBe(200)
    expect(await new Response(reply?.body).text()).toBe('ok-after-wake')
    expect(extensionFetch).toHaveBeenCalledTimes(2)
  })

  it('caps BackgroundStoppedError retries at one attempt and never retries non-SABR POSTs', async () => {
    isExtensionExposed.mockReturnValue(true)
    relayWorker.mockResolvedValue(undefined)
    const stoppedError = () => Object.assign(new Error('stopped'), { name: 'BackgroundStoppedError' })

    const { startPlatform } = await import('../../../src/engine/platform')
    const { extFetch } = await startPlatform()

    extensionFetch.mockRejectedValueOnce(stoppedError()).mockRejectedValueOnce(stoppedError())
    const twiceStopped = await extFetch('https://rr1---sn-test.googlevideo.com/videoplayback?rn=1', { method: 'POST' })
    expect(twiceStopped).toBeNull()
    expect(extensionFetch).toHaveBeenCalledTimes(2)

    extensionFetch.mockClear()
    extensionFetch.mockRejectedValueOnce(stoppedError())
    const nonSabrPost = await extFetch('https://www.youtube.com/youtubei/v1/like/like', { method: 'POST' })
    expect(nonSabrPost).toBeNull()
    expect(extensionFetch).toHaveBeenCalledTimes(1)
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

    const reply = await platform.extFetch('https://www.youtube.com/watch?v=1', { method: 'GET' })
    expect(reply?.status).toBe(200)
    expect(await new Response(reply?.body).text()).toBe('ext-ok')

    triggerBrokerLoad()
    await Promise.resolve()
    expect(workerConstructions).toBe(0)
    expect(relayWorker).not.toHaveBeenCalled()

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fallbackReply = await platform.extFetch('https://www.youtube.com/watch?v=2', { method: 'GET' })
    expect(fallbackReply).toBeNull()
    expect(workerConstructions).toBe(1)
    expect(relayWorker).toHaveBeenCalledTimes(1)
    warn.mockRestore()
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

  it('waits for the relay on tunnel fallback, and hands on why there is none', async () => {
    isExtensionExposed.mockReturnValue(true)
    relayWorker.mockRejectedValue(new Error('no transport'))
    extensionFetch.mockRejectedValueOnce(new Error('ext failed'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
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
    const refused = expect(platform.extFetch('https://www.youtube.com/watch?v=1', { method: 'GET' })).rejects.toThrow('no transport')
    await new Promise(resolve => setTimeout(resolve))
    expect(relayWorker).not.toHaveBeenCalled()
    triggerBrokerLoad()
    await refused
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

    const matchReply = await platform.extFetch('https://www.youtube.com/watch?v=01HtjRF8I7E&app=desktop', { method: 'GET' })
    expect(matchReply?.status).toBe(200)
    expect(extensionFetch).toHaveBeenCalledTimes(1)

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

    const withVisitor = await platform.extFetch('https://www.youtube.com/watch?v=01HtjRF8I7E&app=desktop', {
      method: 'GET',
      headers: { 'x-goog-visitor-id': 'VISITOR' },
    })
    expect(withVisitor?.status).toBe(200)
    expect(extensionFetch).toHaveBeenCalledTimes(2)
    expect(prefetchSignal.aborted).toBe(false)

    const abort = new AbortController()
    const cancelPromise = platform.extFetch(
      'https://www.youtube.com/watch?v=01HtjRF8I7E&app=desktop',
      { method: 'GET' },
      abort.signal,
    )
    abort.abort(new DOMException('Aborted', 'AbortError'))
    await expect(cancelPromise).rejects.toThrow()
    expect(prefetchSignal.aborted).toBe(true)

    armEarlyWatchPrefetch('dQw4w9WgXcQ')
    expect(extensionFetch).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(15_000)
    const afterExpiry = await platform.extFetch('https://www.youtube.com/watch?v=dQw4w9WgXcQ&app=desktop', { method: 'GET' })
    expect(afterExpiry?.status).toBe(200)
    expect(extensionFetch).toHaveBeenCalledTimes(4)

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

    const eofReply = await platform.extFetch('https://www.youtube.com/watch?v=01HtjRF8I7E&app=desktop', { method: 'GET' })
    expect(signals[0]!.aborted).toBe(false)
    controllers[0]!.close()
    expect(await new Response(eofReply?.body).text()).toBe('watch-body')
    await vi.waitFor(() => expect(signals[0]!.aborted).toBe(true))

    armEarlyWatchPrefetch('dQw4w9WgXcQ')
    const cancelReply = await platform.extFetch('https://www.youtube.com/watch?v=dQw4w9WgXcQ&app=desktop', { method: 'GET' })
    expect(signals[1]!.aborted).toBe(false)
    await cancelReply?.body?.cancel()
    await vi.waitFor(() => expect(signals[1]!.aborted).toBe(true))
  })

  it('clears armed earlyWatch prefetch on pagehide and abortEgress, and takes an extension that shows after the relay or with it', async () => {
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

    // Fresh module: an extension that is there by the time the broker loads needs no relay.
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
          brokerTrigger = () => element.listeners.get('load')?.()
        },
      },
    })
    relayWorker.mockClear()
    const mod2 = await import('../../../src/engine/platform')
    mod2.armEarlyWatchPrefetch('with-the-load')
    const platform2Promise = mod2.startPlatform()
    exposed = true
    brokerTrigger()
    await platform2Promise
    expect(extensionFetch).toHaveBeenCalledTimes(1)
    expect(extensionFetch.mock.calls[0]![0]).toBe('https://www.youtube.com/watch?v=with-the-load&app=desktop')
    expect(relayWorker).not.toHaveBeenCalled()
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

    const tunnelReply = await platform.extFetch('https://www.youtube.com/watch?v=tunnel-first&app=desktop', { method: 'GET' })
    expect(tunnelReply).toBeNull()

    // Exposure arrives afterwards: late watcher was stopped, so no duplicate /watch prefetch fires.
    exposed = true
    for (const listener of docListeners.get('FKN_WEB_EXTENSION_MAIN_WORLD_CONTENT_SCRIPT_ENABLED_EVENT_KEY') ?? []) listener()
    await Promise.resolve()
    await Promise.resolve()
    expect(extensionFetch).not.toHaveBeenCalled()
  })

  it('pageFetch strips Cookie, injects youtube.com origin/referer, retries safe calls on BackgroundStoppedError, and releases signal', async () => {
    relayWorker.mockResolvedValue(undefined)
    isExtensionExposed.mockReturnValue(true)
    const signals: AbortSignal[] = []
    extensionFetch.mockImplementation(async (_url: string, init: RequestInit) => {
      if (init.signal) signals.push(init.signal)
      return new Response('{"ok":true}', { status: 200, statusText: 'OK', headers: { 'content-type': 'application/json' } })
    })

    const { startPlatform } = await import('../../../src/engine/platform')
    const { browserSession } = await startPlatform()

    const postBody = new TextEncoder().encode('{"context":{}}').buffer as ArrayBuffer
    const postAnswer = await browserSession.pageFetch('https://www.youtube.com/youtubei/v1/browse', {
      method: 'POST',
      headers: {
        Cookie: 'SAPISID=bad',
        Authorization: 'SAPISIDHASH 1_deadbeef',
        'X-Goog-AuthUser': '1',
        'X-Goog-PageId': '999',
        Origin: 'https://youtube.fkn.app',
        Referer: 'https://youtube.fkn.app/',
      },
      body: postBody,
    })
    expect(postAnswer.status).toBe(200)
    expect(new TextDecoder().decode(postAnswer.body)).toBe('{"ok":true}')
    expect(signals[0]!.aborted).toBe(true)
    const postInit = extensionFetch.mock.calls[0]![1]!
    expect(postInit.credentials).toBe('include')
    expect(postInit.redirect).toBe('follow')
    expect(postInit.headers).toEqual({
      Authorization: 'SAPISIDHASH 1_deadbeef',
      'X-Goog-AuthUser': '1',
      'X-Goog-PageId': '999',
      referer: 'https://www.youtube.com/',
      origin: 'https://www.youtube.com',
    })

    extensionFetch.mockClear()
    await browserSession.pageFetch('https://www.youtube.com/watch?v=dQw4w9WgXcQ', {
      method: 'GET',
      headers: { ' cookie ': 'x=1', Origin: 'https://youtube.fkn.app' },
      body: new ArrayBuffer(0),
    })
    expect(extensionFetch.mock.calls[0]![1]!.credentials).toBe('include')
    expect(extensionFetch.mock.calls[0]![1]!.body).toBeUndefined()
    expect(extensionFetch.mock.calls[0]![1]!.headers).toEqual({ referer: 'https://www.youtube.com/' })

    extensionFetch.mockClear()
    await browserSession.pageFetch('https://music.youtube.com/youtubei/v1/browse', { method: 'POST', headers: {} })
    expect(extensionFetch.mock.calls[0]![1]!.credentials).toBe('omit')

    const bgError = Object.assign(new Error('worker stopped'), { name: 'BackgroundStoppedError' })
    extensionFetch.mockReset()
    extensionFetch
      .mockRejectedValueOnce(bgError)
      .mockResolvedValueOnce(new Response('retried-read', { status: 200 }))
    const retried = await browserSession.pageFetch('https://www.youtube.com/youtubei/v1/account/accounts_list', { method: 'POST', headers: {} })
    expect(new TextDecoder().decode(retried.body)).toBe('retried-read')
    expect(extensionFetch).toHaveBeenCalledTimes(2)

    extensionFetch.mockReset()
    extensionFetch
      .mockResolvedValueOnce({
        status: 200,
        statusText: 'OK',
        headers: new Headers(),
        arrayBuffer: async () => { throw bgError },
      } as unknown as Response)
      .mockResolvedValueOnce(new Response('retried-body', { status: 200 }))
    const retriedBody = await browserSession.pageFetch('https://www.youtube.com/youtubei/v1/browse', { method: 'POST', headers: {} })
    expect(new TextDecoder().decode(retriedBody.body)).toBe('retried-body')
    expect(extensionFetch).toHaveBeenCalledTimes(2)

    extensionFetch.mockReset().mockRejectedValueOnce(bgError)
    await expect(
      browserSession.pageFetch('https://www.youtube.com/youtubei/v1/like/like', { method: 'POST', headers: {} }),
    ).rejects.toThrow('worker stopped')
    expect(extensionFetch).toHaveBeenCalledTimes(1)
  })

  it('waitForExposure resolves immediately when exposed, settles on exposure event, and resolves false on timeout', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    relayWorker.mockResolvedValue(undefined)
    let exposed = true
    isExtensionExposed.mockImplementation(() => exposed)
    const { startPlatform } = await import('../../../src/engine/platform')
    const { browserSession } = await startPlatform()
    await expect(browserSession.waitForExposure(500)).resolves.toBe(true)

    vi.resetModules()
    exposed = false
    const docListeners = new Map<string, Set<() => void>>()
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
      body: { appendChild: (element: { listeners: Map<string, () => void> }) => element.listeners.get('load')?.() },
    })
    const modLate = await import('../../../src/engine/platform')
    const latePlatform = await modLate.startPlatform()
    const eventWait = latePlatform.browserSession.waitForExposure(1_000)
    exposed = true
    for (const listener of docListeners.get('FKN_WEB_EXTENSION_MAIN_WORLD_CONTENT_SCRIPT_ENABLED_EVENT_KEY') ?? []) listener()
    await expect(eventWait).resolves.toBe(true)

    exposed = false
    const timeoutWait = latePlatform.browserSession.waitForExposure(500)
    await vi.advanceTimersByTimeAsync(500)
    await expect(timeoutWait).resolves.toBe(false)
    vi.useRealTimers()
  })

  it('cancels waitForExposure immediately on signal abort and reports usability/outdated state from handshake', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    relayWorker.mockResolvedValue(undefined)
    isExtensionExposed.mockReturnValue(true)
    readExtensionHandshake.mockReturnValue({ status: 'outdated', abi: 5, required: 7 })
    const { startPlatform } = await import('../../../src/engine/platform')
    const { browserSession } = await startPlatform() as {
      browserSession: {
        waitForExposure: (timeoutMs: number, signal?: AbortSignal) => Promise<boolean>
        isUsable?: () => boolean
        isOutdated?: () => boolean
      }
    }
    expect(browserSession.isOutdated?.()).toBe(true)
    expect(browserSession.isUsable?.()).toBe(false)
    await expect(browserSession.waitForExposure(1_000)).resolves.toBe(false)

    vi.resetModules()
    isExtensionExposed.mockReturnValue(false)
    readExtensionHandshake.mockReturnValue({ status: 'absent' })
    const docListeners = new Map<string, Set<() => void>>()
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
      body: { appendChild: (element: { listeners: Map<string, () => void> }) => element.listeners.get('load')?.() },
    })
    const modAbort = await import('../../../src/engine/platform')
    const abortPlatform = await modAbort.startPlatform()
    const abort = new AbortController()
    const abortedWait = (abortPlatform.browserSession.waitForExposure as (timeoutMs: number, signal?: AbortSignal) => Promise<boolean>)(10_000, abort.signal)
    abort.abort()
    await expect(abortedWait).resolves.toBe(false)
    expect(docListeners.get('FKN_WEB_EXTENSION_MAIN_WORLD_CONTENT_SCRIPT_ENABLED_EVENT_KEY')?.size ?? 0).toBe(0)
    vi.useRealTimers()
  })
})
