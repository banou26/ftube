import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { FrameApi } from '../../../src/frame/protocol'

const localState = vi.hoisted(() => ({
  startLocalEngine: vi.fn(),
  abortPlatformEgress: vi.fn(),
}))

vi.mock('../../../src/engine/platform', () => ({
  openPlatform: async () => ({
    extFetch: async () => null,
    openEgressPort: () => new MessageChannel().port2,
  }),
  abortPlatformEgress: localState.abortPlatformEgress,
}))

vi.mock('../../../src/engine/agent-host', () => ({
  startAgentHost: () => ({ openBridge: () => new MessageChannel().port2, signedIn: false }),
}))

vi.mock('../../../__yt_engine__/local', () => ({
  startLocalEngine: localState.startLocalEngine,
}))

const installEnv = () => {
  const onlineListeners = new Set<(event: Event) => void>()
  const dataset: Record<string, string> = {}
  vi.stubGlobal('document', { documentElement: { dataset } })
  vi.stubGlobal('window', {
    addEventListener: (type: string, listener: (event: Event) => void) => {
      if (type === 'online') onlineListeners.add(listener)
    },
    removeEventListener: (type: string, listener: (event: Event) => void) => {
      if (type === 'online') onlineListeners.delete(listener)
    },
  })
  vi.stubGlobal('localStorage', { getItem: () => null })
  // the line itself is fine
  vi.stubGlobal('fetch', async () => new Response(null))
  return {
    dataset,
    fireOnline: () => {
      for (const listener of Array.from(onlineListeners)) listener({ type: 'online' } as Event)
    },
  }
}

const makeApi = (overrides: Partial<FrameApi> = {}): FrameApi =>
  ({
    requestSegment: vi.fn(),
    home: vi.fn(),
    ...overrides,
  }) as unknown as FrameApi

describe('in-process engine restarts, retries, and resets', () => {
  beforeEach(() => {
    vi.resetModules()
    localState.startLocalEngine.mockReset()
    localState.abortPlatformEgress.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('retries on transient boot failures using backoff timers or online events', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const env = installEnv()
    const close = vi.fn()
    localState.startLocalEngine
      .mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module'))
      .mockRejectedValueOnce(new Error('NetworkError when attempting to fetch resource'))
      .mockResolvedValueOnce({ api: makeApi(), signedIn: false, close })

    const { startEngine, resetEngine } = await import('../../../src/engine/client')
    const engine = startEngine()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(localState.startLocalEngine).toHaveBeenCalledTimes(2)
    env.fireOnline()
    const api = await engine
    expect(api).toBeDefined()
    expect(localState.startLocalEngine).toHaveBeenCalledTimes(3)
    expect(env.dataset.ytSignedIn).toBe('false')
    resetEngine()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('cancels an active boot when resetEngine runs mid-start and starts a fresh generation cleanly', async () => {
    installEnv()
    let resolveFirst!: (value: { api: FrameApi, signedIn: boolean, close: () => void }) => void
    const firstClose = vi.fn()
    const secondClose = vi.fn()
    localState.startLocalEngine
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve }))
      .mockResolvedValueOnce({ api: makeApi({ home: vi.fn(async () => 'from-second') as never }), signedIn: true, close: secondClose })

    const env = installEnv()
    const { startEngine, resetEngine, hasActiveEngine } = await import('../../../src/engine/client')
    expect(hasActiveEngine()).toBe(false)
    const first = startEngine()
    await vi.waitFor(() => expect(resolveFirst).toBeTypeOf('function'))
    expect(hasActiveEngine()).toBe(false)
    resetEngine()
    await expect(first).rejects.toThrow('yt-client: engine reset')

    const second = startEngine()
    resolveFirst({ api: makeApi(), signedIn: false, close: firstClose })
    const api = await second
    expect(hasActiveEngine()).toBe(true)
    expect(firstClose).toHaveBeenCalledTimes(1)
    expect(env.dataset.ytSignedIn).toBe('true')
    await expect((api.home as unknown as () => Promise<string>)()).resolves.toBe('from-second')
    resetEngine()
    expect(hasActiveEngine()).toBe(false)
    expect(secondClose).toHaveBeenCalledTimes(1)
  })

  it('invalidates an in-flight startLocalEngine generation immediately when resetEngine runs without a new startEngine', async () => {
    installEnv()
    let observedIsCurrent: (() => boolean) | undefined
    let resolveFirst!: (value: { api: FrameApi, signedIn: boolean, close: () => void }) => void
    const firstClose = vi.fn()
    localState.startLocalEngine.mockImplementationOnce(({ isCurrent }: { isCurrent?: () => boolean }) => {
      observedIsCurrent = isCurrent
      return new Promise((resolve) => { resolveFirst = resolve })
    })

    const { startEngine, resetEngine } = await import('../../../src/engine/client')
    const first = startEngine()
    await vi.waitFor(() => expect(observedIsCurrent).toBeTypeOf('function'))
    expect(observedIsCurrent!()).toBe(true)

    resetEngine()
    expect(observedIsCurrent!()).toBe(false)
    await expect(first).rejects.toThrow('yt-client: engine reset')

    resolveFirst({ api: makeApi(), signedIn: false, close: firstClose })
    await Promise.resolve()
    await Promise.resolve()
    expect(firstClose).toHaveBeenCalledTimes(1)
  })

  it('defers a playback reset while a download is in progress but always honors an account reset', async () => {
    installEnv()
    const close = vi.fn()
    const api = makeApi({
      startDownload: async () => ({ downloadId: 'save', container: 'webm', mimeType: 'audio/webm' }),
      cancelDownload: async () => {},
    })
    localState.startLocalEngine.mockResolvedValue({ api, signedIn: false, close })
    const { startEngine, resetEngine } = await import('../../../src/engine/client')
    const first = await startEngine()
    const save = { videoId: 'movie', mode: 'audio', audioKey: 'opus' } as const
    await first.startDownload(save)
    resetEngine('playback')
    expect(await startEngine()).toBe(first)
    expect(close).not.toHaveBeenCalled()
    await first.cancelDownload('save')
    resetEngine('playback')
    expect(close).toHaveBeenCalledTimes(1)
    const second = await startEngine()
    await second.startDownload(save)
    resetEngine()
    expect(close).toHaveBeenCalledTimes(2)
  })

  it('invalidates the engine and records playbackRecovery when requestSegment misses its 20s inactivity deadline', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const env = installEnv()
    const close = vi.fn()
    let emitProgress: ((phase: string) => void) | undefined
    const pendingRequests: Array<(value: unknown) => void> = []
    localState.startLocalEngine.mockResolvedValueOnce({
      api: makeApi({
        requestSegment: ((_req: unknown, progress?: (phase: string) => void) => {
          emitProgress = progress
          return new Promise((resolve) => pendingRequests.push(resolve))
        }) as unknown as FrameApi['requestSegment'],
      }),
      signedIn: false,
      close,
    })

    const { startEngine } = await import('../../../src/engine/client')
    const api = await startEngine()
    const segPromise = api.requestSegment({} as never)
    await Promise.resolve()
    // Progress resets the 20s inactivity timer cleanly.
    await vi.advanceTimersByTimeAsync(15_000)
    emitProgress?.('fetch')
    await vi.advanceTimersByTimeAsync(15_000)
    expect(env.dataset.frameProgress).toBe('fetch')
    expect(close).not.toHaveBeenCalled()

    // 20s with no progress fails the call and invalidates the engine.
    const rejection = expect(segPromise).rejects.toThrow(/timed out after 20s/)
    await vi.advanceTimersByTimeAsync(5_001)
    await rejection
    expect(env.dataset.playbackRecovery).toContain('requestSegment timed out')
    expect(close).toHaveBeenCalledTimes(1)
    expect(localState.abortPlatformEgress).toHaveBeenCalledTimes(1)
  })
})
