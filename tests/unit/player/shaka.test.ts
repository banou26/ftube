import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { FrameApi, OpenPlaybackOptions } from '../../../src/frame/protocol'
import type { AudioLayoutState } from '../../../src/player/audio-layout'
import { STREAM_REFUSED } from '../../../src/frame/protocol'
import * as perf from '../../../src/perf'
import { createAutoQuality } from '../../../src/player/auto-quality'
import { PLAY_START_TIMEOUT_MS, POOLED_PLAYER_TAKE_TIMEOUT_MS, startShakaPlayback, warmShakaRuntime } from '../../../src/player/shaka'

// Shaka as startShakaPlayback reaches it: a player that loads anything and reports errors as events
const fake = vi.hoisted(() => {
  class ShakaError extends Error {
    static Severity = { RECOVERABLE: 1, CRITICAL: 2 }
    static Category = { NETWORK: 1 }
    static Code = { HTTP_ERROR: 1002, TIMEOUT: 1003, OPERATION_ABORTED: 7001 }
    data: unknown[]
    constructor(readonly severity: number, readonly category: number, readonly code: number, ...data: unknown[]) {
      super(`shaka error ${code}`)
      this.data = data
    }
  }
  const players: Player[] = []
  let scheme: ((...args: unknown[]) => unknown) | undefined
  let makeParser: (() => { start: (uri: string, player: unknown) => unknown, update: () => void }) | undefined
  type NetworkingRequest = (
    type: number,
    request: { uris: string[], headers: Record<string, string> },
    context?: { segment?: unknown, stream?: unknown },
  ) => { promise: Promise<unknown>, abort: () => Promise<void> }
  class Player extends EventTarget {
    static isBrowserSupported = () => true
    destroyed = false
    requestFilter: ((type: number, request: { uris: string[], headers: Record<string, string> }, context?: { segment?: unknown, stream?: unknown }) => void) | undefined
    retryPlans: Array<Array<(() => Promise<void>) | null>> = []
    networking: {
      registerRequestFilter: (fn: (type: number, request: { uris: string[], headers: Record<string, string> }, context?: { segment?: unknown, stream?: unknown }) => void) => void
      unregisterRequestFilter: () => void
      request: NetworkingRequest
    }
    initialNetworkingRequest: NetworkingRequest
    constructor() {
      super()
      const request: NetworkingRequest = (type, requestInput, context) => {
        const attempts = this.retryPlans.shift() ?? [null]
        const invoke = async () => {
          let lastError: unknown
          for (const beforeAttempt of attempts) {
            if (beforeAttempt) await beforeAttempt()
            const cloned = { ...requestInput, uris: [...requestInput.uris], headers: { ...requestInput.headers } }
            this.requestFilter?.(type, cloned, context)
            const op = scheme!(cloned.uris[0], cloned, type, () => {}, () => {}) as { promise: Promise<unknown> }
            try {
              return await op.promise
            } catch (error) {
              lastError = error
            }
          }
          throw lastError
        }
        return new shaka.util.AbortableOperation(invoke(), async () => {})
      }
      this.initialNetworkingRequest = request
      this.networking = {
        registerRequestFilter: (fn) => {
          this.requestFilter = fn
        },
        unregisterRequestFilter: () => { this.requestFilter = undefined },
        request,
      }
      players.push(this)
    }
    abrEnabled = true
    configs: Record<string, unknown>[] = []
    variants: Record<string, unknown>[] = []
    audioTracks: Record<string, unknown>[] = []
    selectedVariantCalls: unknown[][] = []
    selectedAudioCalls: unknown[][] = []
    getNetworkingEngine = () => this.networking
    getStats = () => ({ estimatedBandwidth: 10_000_000 })
    configure = (config: Record<string, unknown>) => {
      this.configs.push(config)
      const abr = config.abr as { enabled?: boolean } | undefined
      if (typeof abr?.enabled === 'boolean') this.abrEnabled = abr.enabled
    }
    configureCriteria = vi.fn()
    getConfiguration = () => ({
      abr: { enabled: this.abrEnabled },
      preferredAudioCodecs: this.configs.findLast(config => config.preferredAudioCodecs)?.preferredAudioCodecs,
      adaptationSetCriteriaFactory: () => ({
        configure: this.configureCriteria,
        getConfiguration: () => this.configureCriteria.mock.lastCall?.[0],
        create: (variants: unknown[]) => variants,
      }),
    })
    getVariantTracks = () => this.variants
    getAudioTracks = () => this.audioTracks
    selectVariantTrack = (...args: unknown[]) => { this.selectedVariantCalls.push(args) }
    selectAudioTrack = (...args: unknown[]) => { this.selectedAudioCalls.push(args) }
    attach = async () => {}
    async load() {}
    destroy = async () => { this.destroyed = true }
  }
  const shaka = {
    polyfill: { installAll: () => {} },
    Player,
    util: {
      Error: ShakaError,
      AbortableOperation: class {
        constructor(readonly promise: Promise<unknown>, readonly abort: () => Promise<void>) {}
      },
    },
    net: {
      NetworkingEngine: {
        registerScheme: (_name: string, fn: (...args: unknown[]) => unknown) => { scheme = fn },
        RequestType: { MANIFEST: 0, SEGMENT: 1 },
        PluginPriority: { PREFERRED: 3 },
      },
    },
    media: { ManifestParser: { registerParserByMime: (_mime: string, make: typeof makeParser) => { makeParser = make } } },
    dash: {
      DashParser: class {
        update = vi.fn()
        start() {}
      },
    },
  }
  return { shaka, players, ShakaError, getScheme: () => scheme, newParser: () => makeParser!() }
})

vi.mock('shaka-player/dist/shaka-player.dash-es2021', () => ({ default: fake.shaka }))

const line = vi.hoisted(() => ({ gone: false, brings: false }))
vi.mock('../../../src/engine/line', () => ({
  fknBrings: (sessionId: string) => line.brings && sessionId === 'playback:1', lineWasGone: () => line.gone, lineIsToBlame: async () => line.gone,
}))

const { RECOVERABLE, CRITICAL } = fake.ShakaError.Severity

const failure = (severity: number, cause: Error) => Object.assign(new Event('error'), {
  detail: new fake.ShakaError(severity, fake.ShakaError.Category.NETWORK, fake.ShakaError.Code.HTTP_ERROR, 'sabr://video', cause),
})

const PLAIN_END = [{ style: 'VIDEO', videoId: 'video-2' }]
const CARD_END = [{ style: 'VIDEO', videoId: 'video-3' }, { style: 'CHANNEL', channelId: 'channel-1' }]

const start = async (
  session: Record<string, unknown> = {},
  endScreen = async () => CARD_END,
  stableVolume?: boolean,
  options?: {
    autoPlay?: boolean
    bufferingGoal?: number
    startTime?: number
    play?: () => Promise<void>
    paused?: boolean
    ended?: boolean
    error?: unknown
    muted?: boolean
    readyState?: number
    preview?: boolean
    preferHighQuality?: boolean
    pinVideoFormat?: boolean
    abrMaxHeight?: number
    openOptions?: OpenPlaybackOptions
    onQualityFallback?: (height: number) => void
    onAudioLayouts?: (layout: AudioLayoutState | undefined) => void
    signal?: AbortSignal
    onAutoplayMuted?: () => void
    onDevice?: () => boolean
    watchInBackground?: () => boolean
  },
) => {
  const api = {
    openPlayback: vi.fn(async () => ({
      id: 'playback:1', isLive: false, manifest: '<MPD/>', videoFormats: [], audioFormats: [], storyboards: [], captionTracks: [], translationLanguages: [], endScreen: [],
      ...session,
    })),
    closePlayback: vi.fn(async () => {}),
    selectVideoFormat: vi.fn(async () => {}),
    selectAudioFormat: vi.fn(async () => {}),
    endScreen: vi.fn(endScreen),
  }
  const video = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ height: 720 }),
    play: vi.fn(options?.play ?? (async () => {})),
    currentTime: 0,
    paused: options?.paused ?? false,
    ...(options?.ended !== undefined ? { ended: options.ended } : {}),
    ...(options?.error !== undefined ? { error: options.error } : {}),
    muted: options?.muted ?? false,
    ...(options?.readyState !== undefined ? { readyState: options.readyState } : {}),
    videoHeight: 720,
    buffered: { length: 1, start: () => 0, end: () => 10 },
  })
  const onError = vi.fn()
  const onEndScreen = vi.fn()
  const onAutoplayMuted = options?.onAutoplayMuted ?? vi.fn()
  const onAutoplayRefused = vi.fn()
  const controller = await startShakaPlayback({
    api: api as unknown as FrameApi,
    video: video as unknown as HTMLVideoElement,
    videoId: 'video-1',
    playerParams: (session.playerParams as string | undefined) ?? 'params-1',
    stableVolume,
    startTime: options?.startTime ?? 0,
    autoPlay: options?.autoPlay,
    bufferingGoal: options?.bufferingGoal,
    preview: options?.preview,
    preferHighQuality: options?.preferHighQuality,
    pinVideoFormat: options?.pinVideoFormat,
    abrMaxHeight: options?.abrMaxHeight,
    openOptions: options?.openOptions,
    onQualityFallback: options?.onQualityFallback,
    onAudioLayouts: options?.onAudioLayouts,
    signal: options?.signal ?? new AbortController().signal,
    onDevice: options?.onDevice,
    watchInBackground: options?.watchInBackground,
    onError,
    onEndScreen,
    onAutoplayMuted,
    onAutoplayRefused,
  })
  return { api, video, onError, onEndScreen, onAutoplayMuted, onAutoplayRefused, controller, player: fake.players.at(-1)! }
}

describe('a Shaka player whose stream the frame refused', () => {
  beforeEach(() => {
    vi.stubGlobal('devicePixelRatio', 1)
    vi.stubGlobal('document', { documentElement: { dataset: {} }, visibilityState: 'visible' })
    vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('hides the current line immediately when turned off during a translation', async () => {
    const { api, player, controller } = await start({
      captionTracks: [{ id: '.en', label: 'English', languageCode: 'en', translatable: true, auto: false }],
    })
    const cues = Promise.withResolvers<string>()
    const captionCues = vi.fn(() => cues.promise)
    const visibility = vi.fn()
    Object.assign(api, { captionCues })
    Object.assign(player, {
      setTextTrackVisibility: visibility, addTextTrackAsync: async () => ({ id: 1 }),
      getTextTracks: () => [{ id: 1 }], selectTextTrack: vi.fn(),
    })
    const pending = controller.selectCaption('.en', 'fr', true)
    await vi.waitFor(() => expect(captionCues).toHaveBeenCalledOnce())
    const off = controller.selectCaption(undefined)
    expect(visibility).toHaveBeenCalledWith(false)
    cues.resolve('WEBVTT\n')
    await Promise.all([pending, off])
    expect(visibility).not.toHaveBeenCalledWith(true)
    await controller.destroy()
  })

  // Shaka takes the refusal for one variant's failure and moves to the next, which the frame refuses at once too
  it('ends on the first recoverable refusal and reports it once, for the shorts player and the hover preview as well', async () => {
    const { api, onError, player } = await start()
    const refusal = new Error(`${STREAM_REFUSED} (SABR stream status 2 after 3 attempts)`)
    player.dispatchEvent(failure(RECOVERABLE, refusal))
    expect(onError).toHaveBeenCalledExactlyOnceWith(refusal)
    await vi.waitFor(() => expect(api.closePlayback).toHaveBeenCalledWith('playback:1'))
    expect(player.destroyed).toBe(true)
    player.dispatchEvent(failure(RECOVERABLE, refusal))
    expect(onError).toHaveBeenCalledOnce()
  })

  it('leaves any other recoverable error to Shaka\'s own retries, and reports a critical one without ending', async () => {
    const { api, onError, player } = await start()
    player.dispatchEvent(failure(RECOVERABLE, new Error('youtube: SABR stream status 2 after 3 attempts')))
    expect(onError).not.toHaveBeenCalled()
    const critical = new Error('youtube: segment returned 500')
    player.dispatchEvent(failure(CRITICAL, critical))
    expect(onError).toHaveBeenCalledExactlyOnceWith(critical)
    expect(player.destroyed).toBe(false)
    expect(api.closePlayback).not.toHaveBeenCalled()
  })

  it('ends on recoverable terminal session errors and emits CRITICAL from sabr scheme failures', async () => {
    const { api, onError, player } = await start()
    const closed = new Error('yt-client: frame API is closed')
    ;(api as unknown as { requestSegment: ReturnType<typeof vi.fn> }).requestSegment = vi.fn().mockRejectedValueOnce(closed)
    const scheme = fake.getScheme()!
    const req = { uris: ['sabr://video?key=398%3A'], headers: {} }
    player.requestFilter!(fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, req, { segment: { getStartTime: () => 0 } })
    const op = scheme(req.uris[0], req, fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, () => {}, () => {}) as { promise: Promise<unknown> }
    await expect(op.promise).rejects.toMatchObject({ severity: CRITICAL })

    player.dispatchEvent(failure(RECOVERABLE, closed))
    expect(onError).toHaveBeenCalledExactlyOnceWith(closed)
    await vi.waitFor(() => expect(api.closePlayback).toHaveBeenCalledWith('playback:1'))
    expect(player.destroyed).toBe(true)
    player.dispatchEvent(failure(RECOVERABLE, closed))
    expect(onError).toHaveBeenCalledOnce()
  })

  describe('over a line that is gone', () => {
    const ask = (player: Awaited<ReturnType<typeof start>>['player']) => {
      const request = { uris: ['sabr://video?key=398%3A'], headers: {} }
      player.requestFilter!(fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, request, { segment: { getStartTime: () => 0 } })
      return fake.getScheme()!(request.uris[0], request, fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, () => {}, () => {}) as { promise: Promise<unknown>, abort: () => Promise<void> }
    }
    const failing = async (options?: Parameters<typeof start>[3]) => {
      const started = await start({}, undefined, undefined, options)
      const requestSegment = vi.fn(async (_request: { requestId: string }) => { throw new Error('Request failed with error code 7: Could not connect to server') })
      const cancelSegment = vi.fn(async () => {})
      Object.assign(started.api, { requestSegment, cancelSegment })
      return { ...started, requestSegment, cancelSegment }
    }

    beforeEach(() => { vi.useFakeTimers() })
    afterEach(() => {
      line.gone = false
      vi.useRealTimers()
    })

    it('asks for a piece until it comes, with no word to Shaka, and drops what hangs behind the last try', async () => {
      const { player, requestSegment, cancelSegment, controller } = await failing()
      line.gone = true
      const settled = vi.fn()
      const { promise } = ask(player)
      promise.then(settled, settled)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(settled).not.toHaveBeenCalled()
      expect(requestSegment.mock.calls.length).toBeGreaterThan(50)
      const ids = requestSegment.mock.calls.map(([request]) => request.requestId)
      expect(new Set(ids).size).toBe(ids.length)
      expect(cancelSegment).toHaveBeenLastCalledWith('playback:1', ids.at(-1), true)
      line.gone = false
      requestSegment.mockResolvedValueOnce({ generation: 0, track: 'video', kind: 'media', formatKey: '398:', mimeType: 'video/mp4', elapsedMs: 120, end: false, data: new Uint8Array(8).buffer } as never)
      await vi.advanceTimersByTimeAsync(1_000)
      await expect(promise).resolves.toMatchObject({ status: 200 })
      await controller.destroy()
    })

    it('stops asking once Shaka wants the piece no more', async () => {
      const { player, requestSegment, controller } = await failing()
      line.gone = true
      const { promise, abort } = ask(player)
      const ended = expect(promise).rejects.toMatchObject({ code: fake.ShakaError.Code.OPERATION_ABORTED })
      await vi.advanceTimersByTimeAsync(5_000)
      await abort()
      await ended
      requestSegment.mockClear()
      await vi.advanceTimersByTimeAsync(5_000)
      expect(requestSegment).not.toHaveBeenCalled()
      await controller.destroy()
    })

    it('leaves a failure to Shaka where the line answers, the session has ended, or this device has the video', async () => {
      const { player, requestSegment, controller } = await failing()
      await expect(ask(player).promise).rejects.toMatchObject({ code: fake.ShakaError.Code.HTTP_ERROR })
      line.gone = true
      requestSegment.mockRejectedValueOnce(new Error('yt-client: engine reset'))
      await expect(ask(player).promise).rejects.toMatchObject({ severity: CRITICAL })
      await controller.destroy()
      const kept = await failing({ onDevice: () => true })
      await expect(ask(kept.player).promise).rejects.toMatchObject({ code: fake.ShakaError.Code.HTTP_ERROR })
      expect(kept.requestSegment).toHaveBeenCalledOnce()
      await kept.controller.destroy()
    })

    it('leaves a chosen quality as it is', async () => {
      const onQualityFallback = vi.fn()
      const { player, controller } = await start({
        videoFormats: [
          { key: '399:', itag: 399, mimeType: 'video/mp4; codecs="av01.0.08M.08"', bitrate: 2_000_000, width: 1_920, height: 1_080 },
          { key: '398:', itag: 398, mimeType: 'video/mp4; codecs="av01.0.05M.08"', bitrate: 900_000, width: 1_280, height: 720 },
        ],
        selectedVideoKey: '399:',
      }, undefined, undefined, { pinVideoFormat: true, autoPlay: false, readyState: 1, onQualityFallback })
      player.variants = [
        { active: true, audioId: 1, height: 1_080, bandwidth: 2_000_000, originalVideoId: '399' },
        { active: false, audioId: 1, height: 720, bandwidth: 900_000, originalVideoId: '398' },
      ]
      player.dispatchEvent(Object.assign(new Event('buffering'), { buffering: true }))
      line.gone = true
      await vi.advanceTimersByTimeAsync(60_000)
      expect(onQualityFallback).not.toHaveBeenCalled()
      line.gone = false
      await vi.advanceTimersByTimeAsync(10_000)
      expect(onQualityFallback).toHaveBeenCalledOnce()
      await controller.destroy()
    })
  })

  it('hands on YouTube\'s own length of a video with its session', async () => {
    const { controller } = await start({ lengthSeconds: 214 })
    expect(controller.lengthSeconds).toBe(214)
    await controller.destroy()
  })

  it('disables Shaka silent MediaSource recoveries so MSE failures surface to restart recovery', async () => {
    const { controller, player } = await start()
    expect(player.configs[0]).toMatchObject({
      streaming: expect.objectContaining({
        allowMediaSourceRecoveries: false,
      }),
    })
    await controller.destroy()
  })

  it('only changes Auto for opted-in video on demand, including after a manual opening', async () => {
    for (const { session, options, sharper } of [
      { session: {}, options: {}, sharper: false },
      { session: {}, options: { preferHighQuality: true }, sharper: true },
      { session: {}, options: { preferHighQuality: true, pinVideoFormat: true }, sharper: true },
      { session: {}, options: { preferHighQuality: true, preview: true }, sharper: false },
      { session: {}, options: { preferHighQuality: true, openOptions: { soundOnly: true } }, sharper: false },
      { session: { isLive: true }, options: { preferHighQuality: true }, sharper: false },
    ]) {
      const { player, controller } = await start(session, undefined, undefined, options)
      const factory = player.configs.findLast(config => config.abrFactory)?.abrFactory
      expect(factory).toBeTypeOf('function')
      expect(factory !== createAutoQuality).toBe(sharper)
      if (options.pinVideoFormat) expect(player.abrEnabled).toBe(false)
      await controller.destroy()
    }
  })
})

describe('VOD startup play timeout and stall watch in Shaka', () => {
  beforeEach(() => {
    vi.stubGlobal('devicePixelRatio', 1)
    vi.stubGlobal('document', { documentElement: { dataset: {} }, visibilityState: 'visible' })
    vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('does not hang startShakaPlayback forever when VOD video.play() stays pending', async () => {
    vi.useFakeTimers()
    let settled = false
    const pending = start({}, undefined, undefined, { play: () => new Promise<void>(() => {}) }).then((res) => {
      settled = true
      return res
    })
    await vi.advanceTimersByTimeAsync(PLAY_START_TIMEOUT_MS - 10)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(20)
    const result = await pending
    expect(settled).toBe(true)
    await result.controller.destroy()
  })

  it.each([false, true])('recovers frozen background audio only after playback and while unpaused (live: %s)', async isLive => {
    vi.useFakeTimers()
    Object.assign(document, { visibilityState: 'hidden' })
    let listening = false
    const { video, controller, onError } = await start({ isLive }, undefined, undefined, { watchInBackground: () => listening })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(onError).not.toHaveBeenCalled()
    listening = true
    video.paused = true
    await vi.advanceTimersByTimeAsync(60_000)
    expect(onError).not.toHaveBeenCalled()
    video.paused = false
    await vi.advanceTimersByTimeAsync(24_000)
    video.currentTime += 10
    await vi.advanceTimersByTimeAsync(30_000)
    expect(onError).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(onError).toHaveBeenCalledOnce()
    expect(onError.mock.calls[0]![0]).toMatchObject({ message: isLive ? 'youtube: live stream stopped delivering' : 'youtube: playback stalled' })
    await controller.destroy()
  })

  it('detects VOD stalls after 30s of frozen playback while visible and playing, and ignores paused/ended/hidden/preview', async () => {
    vi.useFakeTimers()
    const doc = { documentElement: { dataset: {} }, visibilityState: 'visible' }
    vi.stubGlobal('document', doc)

    const vod = await start({})
    await vi.advanceTimersByTimeAsync(29_000)
    expect(vod.onError).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(vod.onError).toHaveBeenCalledTimes(1)
    expect(vod.onError.mock.calls[0]![0]).toMatchObject({ message: 'youtube: playback stalled' })
    expect(vod.player.destroyed).toBe(true)

    const pausedVod = await start({}, undefined, undefined, { paused: true })
    await vi.advanceTimersByTimeAsync(40_000)
    expect(pausedVod.onError).not.toHaveBeenCalled()
    await pausedVod.controller.destroy()

    const endedVod = await start({}, undefined, undefined, { ended: true })
    await vi.advanceTimersByTimeAsync(40_000)
    expect(endedVod.onError).not.toHaveBeenCalled()
    await endedVod.controller.destroy()

    doc.visibilityState = 'hidden'
    const hiddenVod = await start({})
    await vi.advanceTimersByTimeAsync(40_000)
    expect(hiddenVod.onError).not.toHaveBeenCalled()
    await hiddenVod.controller.destroy()
    doc.visibilityState = 'visible'

    const previewVod = await start({}, undefined, undefined, { preview: true })
    await vi.advanceTimersByTimeAsync(40_000)
    expect(previewVod.onError).not.toHaveBeenCalled()
    await previewVod.controller.destroy()
  })

  it.each([
    { session: { isLive: false }, why: 'gone' }, { session: { isLive: true, manifest: '' }, why: 'gone' }, { session: { isLive: false }, why: 'brings' },
  ] as const)('counts no second in which the line is gone or still brings a piece, and the 30 s begin after it (%o)', async ({ session, why }) => {
    vi.useFakeTimers()
    const { onError, controller } = await start(session)
    line[why] = true
    await vi.advanceTimersByTimeAsync(300_000)
    expect(onError).not.toHaveBeenCalled()
    line[why] = false
    await vi.advanceTimersByTimeAsync(29_000)
    expect(onError).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(onError).toHaveBeenCalledOnce()
    await controller.destroy()
  })

  // YouTube answers for a live piece that it does not have as well, which is asked for again and again
  it('counts the seconds in which a live stream stands still though something comes', async () => {
    vi.useFakeTimers()
    const { onError, controller } = await start({ isLive: true, manifest: '' })
    line.brings = true
    await vi.advanceTimersByTimeAsync(31_000)
    line.brings = false
    expect(onError).toHaveBeenCalledOnce()
    await controller.destroy()
  })

  it('does not treat a VOD stopped within 0.5s of its duration without video.ended as stalled', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('document', { documentElement: { dataset: {} }, visibilityState: 'visible' })

    const nearEnd = await start({})
    Object.assign(nearEnd.video, { duration: 120, currentTime: 119.8, ended: false })
    await vi.advanceTimersByTimeAsync(35_000)
    expect(nearEnd.onError).not.toHaveBeenCalled()
    await nearEnd.controller.destroy()
  })
})

describe('the end screen a Shaka player shows', () => {
  beforeEach(() => {
    vi.stubGlobal('devicePixelRatio', 1)
    vi.stubGlobal('document', { documentElement: { dataset: {} }, visibilityState: 'visible' })
    vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // the answer to a card's params leaves the end screen out
  it('comes from the plain watch page for a page read with a card\'s params', async () => {
    const { api, onEndScreen } = await start({ playerParams: 'params-1' })
    await vi.waitFor(() => expect(onEndScreen).toHaveBeenCalledExactlyOnceWith(CARD_END))
    expect(api.endScreen).toHaveBeenCalledExactlyOnceWith('video-1')
  })

  // as after params whose answer did not play, which the frame read again as the plain page
  it('is the session\'s own for a plain read, with nothing more asked', async () => {
    const { api, onEndScreen } = await start({ endScreen: PLAIN_END })
    expect(onEndScreen).toHaveBeenCalledExactlyOnceWith(PLAIN_END)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(api.endScreen).not.toHaveBeenCalled()
  })

  it('is dropped when the plain page answers after the player ended', async () => {
    let answer: (elements: typeof CARD_END) => void = () => {}
    const pending = new Promise<typeof CARD_END>((resolve) => { answer = resolve })
    const { api, onEndScreen, controller } = await start({ playerParams: 'params-1' }, () => pending)
    expect(api.endScreen).toHaveBeenCalledOnce()
    await controller.destroy()
    answer(CARD_END)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(onEndScreen).not.toHaveBeenCalled()
  })
})

describe('audio track and Stable Volume selection in Shaka', () => {
  const audioFormats = [
    { key: '251:es', itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, audioTrackId: 'es.3', audioTrackName: 'Spanish', language: 'es' },
    { key: '251:en-drc', itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 131_000, audioTrackId: 'en-US.4', audioTrackName: 'English (US) original', language: 'en-US', isOriginal: true, isDrc: true },
    { key: '251:en', itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, audioTrackId: 'en-US.4', audioTrackName: 'English (US) original', language: 'en-US', isOriginal: true },
  ]
  const videoFormats = [
    { key: '399:', itag: 399, mimeType: 'video/mp4; codecs="av01.0.08M.08"', bitrate: 2_000_000, width: 1_920, height: 1_080 },
  ]

  beforeEach(() => {
    vi.stubGlobal('devicePixelRatio', 1)
    vi.stubGlobal('document', { documentElement: { dataset: {} }, visibilityState: 'visible' })
    vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const startLayouts = async ({ paused = false, preview = false, isLive = false, ignoreSwitch = false, lostDubCodec = false } = {}) => {
    const stereo = { key: '140:en', itag: 140, audioTrackId: 'en.4', language: 'en', isOriginal: true, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000, audioChannels: 2 }
    const six = { ...stereo, key: '258:en', itag: 258, audioChannels: 6, bitrate: 384_000, mimeType: 'audio/mp4; codecs="mp4a.40.5"' }
    const onAudioLayouts = vi.fn<(state: AudioLayoutState | undefined) => void>()
    const result = await start({
      videoFormats,
      selectedVideoKey: '399:',
      audioFormats: [
        stereo, six,
        { ...stereo, key: '140:en-drc', isDrc: true },
        { ...six, key: '258:en-drc', isDrc: true },
        { ...stereo, key: '140:es', language: 'es', audioTrackId: 'es.3', isOriginal: false },
        ...(lostDubCodec ? [{ ...stereo, key: '251:es', itag: 251, language: 'es', audioTrackId: 'es.3', isOriginal: false, mimeType: 'audio/webm; codecs="opus"' }] : []),
      ],
      selectedAudioKey: stereo.key,
      isLive,
    }, undefined, false, { paused, preview, onAudioLayouts })
    const { video, player } = result
    video.currentTime = 47.5
    const original = { originalVideoId: '399', height: 1080, language: 'en', audioCodec: 'mp4a.40.2', channelsCount: 2, active: false }
    player.variants = [
      { ...original, id: 1, audioId: 21, originalAudioId: '140-en.4', active: true },
      { ...original, id: 2, audioId: 22, originalAudioId: '258-en.4', channelsCount: 6, audioCodec: 'mp4a.40.5' },
      { ...original, id: 3, audioId: 23, originalAudioId: '140-en.4-drc' },
      { ...original, id: 4, audioId: 24, originalAudioId: '258-en.4-drc', channelsCount: 6, audioCodec: 'mp4a.40.5' },
      { ...original, id: 5, audioId: 25, originalAudioId: '140-es.3', language: 'es' },
    ]
    const recordSelection = player.selectVariantTrack
    player.selectVariantTrack = (track, ...args) => {
      recordSelection(track, ...args)
      if (ignoreSwitch) return
      for (const variant of player.variants) variant.active = variant === track
      player.dispatchEvent(new Event('variantchanged'))
    }
    player.dispatchEvent(new Event('trackschanged'))
    return { ...result, onAudioLayouts, layout: () => onAudioLayouts.mock.lastCall?.[0] }
  }

  it('keeps alternative codecs in the DASH manifest while preferring the opening SABR codec for adaptation', async () => {
    const { player, controller } = await startLayouts()
    const config = player.configs.findLast(config => config.preferredAudioCodecs)
    expect(config?.preferredAudioCodecs).toEqual([])
    const factory = config?.adaptationSetCriteriaFactory as () => { configure: (config: object) => void, create: (variants: object[]) => unknown }
    const criteria = factory()
    criteria.configure({ preferredAudioCodecs: [], channelCount: 2, language: 'en', audioLabel: 'English', role: 'main' })
    expect(player.configureCriteria.mock.lastCall?.[0].preferredAudioCodecs[0]).toBe('mp4a.40.2')
    const stereo = { audio: { channelsCount: 2, language: 'en', label: 'English', roles: ['main'] } }
    const mono = { audio: { ...stereo.audio, channelsCount: 1 } }
    const dubbed = { audio: { ...stereo.audio, language: 'es', label: 'Spanish', roles: ['alternate'] } }
    expect(criteria.create([mono, stereo, dubbed])).toEqual([stereo])
    expect(criteria.create([mono, dubbed])).toEqual([mono, dubbed])
    await controller.destroy()
  })

  it('selects the exact active-video pair in Auto and manual quality and preserves position, language and DRC', async () => {
    const { api, controller, player, video, layout } = await startLayouts()
    expect(layout()).toEqual({ channels: 2, layouts: [{ channels: 2, label: 'Stereo' }, { channels: 6, label: '6 channels' }] })
    await controller.selectAudio('en.4', false, 6)
    expect(api.selectAudioFormat).toHaveBeenCalledExactlyOnceWith('playback:1', '258:en')
    expect(player.selectedVariantCalls.at(-1)).toEqual([expect.objectContaining({ id: 2, active: true, originalVideoId: '399' }), true, 1])
    expect(player.abrEnabled).toBe(true)
    expect(layout()?.channels).toBe(6)
    await controller.selectAudio('en.4', true)
    expect(api.selectAudioFormat).toHaveBeenLastCalledWith('playback:1', '258:en-drc')
    expect(player.selectedVariantCalls.at(-1)?.[0]).toMatchObject({ id: 4, active: true })
    await controller.selectQuality(1080)
    expect(player.selectedVariantCalls.at(-1)?.[0]).toMatchObject({ id: 4 })
    await controller.selectAudio('en.4', true, 2)
    expect(api.selectAudioFormat).toHaveBeenLastCalledWith('playback:1', '140:en-drc')
    expect(player.selectedVariantCalls.at(-1)?.[0]).toMatchObject({ id: 3, active: true })
    expect(player.abrEnabled).toBe(false)
    expect(layout()?.channels).toBe(2)
    expect(video.currentTime).toBe(47.5)
    await controller.destroy()
  })

  it('falls back on a stereo-only dub and restores the chosen layout when the original returns', async () => {
    const { api, controller, player, video, layout } = await startLayouts({ paused: true, lostDubCodec: true })
    await controller.selectAudio('en.4', false, 6)
    expect(player.selectedVariantCalls.at(-1)?.slice(1)).toEqual([true, 0])
    await controller.selectAudio('es.3', false)
    expect(api.selectAudioFormat).toHaveBeenLastCalledWith('playback:1', '140:es')
    expect(player.selectedVariantCalls.at(-1)?.[0]).toMatchObject({ id: 5, active: true })
    expect(layout()).toBeUndefined()
    await controller.selectAudio('es.3', false, 6)
    expect(api.selectAudioFormat).toHaveBeenCalledTimes(2)
    await controller.selectAudio('en.4', false)
    expect(api.selectAudioFormat).toHaveBeenLastCalledWith('playback:1', '258:en')
    expect(layout()?.channels).toBe(6)
    expect(video.paused).toBe(true)
    expect(video.currentTime).toBe(47.5)
    await controller.destroy()
  })

  it('does not switch a missing, unplayable, live, or preview layout', async () => {
    for (const options of [{}, { preview: true }, { isLive: true }]) {
      const { api, controller, player, layout } = await startLayouts(options)
      if (!options.preview && !options.isLive) {
        player.variants = player.variants.filter(variant => variant.id !== 2)
        player.dispatchEvent(new Event('audiotrackschanged'))
      }
      expect(layout()).toBeUndefined()
      await controller.selectAudio('en.4', false, 6)
      expect(api.selectAudioFormat).not.toHaveBeenCalled()
      expect(player.selectedVariantCalls).toHaveLength(0)
      await controller.destroy()
    }
    vi.stubGlobal('MediaSource', { isTypeSupported: (mime: string) => !mime.includes('mp4a.40.5') })
    const { api, controller, layout } = await startLayouts()
    expect(layout()).toBeUndefined()
    await controller.selectAudio('en.4', false, 6)
    expect(api.selectAudioFormat).not.toHaveBeenCalled()
    await controller.destroy()
  })

  it('rechecks playable pairs after the frame switch and rolls back if Shaka declines the target', async () => {
    for (const ignoreSwitch of [false, true]) {
      const { api, controller, player, layout, onAudioLayouts } = await startLayouts({ ignoreSwitch })
      if (!ignoreSwitch) {
        api.selectAudioFormat.mockImplementationOnce(async () => {
          player.variants = player.variants.filter(variant => variant.id !== 2)
        })
      }
      await controller.selectAudio('en.4', false, 6)
      expect(api.selectAudioFormat.mock.calls).toEqual([['playback:1', '258:en'], ['playback:1', '140:en']])
      expect(player.selectedVariantCalls).toHaveLength(ignoreSwitch ? 1 : 0)
      expect(layout()?.channels).toBe(ignoreSwitch ? 2 : undefined)
      await controller.destroy()
      onAudioLayouts.mockClear()
      player.dispatchEvent(new Event('adaptation'))
      player.dispatchEvent(new Event('trackschanged'))
      expect(onAudioLayouts).not.toHaveBeenCalled()
    }
  })

  it('keeps the latest channel request when an earlier switch is already in flight', async () => {
    const { api, controller, player, layout } = await startLayouts()
    const frame = Promise.withResolvers<void>()
    api.selectAudioFormat.mockImplementationOnce(() => frame.promise)
    const first = controller.selectAudio('en.4', false, 6)
    await vi.waitFor(() => expect(api.selectAudioFormat).toHaveBeenCalledOnce())
    const second = controller.selectAudio('en.4', false, 2)
    frame.resolve()
    await Promise.all([first, second])
    expect(api.selectAudioFormat).toHaveBeenLastCalledWith('playback:1', '140:en')
    expect(player.selectedVariantCalls).toHaveLength(0)
    expect(layout()?.channels).toBe(2)
    await controller.destroy()
  })

  it('does not let a stale layout selection cancel a pending language change', async () => {
    const { api, controller, player, layout } = await startLayouts()
    await Promise.all([controller.selectAudio('es.3', false), controller.selectAudio('es.3', false, 6)])
    expect(api.selectAudioFormat).toHaveBeenCalledExactlyOnceWith('playback:1', '140:es')
    expect(player.selectedVariantCalls.at(-1)?.[0]).toMatchObject({ id: 5, active: true })
    expect(layout()).toBeUndefined()
    await controller.destroy()
  })

  it('reselects the matching video pair when adaptive quality changes during the frame round trip', async () => {
    const { api, controller, player, layout } = await startLayouts()
    api.selectAudioFormat.mockImplementationOnce(async () => {
      player.variants = player.variants.map(variant => ({ ...variant, height: 720, originalVideoId: '398' }))
      player.dispatchEvent(new Event('adaptation'))
    })
    await controller.selectAudio('en.4', false, 6)
    expect(player.selectedVariantCalls.at(-1)?.[0]).toMatchObject({ originalAudioId: '258-en.4', originalVideoId: '398' })
    expect(api.selectAudioFormat).toHaveBeenCalledExactlyOnceWith('playback:1', '258:en')
    expect(layout()?.channels).toBe(6)
    await controller.destroy()
  })

  it('pins initial Shaka audio preferences to the session audio format and switches audio tracks without losing quality', async () => {
    const { api, controller, player } = await start({
      videoFormats,
      audioFormats,
      selectedVideoKey: '399:',
      selectedAudioKey: '251:en',
    }, undefined, false)

    expect(api.openPlayback).toHaveBeenCalledWith('video-1', 720, 'params-1', false)
    expect(player.configs).toContainEqual(expect.objectContaining({
      preferredAudioLanguage: 'en-US',
      preferredAudioRole: 'main',
      preferredAudioLabel: 'English (US) original',
    }))
    expect(controller.audioTracks.map((track) => track.id)).toEqual(['en-US.4', 'es.3'])
    expect(controller.audioTrackId).toBe('en-US.4')
    expect(controller.hasDrc('en-US.4')).toBe(true)
    expect(controller.hasDrc('es.3')).toBe(false)

    const enTrack = { language: 'en-US', label: 'English (US) original', codecs: 'opus', roles: ['main'], active: true }
    const enDrcTrack = { language: 'en-US', label: 'English (US) original (Stable Volume)', codecs: 'opus', roles: ['main', 'enhanced-audio-intelligibility'], active: false }
    const esTrack = { language: 'es', label: 'Spanish', codecs: 'opus', roles: ['alternate', 'dub'], active: false }
    player.audioTracks = [enTrack, enDrcTrack, esTrack]
    player.variants = [
      { id: 1, height: 1_080, bandwidth: 2_130_000, audioId: 10, originalAudioId: '251-en-US.4', originalVideoId: '399', language: 'en-US', label: 'English (US) original', audioCodec: 'opus', audioRoles: ['main'], active: false },
      { id: 2, height: 1_080, bandwidth: 2_131_000, audioId: 11, originalAudioId: '251-en-US.4-drc', originalVideoId: '399', language: 'en-US', label: 'English (US) original (Stable Volume)', audioCodec: 'opus', audioRoles: ['main', 'enhanced-audio-intelligibility'], active: false },
      { id: 3, height: 1_080, bandwidth: 2_130_000, audioId: 12, originalAudioId: '251-es.3', originalVideoId: '399', language: 'es', label: 'Spanish', audioCodec: 'opus', audioRoles: ['alternate', 'dub'], active: true },
    ]

    await controller.selectAudio('en-US.4', true)
    expect(api.selectAudioFormat).toHaveBeenCalledWith('playback:1', '251:en-drc')
    expect(player.selectedAudioCalls.at(-1)).toEqual([enDrcTrack, 1])

    await controller.selectAudio('es.3', true)
    expect(api.selectAudioFormat).toHaveBeenCalledWith('playback:1', '251:es')
    // what was played of the old voice goes too, a margin would keep it
    expect(player.selectedAudioCalls.at(-1)).toEqual([esTrack, 0])

    // Manual quality change keeps the active Spanish audio stream (audioId 12) rather than highest-bandwidth English DRC
    await controller.selectQuality(1_080)
    expect(player.selectedVariantCalls.at(-1)?.[0]).toMatchObject({ id: 3, audioId: 12 })

    // Switching back to English DRC under manual quality selects the exact 251-en-US.4-drc variant on the same video
    await controller.selectAudio('en-US.4', true)
    expect(api.selectAudioFormat).toHaveBeenLastCalledWith('playback:1', '251:en-drc')
    expect(player.selectedVariantCalls.at(-1)?.[0]).toMatchObject({ id: 2, originalAudioId: '251-en-US.4-drc', originalVideoId: '399' })
  })

  it('asks for the rest of the file where the index leaves the end of its last piece open', async () => {
    const { api, controller, player } = await start({ videoFormats, audioFormats, selectedVideoKey: '399:', selectedAudioKey: '251:en' })
    const requestSegment = vi.fn(() => new Promise(() => {}))
    Object.assign(api, { requestSegment })
    for (const Range of ['bytes=36455-', 'bytes=0-255']) {
      void player.networking.request(fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, { uris: ['sabr://audio?key=251%3Aen'], headers: { Range } }, {})
    }
    await vi.waitFor(() => expect(requestSegment).toHaveBeenCalledTimes(2))
    expect(requestSegment.mock.calls).toMatchObject([[{ range: { start: 36455, end: undefined } }], [{ range: { start: 0, end: 255 } }]])
    await controller.destroy()
  })

  it('finds the track in a browser that reads no host in an address of a scheme of one\'s own, as Firefox 128', async () => {
    const { api, controller, player } = await start({ videoFormats, audioFormats, selectedVideoKey: '399:', selectedAudioKey: '251:en' })
    const requestSegment = vi.fn(() => new Promise(() => {}))
    Object.assign(api, { requestSegment })
    vi.spyOn(URL.prototype, 'hostname', 'get').mockReturnValue('')
    for (const track of ['audio?key=251%3Aen', 'video?key=399%3A']) {
      void player.networking.request(fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, { uris: [`sabr://${track}`], headers: { Range: 'bytes=0-255' } }, {})
    }
    await vi.waitFor(() => expect(requestSegment.mock.calls).toMatchObject([[{ track: 'audio' }], [{ track: 'video' }]]))
    vi.restoreAllMocks()
    await controller.destroy()
  })

  it('leaves the picture out of the manifest when the sound plays alone, and then changes no quality', async () => {
    const formats = { videoFormats, audioFormats, selectedVideoKey: '399:', selectedAudioKey: '251:en' }
    const { api, controller, player } = await start(formats, undefined, false, { openOptions: { soundOnly: true } })
    expect(player.configs).toContainEqual(expect.objectContaining({ manifest: { disableVideo: true } }))
    expect(player.configs).toContainEqual(expect.objectContaining({ preferredAudioLabel: 'English (US) original' }))
    expect(player.configs.some(({ abr }) => (abr as { restrictions?: object } | undefined)?.restrictions)).toBe(false)
    const configs = player.configs.length
    await controller.selectQuality(1_080)
    await controller.selectQuality('auto')
    expect([player.configs.length, api.selectVideoFormat.mock.calls]).toEqual([configs, []])
    await controller.destroy()

    const next = await start(formats, undefined, false)
    expect(next.player.configs).toContainEqual(expect.objectContaining({ manifest: { disableVideo: false } }))
    await next.controller.destroy()
  })

  it('waits for in-flight init/index fetches to settle before switching audio tracks in Shaka', async () => {
    let resolveInit: (value: unknown) => void = () => {}
    const initPromise = new Promise((resolve) => { resolveInit = resolve })
    const { api, controller, player } = await start({
      videoFormats,
      audioFormats,
      selectedVideoKey: '399:',
      selectedAudioKey: '251:en',
    }, undefined, false)
    ;(api as unknown as { requestSegment: ReturnType<typeof vi.fn> }).requestSegment = vi.fn(() => initPromise)

    const enDrcTrack = { language: 'en-US', label: 'English (US) original (Stable Volume)', codecs: 'opus', roles: ['main', 'enhanced-audio-intelligibility'], active: false }
    const esTrack = { language: 'es', label: 'Spanish', codecs: 'opus', roles: ['alternate', 'dub'], active: false }
    player.audioTracks = [enDrcTrack, esTrack]
    player.variants = [
      { id: 2, height: 1_080, bandwidth: 2_131_000, audioId: 11, originalAudioId: '251-en-US.4-drc', originalVideoId: '399', language: 'en-US', label: 'English (US) original (Stable Volume)', audioCodec: 'opus', audioRoles: ['main', 'enhanced-audio-intelligibility'], active: true },
      { id: 3, height: 1_080, bandwidth: 2_130_000, audioId: 12, originalAudioId: '251-es.3', originalVideoId: '399', language: 'es', label: 'Spanish', audioCodec: 'opus', audioRoles: ['alternate', 'dub'], active: false },
    ]

    // Start an in-flight audio init fetch (simulating Shaka's createSegmentIndex() during an audio switch or seek)
    const req = { uris: ['sabr://audio?key=251%3Aen-drc'], headers: { Range: 'bytes=0-255' } }
    player.requestFilter!(fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, req, {})
    const scheme = fake.getScheme()!
    const op = scheme(req.uris[0], req, fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, () => {}, () => {}) as { promise: Promise<unknown> }

    const switching = controller.selectAudio('es.3', true)
    await new Promise((resolve) => setTimeout(resolve, 10))
    // Must not call selectAudioTrack while createSegmentIndex() init is still in flight
    expect(player.selectedAudioCalls).toEqual([])
    expect(api.selectAudioFormat).not.toHaveBeenCalled()

    resolveInit({
      generation: 0,
      track: 'audio',
      kind: 'init',
      formatKey: '251:en-drc',
      mimeType: 'audio/webm; codecs="opus"',
      elapsedMs: 1,
      end: false,
      data: new Uint8Array([1, 2, 3, 4]).buffer,
    })
    await op.promise
    await switching

    expect(api.selectAudioFormat).toHaveBeenCalledExactlyOnceWith('playback:1', '251:es')
    expect(player.selectedAudioCalls).toEqual([[esTrack, 0]])
  })

  it('waits across index retry backoff before switching audio or quality, does not hang on exhausted retries, and skips media retries', async () => {
    const audioSegment = (formatKey: string) => ({
      generation: 0,
      track: 'audio',
      kind: 'init' as const,
      formatKey,
      mimeType: 'audio/webm; codecs="opus"',
      elapsedMs: 1,
      end: false,
      data: new Uint8Array([1, 2, 3, 4]).buffer,
    })

    const defer = <T = void>() => {
      let resolve!: (value: T) => void
      let reject!: (error: Error) => void
      const promise = new Promise<T>((res, rej) => {
        resolve = res
        reject = rej
      })
      return { promise, resolve, reject }
    }

    const requestSegment = vi.fn()
    const { api, controller, player } = await start({
      videoFormats: [
        ...videoFormats,
        { key: '398:', itag: 398, mimeType: 'video/mp4; codecs="av01.0.05M.08"', bitrate: 1_200_000, width: 1_280, height: 720 },
      ],
      audioFormats,
      selectedVideoKey: '399:',
      selectedAudioKey: '251:en-drc',
    })
    ;(api as unknown as { requestSegment: typeof requestSegment }).requestSegment = requestSegment
    const enDrcTrack = { language: 'en-US', label: 'English (US) original (Stable Volume)', codecs: 'opus', roles: ['main', 'enhanced-audio-intelligibility'], active: false }
    const esTrack = { language: 'es', label: 'Spanish', codecs: 'opus', roles: ['alternate', 'dub'], active: false }
    player.audioTracks = [enDrcTrack, esTrack]
    player.variants = [
      { id: 1, height: 720, bandwidth: 1_200_000, audioId: 11, originalAudioId: '251-en-US.4-drc', originalVideoId: '398', language: 'en-US', label: 'English (US) original (Stable Volume)', audioCodec: 'opus', audioRoles: ['main', 'enhanced-audio-intelligibility'], active: false },
      { id: 2, height: 1_080, bandwidth: 2_131_000, audioId: 11, originalAudioId: '251-en-US.4-drc', originalVideoId: '399', language: 'en-US', label: 'English (US) original (Stable Volume)', audioCodec: 'opus', audioRoles: ['main', 'enhanced-audio-intelligibility'], active: true },
      { id: 3, height: 1_080, bandwidth: 2_130_000, audioId: 12, originalAudioId: '251-es.3', originalVideoId: '399', language: 'es', label: 'Spanish', audioCodec: 'opus', audioRoles: ['alternate', 'dub'], active: false },
    ]
    const SEGMENT = fake.shaka.net.NetworkingEngine.RequestType.SEGMENT

    // 1. selectAudio waits across a retry backoff timer between failed index attempt 1 and retried attempt 2
    const attempt1 = defer<unknown>()
    const backoff1 = defer()
    const attempt2 = defer<unknown>()
    requestSegment.mockImplementationOnce(() => attempt1.promise).mockImplementationOnce(() => attempt2.promise)
    player.retryPlans.push([null, () => backoff1.promise])
    const initOp1 = player.networking.request(SEGMENT, { uris: ['sabr://audio?key=251%3Aen-drc'], headers: { Range: 'bytes=0-255' } }, {})

    attempt1.reject(new Error('transient index error'))
    await new Promise((resolve) => setTimeout(resolve, 10))
    const switchingAudio = controller.selectAudio('es.3', true)
    await new Promise((resolve) => setTimeout(resolve, 10))
    // Must still wait during the retry backoff gap before calling selectAudioFormat / selectAudioTrack
    expect(api.selectAudioFormat).not.toHaveBeenCalled()
    expect(player.selectedAudioCalls).toEqual([])

    backoff1.resolve()
    attempt2.resolve(audioSegment('251:en-drc'))
    await initOp1.promise
    await switchingAudio
    expect(api.selectAudioFormat).toHaveBeenCalledExactlyOnceWith('playback:1', '251:es')
    expect(player.selectedAudioCalls).toEqual([[esTrack, 0]])

    // 2. selectQuality also waits across a retry backoff gap before calling selectVideoFormat / selectVariantTrack
    const qAttempt1 = defer<unknown>()
    const qBackoff = defer()
    const qAttempt2 = defer<unknown>()
    requestSegment.mockImplementationOnce(() => qAttempt1.promise).mockImplementationOnce(() => qAttempt2.promise)
    player.retryPlans.push([null, () => qBackoff.promise])
    const initOp2 = player.networking.request(SEGMENT, { uris: ['sabr://video?key=399%3A'], headers: { Range: 'bytes=0-255' } }, {})

    qAttempt1.reject(new Error('transient video index error'))
    await new Promise((resolve) => setTimeout(resolve, 10))
    const switchingQuality = controller.selectQuality(720)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(api.selectVideoFormat).not.toHaveBeenCalled()
    expect(player.selectedVariantCalls).toEqual([])

    qBackoff.resolve()
    qAttempt2.resolve({ ...audioSegment('399:'), track: 'video', mimeType: 'video/mp4' })
    await initOp2.promise
    await switchingQuality
    expect(api.selectVideoFormat).toHaveBeenCalledExactlyOnceWith('playback:1', '398:')
    expect(player.selectedVariantCalls).toHaveLength(1)

    // 3. Exhausted retries unblock selectAudio instead of hanging
    const eAttempt1 = defer<unknown>()
    const eBackoff = defer()
    const eAttempt2 = defer<unknown>()
    requestSegment.mockImplementationOnce(() => eAttempt1.promise).mockImplementationOnce(() => eAttempt2.promise)
    player.retryPlans.push([null, () => eBackoff.promise])
    const initOp3 = player.networking.request(SEGMENT, { uris: ['sabr://audio?key=251%3Aes'], headers: { Range: 'bytes=0-255' } }, {})
    const handledOp3 = initOp3.promise.catch((error: unknown) => error)

    eAttempt1.reject(new Error('attempt 1 failed'))
    await new Promise((resolve) => setTimeout(resolve, 10))
    const switchAfterExhausted = controller.selectAudio('en-US.4', false)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(player.selectedAudioCalls).toHaveLength(1)

    eBackoff.resolve()
    eAttempt2.reject(new Error('attempt 2 failed'))
    expect(await handledOp3).toBeTruthy()
    await switchAfterExhausted
    expect(api.selectAudioFormat).toHaveBeenLastCalledWith('playback:1', '251:en')

    // 4. Media segment retries do NOT block track switches
    const mAttempt1 = defer<unknown>()
    const mBackoff = defer()
    requestSegment.mockImplementationOnce(() => mAttempt1.promise)
    player.retryPlans.push([null, () => mBackoff.promise])
    const mediaOp = player.networking.request(
      SEGMENT,
      { uris: ['sabr://video?key=398%3A'], headers: {} },
      { segment: { getStartTime: () => 5 } },
    )
    mAttempt1.reject(new Error('media timeout'))
    await new Promise((resolve) => setTimeout(resolve, 10))
    await controller.selectAudio('es.3', true)
    expect(api.selectAudioFormat).toHaveBeenLastCalledWith('playback:1', '251:es')

    const handledMedia = mediaOp.promise.catch((error: unknown) => error)
    mBackoff.resolve()
    await handledMedia

    expect(player.networking.request).not.toBe(player.initialNetworkingRequest)
    await controller.destroy()
    expect(player.networking.request).toBe(player.initialNetworkingRequest)
  })

  // Shaka 4.16.37 counts a failed index against the stream it streams by then, and deadlocks with two updates on a track
  describe('an init a seek outdated', () => {
    const initSegment = { generation: 1, track: 'audio', kind: 'init', formatKey: '251:en-drc', mimeType: 'audio/webm; codecs="opus"', elapsedMs: 1, end: false, data: new Uint8Array([1, 2, 3, 4]).buffer }
    const cancelled = () => new Error('youtube: segment request cancelled')

    const setup = async () => {
      const started = await start({ videoFormats, audioFormats, selectedVideoKey: '399:', selectedAudioKey: '251:en' }, undefined, false)
      const scheme = fake.getScheme()!
      const ask = (uri: string, context: { segment?: unknown, stream?: unknown } = {}) => {
        const req = { uris: [uri], headers: { Range: 'bytes=0-255' } }
        started.player.requestFilter!(fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, req, context)
        return req
      }
      const send = (req: { uris: string[] }) =>
        (scheme(req.uris[0], req, fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, () => {}, () => {}) as { promise: Promise<{ data: ArrayBuffer }> }).promise
      const seek = (to: number) => {
        started.video.currentTime = to
        started.video.dispatchEvent(new Event('seeking'))
      }
      return { ...started, ask, send, seek }
    }

    const pending = () => {
      let settle: { resolve: (value: unknown) => void, reject: (error: Error) => void } = { resolve: () => {}, reject: () => {} }
      const promise = new Promise((resolve, reject) => { settle = { resolve, reject } })
      return { promise, settle: () => settle }
    }

    it('is asked again at the new generation and position while no newer update asked its track', async () => {
      const { api, ask, send, seek } = await setup()
      const first = pending()
      const requestSegment = vi.fn().mockImplementationOnce(() => first.promise).mockResolvedValue(initSegment)
      ;(api as unknown as { requestSegment: typeof requestSegment }).requestSegment = requestSegment
      const op = send(ask('sabr://audio?key=251%3Aen-drc'))
      seek(20)
      first.settle().reject(cancelled())
      expect((await op).data.byteLength).toBe(4)
      expect(requestSegment.mock.calls.map(([request]) => {
        const { generation, startTimeMs } = request as { generation: number, startTimeMs: number }
        return [generation, startTimeMs]
      })).toEqual([[0, 0], [1, 20_000]])

      // asked before the seek and sent after it, an init goes at once at the new generation and position
      const stale = ask('sabr://audio?key=251%3Aen-drc')
      seek(30)
      await send(stale)
      expect(requestSegment).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'init', generation: 2, startTimeMs: 30_000 }))
    })

    it('ends quietly once a newer update asked its track, cancelled or answered, and never restarts the player', async () => {
      const { api, onError, player, ask, send, seek } = await setup()
      const first = pending()
      const late = pending()
      const requestSegment = vi.fn()
        .mockImplementationOnce(() => first.promise)
        .mockImplementationOnce(() => late.promise)
        .mockResolvedValue(initSegment)
      ;(api as unknown as { requestSegment: typeof requestSegment }).requestSegment = requestSegment

      // cancelled after the seek's update asked the same init again
      const old = send(ask('sabr://audio?key=251%3Aen-drc'))
      seek(20)
      const newer = send(ask('sabr://audio?key=251%3Aen-drc'))
      first.settle().reject(cancelled())
      const ended = await old.catch((error: unknown) => error) as InstanceType<typeof fake.ShakaError>
      expect([ended.code, ended.severity]).toEqual([fake.ShakaError.Code.TIMEOUT, CRITICAL])
      late.settle().resolve(initSegment)
      expect((await newer).data.byteLength).toBe(4)
      player.dispatchEvent(Object.assign(new Event('error'), { detail: ended }))
      expect(onError).not.toHaveBeenCalled()

      // answered only after a seek and a newer init for the track (Spanish, after a track switch)
      const answered = pending()
      requestSegment.mockImplementationOnce(() => answered.promise)
      const drc = send(ask('sabr://audio?key=251%3Aen-drc'))
      seek(40)
      await send(ask('sabr://audio?key=251%3Aes'))
      answered.settle().resolve(initSegment)
      await expect(drc).rejects.toMatchObject({ code: fake.ShakaError.Code.TIMEOUT })
    })

    // WebM asks an update's index and init together, so one must never end the other's update
    it('keeps both inits of one update alive across a seek, and ends a retry that a newer update overtook', async () => {
      const { api, ask, send, seek } = await setup()
      const index = pending()
      const init = pending()
      const requestSegment = vi.fn()
        .mockImplementationOnce(() => index.promise)
        .mockImplementationOnce(() => init.promise)
        .mockResolvedValue(initSegment)
      ;(api as unknown as { requestSegment: typeof requestSegment }).requestSegment = requestSegment
      const indexOp = send(ask('sabr://audio?key=251%3Aes'))
      const initOp = send(ask('sabr://audio?key=251%3Aes'))
      seek(55)
      index.settle().reject(cancelled())
      init.settle().resolve(initSegment)
      expect((await indexOp).data.byteLength).toBe(4)
      expect((await initOp).data.byteLength).toBe(4)

      // a networking engine retry sends the old URL again, after the seek's update asked at the new generation
      const old = ask('sabr://audio?key=251%3Aes')
      seek(60)
      await send(ask('sabr://audio?key=251%3Aes'))
      await expect(send(old)).rejects.toMatchObject({ code: fake.ShakaError.Code.TIMEOUT })
    })

    // makeAbortDecision_ loads a switch's index while the only update fetches its init segment
    it('asks an outdated init segment again even when a later index load came for its track', async () => {
      const { api, ask, send, seek } = await setup()
      const segment = pending()
      const requestSegment = vi.fn().mockImplementationOnce(() => segment.promise).mockResolvedValue(initSegment)
      ;(api as unknown as { requestSegment: typeof requestSegment }).requestSegment = requestSegment
      const initOp = send(ask('sabr://video?key=400%3A', { stream: {} }))
      seek(55)
      await send(ask('sabr://video?key=401%3A'))
      segment.settle().reject(cancelled())
      expect((await initOp).data.byteLength).toBe(4)
      expect(requestSegment).toHaveBeenLastCalledWith(expect.objectContaining({ formatKey: '400:', generation: 1 }))
    })

    it('still drops outdated media, and fails an init the app cancelled with no seek since', async () => {
      const { api, ask, send, seek } = await setup()
      const requestSegment = vi.fn().mockRejectedValueOnce(cancelled()).mockResolvedValue(initSegment)
      ;(api as unknown as { requestSegment: typeof requestSegment }).requestSegment = requestSegment
      await expect(send(ask('sabr://audio?key=251%3Aen-drc'))).rejects.toMatchObject({ code: fake.ShakaError.Code.HTTP_ERROR })
      const staleMedia = ask('sabr://audio?key=251%3Aen-drc', { segment: { getStartTime: () => 0 } })
      seek(20)
      await expect(send(staleMedia)).rejects.toMatchObject({ code: fake.ShakaError.Code.OPERATION_ABORTED })
      expect(requestSegment).toHaveBeenCalledTimes(1)
    })
  })

  it('filters supported audio tracks using ManagedMediaSource when MediaSource is absent (iOS WebKit)', async () => {
    vi.unstubAllGlobals()
    vi.stubGlobal('devicePixelRatio', 1)
    vi.stubGlobal('document', { documentElement: { dataset: {} }, visibilityState: 'visible' })
    vi.stubGlobal('ManagedMediaSource', { isTypeSupported: (mime: string) => mime.includes('mp4') })

    const iosAudioFormats = [
      { key: '251:fr', itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, audioTrackId: 'fr.3', audioTrackName: 'French', language: 'fr' },
      { key: '251:en-drc', itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 131_000, audioTrackId: 'en-US.4', audioTrackName: 'English (US) original', language: 'en-US', isOriginal: true, isDrc: true },
      { key: '140:es', itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000, audioTrackId: 'es.3', audioTrackName: 'Spanish', language: 'es' },
      { key: '140:en', itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000, audioTrackId: 'en-US.4', audioTrackName: 'English (US) original', language: 'en-US', isOriginal: true },
    ]
    const { api, controller, player } = await start({
      videoFormats,
      audioFormats: iosAudioFormats,
      selectedVideoKey: '399:',
      selectedAudioKey: '140:en',
    }, undefined, false)

    expect(controller.audioTracks.map((track) => track.id)).toEqual(['en-US.4', 'es.3'])
    expect(controller.hasDrc('en-US.4')).toBe(false)

    const esTrack = { language: 'es', label: 'Spanish', codecs: 'mp4a.40.2', roles: ['alternate', 'dub'], active: false }
    player.audioTracks = [
      { language: 'en-US', label: 'English (US) original', codecs: 'mp4a.40.2', roles: ['main'], active: true },
      esTrack,
    ]
    await controller.selectAudio('es.3', false)
    expect(api.selectAudioFormat).toHaveBeenCalledWith('playback:1', '140:es')
  })

  it('aligns opening preferences and ABR or manual audio track switches to stereo when 5.1 surround shares metadata', async () => {
    const stereoAndSurround = [
      { key: '258:en', itag: 258, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 384_000, audioChannels: 6, audioTrackId: 'en-US.4', audioTrackName: 'English (US) original', language: 'en-US', isOriginal: true },
      { key: '140:en', itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000, audioChannels: 2, audioTrackId: 'en-US.4', audioTrackName: 'English (US) original', language: 'en-US', isOriginal: true },
      { key: '258:en-drc', itag: 258, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 384_000, audioChannels: 6, audioTrackId: 'en-US.4', audioTrackName: 'English (US) original', language: 'en-US', isOriginal: true, isDrc: true },
      { key: '140:en-drc', itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000, audioChannels: 2, audioTrackId: 'en-US.4', audioTrackName: 'English (US) original', language: 'en-US', isOriginal: true, isDrc: true },
      { key: '258:es', itag: 258, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 384_000, audioChannels: 6, audioTrackId: 'es.3', audioTrackName: 'Spanish', language: 'es' },
      { key: '140:es', itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000, audioChannels: 2, audioTrackId: 'es.3', audioTrackName: 'Spanish', language: 'es' },
    ]
    const { api, controller, player } = await start({
      videoFormats,
      audioFormats: stereoAndSurround,
      selectedVideoKey: '399:',
      selectedAudioKey: '140:en',
    }, undefined, false)

    expect(player.configs).toContainEqual(expect.objectContaining({
      preferredAudioLanguage: 'en-US',
      preferredAudioRole: 'main',
      preferredAudioLabel: 'English (US) original',
      preferredAudioChannelCount: 2,
    }))

    const enSurround = { language: 'en-US', label: 'English (US) original', codecs: 'mp4a.40.2', roles: ['main'], channelsCount: 6, active: false }
    const enStereo = { language: 'en-US', label: 'English (US) original', codecs: 'mp4a.40.2', roles: ['main'], channelsCount: 2, active: true }
    const enDrcSurround = { language: 'en-US', label: 'English (US) original (Stable Volume)', codecs: 'mp4a.40.2', roles: ['main', 'enhanced-audio-intelligibility'], channelsCount: 6, active: false }
    const enDrcStereo = { language: 'en-US', label: 'English (US) original (Stable Volume)', codecs: 'mp4a.40.2', roles: ['main', 'enhanced-audio-intelligibility'], channelsCount: 2, active: false }
    const esSurround = { language: 'es', label: 'Spanish', codecs: 'mp4a.40.2', roles: ['alternate', 'dub'], channelsCount: 6, active: false }
    const esStereo = { language: 'es', label: 'Spanish', codecs: 'mp4a.40.2', roles: ['alternate', 'dub'], channelsCount: 2, active: false }
    player.audioTracks = [enSurround, enStereo, enDrcSurround, enDrcStereo, esSurround, esStereo]
    player.variants = [
      { id: 1, height: 1_080, bandwidth: 2_384_000, audioId: 20, originalAudioId: '258-en-US.4', originalVideoId: '399', language: 'en-US', label: 'English (US) original', audioCodec: 'mp4a.40.2', audioRoles: ['main'], channelsCount: 6, active: false },
      { id: 2, height: 1_080, bandwidth: 2_128_000, audioId: 21, originalAudioId: '140-en-US.4', originalVideoId: '399', language: 'en-US', label: 'English (US) original', audioCodec: 'mp4a.40.2', audioRoles: ['main'], channelsCount: 2, active: true },
      { id: 3, height: 1_080, bandwidth: 2_384_000, audioId: 22, originalAudioId: '258-en-US.4-drc', originalVideoId: '399', language: 'en-US', label: 'English (US) original (Stable Volume)', audioCodec: 'mp4a.40.2', audioRoles: ['main', 'enhanced-audio-intelligibility'], channelsCount: 6, active: false },
      { id: 4, height: 1_080, bandwidth: 2_128_000, audioId: 23, originalAudioId: '140-en-US.4-drc', originalVideoId: '399', language: 'en-US', label: 'English (US) original (Stable Volume)', audioCodec: 'mp4a.40.2', audioRoles: ['main', 'enhanced-audio-intelligibility'], channelsCount: 2, active: false },
      { id: 5, height: 1_080, bandwidth: 2_384_000, audioId: 24, originalAudioId: '258-es.3', originalVideoId: '399', language: 'es', label: 'Spanish', audioCodec: 'mp4a.40.2', audioRoles: ['alternate', 'dub'], channelsCount: 6, active: false },
      { id: 6, height: 1_080, bandwidth: 2_128_000, audioId: 25, originalAudioId: '140-es.3', originalVideoId: '399', language: 'es', label: 'Spanish', audioCodec: 'mp4a.40.2', audioRoles: ['alternate', 'dub'], channelsCount: 2, active: false },
    ]

    await controller.selectAudio('en-US.4', true)
    expect(api.selectAudioFormat).toHaveBeenLastCalledWith('playback:1', '140:en-drc')
    expect(player.selectedAudioCalls.at(-1)).toEqual([enDrcStereo, 1])

    await controller.selectQuality(1_080)
    await controller.selectAudio('es.3', true)
    expect(api.selectAudioFormat).toHaveBeenLastCalledWith('playback:1', '140:es')
    expect(player.selectedVariantCalls.at(-1)?.[0]).toMatchObject({ id: 6, originalAudioId: '140-es.3', channelsCount: 2 })
    await controller.destroy()
  })
})

describe('preloading without autoplay in Shaka', () => {
  beforeEach(() => {
    vi.stubGlobal('devicePixelRatio', 1)
    vi.stubGlobal('document', { documentElement: { dataset: {} }, visibilityState: 'visible' })
    vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('buffers with the requested bufferingGoal without calling video.play until controller.play runs', async () => {
    const { video, controller, player } = await start({}, undefined, undefined, { autoPlay: false, bufferingGoal: 4 })
    expect(player.configs[0]).toMatchObject({ streaming: { bufferingGoal: 4 } })
    expect(video.play).not.toHaveBeenCalled()

    await controller.play()
    expect(video.play).toHaveBeenCalledOnce()
  })

  it('falls back to muted playback when play is blocked, but ignores AbortError from pause', async () => {
    let calls = 0
    const blocked = await start({}, undefined, undefined, {
      autoPlay: false,
      bufferingGoal: 4,
      play: async () => {
        calls += 1
        if (calls === 1) throw new DOMException('blocked', 'NotAllowedError')
      },
    })
    await blocked.controller.play()
    expect(blocked.video.muted).toBe(true)
    expect(blocked.onAutoplayMuted).toHaveBeenCalledOnce()
    expect(blocked.video.play).toHaveBeenCalledTimes(2)

    const aborted = await start({}, undefined, undefined, {
      autoPlay: false,
      bufferingGoal: 4,
      play: async () => {
        throw new DOMException('interrupted by pause', 'AbortError')
      },
    })
    await aborted.controller.play()
    expect(aborted.video.muted).toBe(false)
    expect(aborted.onAutoplayMuted).not.toHaveBeenCalled()
    expect(aborted.video.play).toHaveBeenCalledOnce()
  })

  it('does not start playback if controller.play is called after destroy', async () => {
    const { video, controller } = await start({}, undefined, undefined, { autoPlay: false, bufferingGoal: 4 })
    await controller.destroy()
    await controller.play()
    expect(video.play).not.toHaveBeenCalled()
  })
})

describe('unmuted autoplay fallback in Shaka', () => {
  beforeEach(() => {
    vi.stubGlobal('devicePixelRatio', 1)
    vi.stubGlobal('document', { documentElement: { dataset: {} }, visibilityState: 'visible' })
    vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([false, true])('reports an unsupported source without trying to fix it by muting (muted: %s)', async muted => {
    const error = new DOMException('Unsupported source', 'NotSupportedError')
    const play = vi.fn(async () => { throw error })
    const { video, controller, onError, onAutoplayMuted, onAutoplayRefused } = await start({}, undefined, undefined, { play, muted })
    expect(onError).toHaveBeenCalledExactlyOnceWith(error)
    expect(play).toHaveBeenCalledOnce()
    expect(video.muted).toBe(muted)
    expect(onAutoplayMuted).not.toHaveBeenCalled()
    expect(onAutoplayRefused).not.toHaveBeenCalled()
    await controller.destroy()
  })

  it('reports the real media error when a muted attempt fails after an autoplay denial', async () => {
    const error = new Error('Decoder stopped')
    const play = vi.fn<() => Promise<void>>()
      .mockRejectedValueOnce(new DOMException('Blocked', 'NotAllowedError'))
      .mockRejectedValueOnce(error)
    const { video, controller, onError, onAutoplayRefused } = await start({}, undefined, undefined, { play, autoPlay: false })
    await controller.play()
    expect(play).toHaveBeenCalledTimes(2)
    expect(onError).toHaveBeenCalledExactlyOnceWith(error)
    expect(onAutoplayRefused).not.toHaveBeenCalled()
    expect(video.muted).toBe(false)
    await controller.destroy()
  })

  it('ignores a play error from a player that no longer owns the video', async () => {
    const pending = Promise.withResolvers<void>()
    const { video, controller, onError } = await start({}, undefined, undefined, { play: () => pending.promise, autoPlay: false })
    const opening = controller.play()
    await controller.destroy()
    pending.reject(new DOMException('Old source', 'NotSupportedError'))
    await opening
    expect(onError).not.toHaveBeenCalled()
    expect(video.muted).toBe(false)
  })

  it.each(['NotAllowedError', 'NotSupportedError'])('ignores a late %s after a preloaded slide starts playing again', async name => {
    const first = Promise.withResolvers<void>()
    const play = vi.fn<() => Promise<void>>().mockReturnValueOnce(first.promise).mockResolvedValue(undefined)
    const { video, controller, onError, onAutoplayMuted } = await start({}, undefined, undefined, { play, autoPlay: false })
    const activation = new AbortController()
    const pending = controller.play(activation.signal)
    activation.abort()
    await controller.play()
    first.reject(new DOMException('Earlier attempt', name))
    await pending
    expect(play).toHaveBeenCalledTimes(2)
    expect(video.muted).toBe(false)
    expect(onAutoplayMuted).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
    await controller.destroy()
  })

  it('mutes the video, invokes onAutoplayMuted, and retries play on VOD NotAllowedError', async () => {
    let calls = 0
    const play = vi.fn(async () => {
      calls += 1
      if (calls === 1) throw Object.assign(new Error('autoplay blocked'), { name: 'NotAllowedError' })
    })
    const { video, onAutoplayMuted, onAutoplayRefused, controller } = await start({}, undefined, undefined, { play })
    expect(video.muted).toBe(true)
    expect(onAutoplayMuted).toHaveBeenCalledOnce()
    expect(onAutoplayRefused).not.toHaveBeenCalled()
    expect(play).toHaveBeenCalledTimes(2)
    await controller.destroy()
  })

  it.each([
    ['with its sound', false],
    ['as the viewer muted it', true],
  ])('leaves a video that may not start without sound either to a press, %s', async (_, muted) => {
    const play = vi.fn(async () => {
      throw Object.assign(new Error('autoplay blocked'), { name: 'NotAllowedError' })
    })
    const { video, onAutoplayRefused, controller } = await start({}, undefined, undefined, { play, muted })
    expect(onAutoplayRefused).toHaveBeenCalledOnce()
    expect(video.muted).toBe(muted)
    await controller.destroy()
  })

  it('stays silent when a pause comes between the two tries', async () => {
    let calls = 0
    const play = vi.fn(async () => {
      calls += 1
      throw Object.assign(new Error('not now'), { name: calls === 1 ? 'NotAllowedError' : 'AbortError' })
    })
    const { video, onAutoplayRefused, controller } = await start({}, undefined, undefined, { play })
    expect(video.muted).toBe(true)
    expect(onAutoplayRefused).not.toHaveBeenCalled()
    await controller.destroy()
  })

  it('mutes the video and invokes onAutoplayMuted for live streams when unmuted play is blocked', async () => {
    let calls = 0
    const play = vi.fn(async () => {
      calls += 1
      if (calls === 1) throw Object.assign(new Error('autoplay blocked'), { name: 'NotAllowedError' })
    })
    const { video, onAutoplayMuted, controller } = await start({ isLive: true }, undefined, undefined, { play })
    await vi.waitFor(() => expect(onAutoplayMuted).toHaveBeenCalledOnce())
    expect(video.muted).toBe(true)
    expect(play).toHaveBeenCalledTimes(2)
    await controller.destroy()
  })

  it('does not invoke onAutoplayMuted when unmuted play succeeds', async () => {
    const play = vi.fn(async () => {})
    const { video, onAutoplayMuted, controller } = await start({}, undefined, undefined, { play })
    expect(video.muted).toBe(false)
    expect(onAutoplayMuted).not.toHaveBeenCalled()
    expect(play).toHaveBeenCalledOnce()
    await controller.destroy()
  })

  it('does not invoke onAutoplayMuted when the video started muted', async () => {
    const play = vi.fn(async () => {
      throw Object.assign(new Error('autoplay blocked'), { name: 'NotAllowedError' })
    })
    const { video, onAutoplayMuted, controller } = await start({}, undefined, undefined, { play, muted: true })
    expect(video.muted).toBe(true)
    expect(onAutoplayMuted).not.toHaveBeenCalled()
    expect(play).toHaveBeenCalledOnce()
    await controller.destroy()
  })

  it('ignores AbortError from play() without muting or invoking onAutoplayMuted', async () => {
    const play = vi.fn(async () => {
      throw Object.assign(new Error('play interrupted'), { name: 'AbortError' })
    })
    const { video, onAutoplayMuted, controller } = await start({}, undefined, undefined, { play })
    expect(video.muted).toBe(false)
    expect(onAutoplayMuted).not.toHaveBeenCalled()
    expect(play).toHaveBeenCalledOnce()
    await controller.destroy()
  })
})

describe('startup ABR alignment and cache reporting in Shaka', () => {
  const videoFormats = [
    { key: '398:', itag: 398, mimeType: 'video/mp4; codecs="av01.0.05M.08"', bitrate: 800_000, width: 1_280, height: 720 },
    { key: '399:', itag: 399, mimeType: 'video/mp4; codecs="av01.0.08M.08"', bitrate: 2_000_000, width: 1_920, height: 1_080 },
  ]
  const audioFormats = [
    { key: '251:', itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000 },
  ]

  beforeEach(() => {
    vi.stubGlobal('devicePixelRatio', 1)
    vi.stubGlobal('document', { documentElement: { dataset: {} }, visibilityState: 'visible' })
    vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('marks 0 ms cached segments fromCache without poisoning ABR bandwidth, and reports real media downloads', async () => {
    const setItem = vi.fn()
    vi.stubGlobal('localStorage', { setItem })
    const { api, controller, player } = await start({
      videoFormats,
      audioFormats,
      selectedVideoKey: '398:',
      selectedAudioKey: '251:',
    })
    const requestSegment = vi.fn()
      .mockResolvedValueOnce({ generation: 0, track: 'video', kind: 'init', formatKey: '398:', mimeType: 'video/mp4', elapsedMs: 0, end: false, data: new Uint8Array(64).buffer })
      .mockResolvedValueOnce({ generation: 0, track: 'video', kind: 'init', formatKey: '398:', mimeType: 'video/mp4', elapsedMs: 90, end: false, data: new Uint8Array(64).buffer })
      .mockResolvedValueOnce({ generation: 0, track: 'video', kind: 'media', formatKey: '398:', mimeType: 'video/mp4', elapsedMs: 0, end: false, data: new Uint8Array(1024).buffer })
      .mockResolvedValueOnce({ generation: 0, track: 'video', kind: 'media', formatKey: '398:', mimeType: 'video/mp4', elapsedMs: 120, end: false, data: new Uint8Array(2048).buffer })
      .mockResolvedValueOnce({ generation: 0, track: 'audio', kind: 'media', formatKey: '251:', mimeType: 'audio/webm', elapsedMs: 400, end: false, data: new Uint8Array(4096).buffer })
      .mockResolvedValueOnce({ generation: 0, track: 'video', kind: 'media', formatKey: '398:', mimeType: 'video/mp4', elapsedMs: 240, end: false, data: new Uint8Array(300_000).buffer })
    ;(api as unknown as { requestSegment: typeof requestSegment }).requestSegment = requestSegment

    const scheme = fake.getScheme()!
    const run = async (media: boolean, track: 'video' | 'audio' = 'video', key = '398%3A') => {
      const req = { uris: [`sabr://${track}?key=${key}`], headers: {} }
      player.requestFilter!(fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, req, media ? { segment: { getStartTime: () => 0 } } : {})
      const progress = vi.fn()
      const op = scheme(req.uris[0], req, fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, progress, () => {}) as { promise: Promise<{ fromCache: boolean, timeMs: number }> }
      return { res: await op.promise, progress }
    }

    const initHit = await run(false)
    expect(initHit.res.fromCache).toBe(true)
    expect(initHit.progress).not.toHaveBeenCalled()

    const initMiss = await run(false)
    expect(initMiss.res.fromCache).toBe(true)
    expect(initMiss.progress).not.toHaveBeenCalled()

    const cachedMedia = await run(true)
    expect(cachedMedia.res.fromCache).toBe(true)
    expect(cachedMedia.progress).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()

    const liveMedia = await run(true)
    expect(liveMedia.res.fromCache).toBe(false)
    expect(liveMedia.res.timeMs).toBe(120)
    expect(liveMedia.progress).toHaveBeenCalledExactlyOnceWith(120, 2048, 0)

    const audioMedia = await run(true, 'audio', '251%3A')
    expect(audioMedia.res.fromCache).toBe(true)
    expect(audioMedia.progress).not.toHaveBeenCalled()
    // for the opening of the next video, the player's own estimate, since that small segment came at 137 kbit/s
    expect(setItem).toHaveBeenCalledExactlyOnceWith('yt-client:line-speed', '10000000')
    // or how the segments themselves came, after one that got stuck
    player.getStats = () => ({ estimatedBandwidth: 424_000 })
    await run(true)
    expect(setItem).toHaveBeenLastCalledWith('yt-client:line-speed', '4081920')
    await controller.destroy()
  })

  it('aligns opening VOD format with prewarmStart and unlocks ABR once loadeddata fires', async () => {
    const { video, controller, player } = await start({
      videoFormats,
      audioFormats,
      selectedVideoKey: '398:',
      selectedAudioKey: '251:',
    })
    expect(player.configs[0]).toMatchObject({
      abr: expect.objectContaining({
        restrictToElementSize: true,
        useNetworkInformation: false,
        defaultBandwidthEstimate: 2_000_000,
      }),
    })
    expect(player.configs).toContainEqual(expect.objectContaining({
      preferredVideoCodecs: ['av01'],
      abr: expect.objectContaining({
        restrictToElementSize: false,
        restrictions: { minHeight: 720, maxHeight: 720 },
      }),
    }))
    video.dispatchEvent(new Event('loadeddata'))
    expect(player.configs.at(-1)).toEqual({
      abr: { restrictToElementSize: true, restrictions: { minHeight: 0, maxHeight: Infinity } },
    })
    await controller.destroy()
  })

  it('keeps ABR enabled during load for pinned portrait Shorts using Shaka short-side height restrictions, then disables ABR after load', async () => {
    const portraitFormats = [
      { key: '399:', itag: 399, mimeType: 'video/mp4; codecs="av01.0.09M.08"', bitrate: 2_000_000, width: 1_080, height: 1_350 },
    ]
    const api = {
      openPlayback: vi.fn(async () => ({
        id: 'playback:1',
        isLive: false,
        manifest: '<MPD/>',
        videoFormats: portraitFormats,
        audioFormats,
        selectedVideoKey: '399:',
        selectedAudioKey: '251:',
        storyboards: [],
        captionTracks: [],
        translationLanguages: [],
        endScreen: [],
      })),
      closePlayback: vi.fn(async () => {}),
      selectVideoFormat: vi.fn(async () => {}),
      selectAudioFormat: vi.fn(async () => {}),
      endScreen: vi.fn(async () => []),
    }
    const video = Object.assign(new EventTarget(), {
      getBoundingClientRect: () => ({ height: 720 }),
      play: vi.fn(async () => {}),
      currentTime: 0,
      paused: false,
      muted: false,
      videoHeight: 1_350,
      buffered: { length: 1, start: () => 0, end: () => 10 },
    })
    const controller = await startShakaPlayback({
      api: api as unknown as FrameApi,
      video: video as unknown as HTMLVideoElement,
      videoId: 'short-1',
      startTime: 0,
      autoPlay: false,
      pinVideoFormat: true,
      signal: new AbortController().signal,
      onError: vi.fn(),
    })
    const player = fake.players.at(-1)!
    const openingConfig = player.configs.find((config) => 'preferredVideoCodecs' in config)
    expect(openingConfig).toMatchObject({
      preferredVideoCodecs: ['av01'],
      abr: { enabled: true, restrictToElementSize: false, restrictions: { minHeight: 1_080, maxHeight: 1_080 } },
    })
    expect(player.configs.at(-1)).toEqual({
      abr: { enabled: false, restrictToElementSize: false, restrictions: { minHeight: 0, maxHeight: Infinity } },
    })
    await controller.destroy()
  })

  it('falls back to the highest available tier when selectQuality receives an unavailable preference', async () => {
    const formats = [
      { key: '299:', itag: 299, mimeType: 'video/mp4; codecs="avc1.640028"', bitrate: 4_000_000, width: 1_920, height: 1_080 },
      { key: '136:', itag: 136, mimeType: 'video/mp4; codecs="avc1.4d401f"', bitrate: 2_000_000, width: 1_280, height: 720 },
    ]
    const { api, controller, player } = await start({
      videoFormats: formats,
      audioFormats,
      selectedVideoKey: '136:',
      selectedAudioKey: '251:',
    })
    player.variants = [
      { active: true, audioId: 1, height: 720, bandwidth: 2_000_000 },
      { active: false, audioId: 1, height: 1_080, bandwidth: 4_000_000 },
    ]

    expect(controller.heights).toEqual([1_080, 720])
    await controller.selectQuality(2_160)

    expect(api.selectVideoFormat).toHaveBeenCalledWith('playback:1', '299:')
    expect(player.abrEnabled).toBe(false)
    expect(player.selectedVariantCalls).toContainEqual([
      expect.objectContaining({ height: 1_080 }),
      true,
      1,
    ])
    await controller.destroy()
  })

  it('clears buffer with safe margin when manually downgrading quality so videoHeight updates promptly', async () => {
    const formats = [
      { key: '313:', itag: 313, mimeType: 'video/mp4; codecs="vp09.00.51.08"', bitrate: 18_000_000, width: 3_840, height: 2_160 },
      { key: '136:', itag: 136, mimeType: 'video/mp4; codecs="avc1.4d401f"', bitrate: 2_000_000, width: 1_280, height: 720 },
    ]
    const { api, controller, player, video } = await start({
      videoFormats: formats,
      audioFormats,
      selectedVideoKey: '313:',
      selectedAudioKey: '251:',
    })
    ;(video as { videoHeight: number }).videoHeight = 2_160
    player.variants = [
      { active: true, audioId: 1, height: 2_160, bandwidth: 18_000_000 },
      { active: false, audioId: 1, height: 720, bandwidth: 2_000_000 },
    ]

    await controller.selectQuality(720)

    expect(api.selectVideoFormat).toHaveBeenCalledWith('playback:1', '136:')
    expect(player.abrEnabled).toBe(false)
    expect(player.selectedVariantCalls.at(-1)).toEqual([
      expect.objectContaining({ height: 720 }),
      true,
      1,
    ])
    await controller.destroy()
  })

  it('aborts an in-flight high-bitrate video media request immediately on manual selectQuality', async () => {
    const formats = [
      { key: '313:', itag: 313, mimeType: 'video/webm; codecs="vp9"', bitrate: 18_000_000, width: 3_840, height: 2_160 },
      { key: '398:', itag: 398, mimeType: 'video/mp4; codecs="av01.0.05M.08"', bitrate: 900_000, width: 1_280, height: 720 },
    ]
    const { api, controller, player } = await start({
      videoFormats: formats,
      audioFormats,
      selectedVideoKey: '313:',
      selectedAudioKey: '251:',
    })
    player.variants = [
      { active: true, audioId: 1, height: 2_160, bandwidth: 18_000_000, originalVideoId: '313' },
      { active: false, audioId: 1, height: 720, bandwidth: 900_000, originalVideoId: '398' },
    ]
    ;(api as unknown as { requestSegment: ReturnType<typeof vi.fn>, cancelSegment: ReturnType<typeof vi.fn> }).requestSegment = vi.fn(() => new Promise(() => {}))
    ;(api as unknown as { cancelSegment: ReturnType<typeof vi.fn> }).cancelSegment = vi.fn(async () => {})

    const scheme = fake.getScheme()!
    const req = { uris: ['sabr://video?key=313%3A'], headers: {} }
    player.requestFilter!(fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, req, { segment: { getStartTime: () => 0 } })
    const inFlight = scheme(req.uris[0], req, fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, () => {}, () => {}) as { promise: Promise<unknown> }
    const rejection = inFlight.promise.catch((error: unknown) => error)

    await controller.selectQuality(720)
    const err = await rejection
    expect(err).toMatchObject({ code: fake.ShakaError.Code.OPERATION_ABORTED })
    expect(api.selectVideoFormat).toHaveBeenCalledWith('playback:1', '398:')
    await controller.destroy()
  })

  it('steps down a stalled pinned 2160p playback after 8s, aborts in-flight 4K media, and calls onQualityFallback without saving auto', async () => {
    vi.useFakeTimers()
    const formats = [
      { key: '313:', itag: 313, mimeType: 'video/webm; codecs="vp9"', bitrate: 18_000_000, width: 3_840, height: 2_160 },
      { key: '399:', itag: 399, mimeType: 'video/mp4; codecs="av01.0.08M.08"', bitrate: 2_000_000, width: 1_920, height: 1_080 },
      { key: '398:', itag: 398, mimeType: 'video/mp4; codecs="av01.0.05M.08"', bitrate: 900_000, width: 1_280, height: 720 },
    ]
    const onQualityFallback = vi.fn()
    const { api, controller, player } = await start(
      {
        videoFormats: formats,
        audioFormats,
        selectedVideoKey: '313:',
        selectedAudioKey: '251:',
      },
      undefined,
      undefined,
      {
        pinVideoFormat: true,
        autoPlay: false,
        readyState: 1,
        onQualityFallback,
      },
    )
    player.variants = [
      { active: true, audioId: 1, height: 2_160, bandwidth: 18_000_000, originalVideoId: '313' },
      { active: false, audioId: 1, height: 1_080, bandwidth: 2_000_000, originalVideoId: '399' },
      { active: false, audioId: 1, height: 720, bandwidth: 900_000, originalVideoId: '398' },
    ]
    ;(api as unknown as { requestSegment: ReturnType<typeof vi.fn>, cancelSegment: ReturnType<typeof vi.fn> }).requestSegment = vi.fn(() => new Promise(() => {}))
    ;(api as unknown as { cancelSegment: ReturnType<typeof vi.fn> }).cancelSegment = vi.fn(async () => {})

    player.dispatchEvent(Object.assign(new Event('buffering'), { buffering: true }))
    const scheme = fake.getScheme()!
    const req = { uris: ['sabr://video?key=313%3A'], headers: {} }
    player.requestFilter!(fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, req, { segment: { getStartTime: () => 0 } })
    const inFlight = scheme(req.uris[0], req, fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, () => {}, () => {}) as { promise: Promise<unknown> }
    const rejection = inFlight.promise.catch((error: unknown) => error)

    await vi.advanceTimersByTimeAsync(9_000)

    const err = await rejection
    expect(err).toMatchObject({ code: fake.ShakaError.Code.OPERATION_ABORTED })
    expect(api.selectVideoFormat).toHaveBeenCalledWith('playback:1', '399:')
    // ABR stays disabled through selectVariantTrack until the first fallback video media segment is delivered
    expect(player.configs.at(-1)).toMatchObject({
      abr: expect.objectContaining({
        enabled: false,
        restrictToElementSize: false,
      }),
    })
    expect(player.selectedVariantCalls.at(-1)).toEqual([
      expect.objectContaining({ height: 1_080 }),
      true,
      0,
    ])
    expect(onQualityFallback).toHaveBeenCalledExactlyOnceWith(1_080)

    ;(api as unknown as { requestSegment: ReturnType<typeof vi.fn> }).requestSegment = vi.fn().mockResolvedValueOnce({
      generation: 0, track: 'video', kind: 'media', formatKey: '399:', mimeType: 'video/mp4', elapsedMs: 120, end: false, data: new Uint8Array(2048).buffer,
    })
    const nextReq = { uris: ['sabr://video?key=399%3A'], headers: {} }
    player.requestFilter!(fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, nextReq, { segment: { getStartTime: () => 10 } })
    const nextOp = scheme(nextReq.uris[0], nextReq, fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, () => {}, () => {}) as { promise: Promise<unknown> }
    await nextOp.promise
    expect(player.configs.at(-1)).toMatchObject({
      abr: expect.objectContaining({
        enabled: true,
        restrictToElementSize: false,
        restrictions: { minHeight: 0, maxHeight: 1_080 },
      }),
    })
    vi.useRealTimers()
    await controller.destroy()
  })

  it('serializes overlapping selectQuality calls so auto supersedes an in-flight manual pick cleanly', async () => {
    const formats = [
      { key: '313:', itag: 313, mimeType: 'video/webm; codecs="vp9"', bitrate: 18_000_000, width: 3_840, height: 2_160 },
      { key: '399:', itag: 399, mimeType: 'video/mp4; codecs="av01.0.08M.08"', bitrate: 2_000_000, width: 1_920, height: 1_080 },
    ]
    const { api, controller, player } = await start(
      {
        videoFormats: formats,
        audioFormats,
        selectedVideoKey: '313:',
        selectedAudioKey: '251:',
      },
      undefined,
      undefined,
      { pinVideoFormat: true },
    )
    player.variants = [
      { active: true, audioId: 1, height: 2_160, bandwidth: 18_000_000, originalVideoId: '313' },
      { active: false, audioId: 1, height: 1_080, bandwidth: 2_000_000, originalVideoId: '399' },
    ]
    let releaseSelect!: () => void
    ;(api as unknown as { selectVideoFormat: ReturnType<typeof vi.fn> }).selectVideoFormat = vi.fn(
      () => new Promise<void>((resolve) => { releaseSelect = resolve }),
    )

    const first = controller.selectQuality(1_080)
    await vi.waitFor(() => expect(api.selectVideoFormat).toHaveBeenCalledOnce())
    const second = controller.selectQuality('auto')
    expect(player.selectedVariantCalls).toHaveLength(0)

    releaseSelect()
    await Promise.all([first, second])

    expect(player.selectedVariantCalls).toHaveLength(0)
    expect(player.abrEnabled).toBe(true)
    expect(player.configs.at(-1)).toEqual({
      abr: { enabled: true, restrictToElementSize: true, restrictions: { minHeight: 0, maxHeight: Infinity } },
    })
    await controller.destroy()
  })

  it('preserves fallback abrMaxHeight cap when unlocking after loadeddata on restart and on startTime > 0', async () => {
    const formats = [
      { key: '313:', itag: 313, mimeType: 'video/webm; codecs="vp9"', bitrate: 18_000_000, width: 3_840, height: 2_160 },
      { key: '399:', itag: 399, mimeType: 'video/mp4; codecs="av01.0.08M.08"', bitrate: 2_000_000, width: 1_920, height: 1_080 },
    ]
    const { video, controller, player } = await start(
      {
        videoFormats: formats,
        audioFormats,
        selectedVideoKey: '399:',
        selectedAudioKey: '251:',
      },
      undefined,
      undefined,
      { pinVideoFormat: false, abrMaxHeight: 1_080 },
    )
    video.dispatchEvent(new Event('loadeddata'))
    expect(player.configs.at(-1)).toEqual({
      abr: { enabled: true, restrictToElementSize: false, restrictions: { minHeight: 0, maxHeight: 1_080 } },
    })
    await controller.destroy()

    const mid = await start(
      {
        videoFormats: formats,
        audioFormats,
        selectedVideoKey: '399:',
        selectedAudioKey: '251:',
      },
      undefined,
      undefined,
      { startTime: 10, pinVideoFormat: false, abrMaxHeight: 1_080 },
    )
    expect(mid.api.openPlayback).toHaveBeenCalledWith('video-1', 720, 'params-1', undefined, { startTimeMs: 10_000 })
    expect(mid.player.configs).toContainEqual(expect.objectContaining({
      preferredVideoCodecs: ['av01'],
      abr: expect.objectContaining({
        restrictToElementSize: false,
        restrictions: { minHeight: 1_080, maxHeight: 1_080 },
      }),
    }))
    mid.video.dispatchEvent(new Event('loadeddata'))
    expect(mid.player.configs.at(-1)).toEqual({
      abr: { enabled: true, restrictToElementSize: false, restrictions: { minHeight: 0, maxHeight: 1_080 } },
    })
    await mid.controller.destroy()
  })

  it('does not count the initial 30-minute seek or a stalled clock as playback', async () => {
    const mark = vi.spyOn(perf, 'markStartup')
    const { video, controller } = await start({}, undefined, undefined, { startTime: 1800, readyState: 2 })
    try {
      video.currentTime = 1800
      video.dispatchEvent(new Event('timeupdate'))
      video.dispatchEvent(new Event('timeupdate'))
      expect(mark).not.toHaveBeenCalledWith('first-frame')

      video.paused = true
      video.currentTime = 1805
      video.dispatchEvent(new Event('seeking'))
      video.dispatchEvent(new Event('timeupdate'))
      video.paused = false
      video.dispatchEvent(new Event('timeupdate'))
      expect(mark).not.toHaveBeenCalledWith('first-frame')

      video.currentTime += 0.25
      video.dispatchEvent(new Event('timeupdate'))
      video.currentTime += 0.25
      video.dispatchEvent(new Event('timeupdate'))
      expect(mark.mock.calls.filter(([name]) => name === 'first-frame')).toHaveLength(1)
    } finally {
      mark.mockRestore()
      await controller.destroy()
    }
  })

  it('passes startTimeMs instead of prewarm:false and stamps startTimeMs on generation-0 init requests when video.currentTime is 0', async () => {
    const requestSegment = vi.fn(async () => ({
      generation: 0,
      track: 'video',
      kind: 'init',
      formatKey: '399:',
      mimeType: 'video/mp4; codecs="av01.0.08M.08"',
      elapsedMs: 1,
      data: new ArrayBuffer(8),
    }))
    const api = {
      openPlayback: vi.fn(async () => ({
        id: 'playback:mid',
        isLive: false,
        manifest: '<MPD/>',
        videoFormats: [
          { key: '399:', itag: 399, mimeType: 'video/mp4; codecs="av01.0.08M.08"', bitrate: 2_000_000, width: 1_920, height: 1_080 },
        ],
        audioFormats,
        selectedVideoKey: '399:',
        selectedAudioKey: '251:',
        storyboards: [],
        captionTracks: [],
        translationLanguages: [],
        endScreen: [],
      })),
      closePlayback: vi.fn(async () => {}),
      selectVideoFormat: vi.fn(async () => {}),
      selectAudioFormat: vi.fn(async () => {}),
      endScreen: vi.fn(async () => []),
      requestSegment,
    }
    const video = Object.assign(new EventTarget(), {
      getBoundingClientRect: () => ({ height: 1_080 }),
      play: vi.fn(async () => {}),
      currentTime: 0,
      paused: false,
      muted: false,
      videoHeight: 1_080,
      buffered: { length: 0, start: () => 0, end: () => 0 },
    })
    const controller = await startShakaPlayback({
      api: api as unknown as FrameApi,
      video: video as unknown as HTMLVideoElement,
      videoId: 'video-mid',
      startTime: 1_800,
      autoPlay: false,
      signal: new AbortController().signal,
      onError: vi.fn(),
    })
    expect(api.openPlayback).toHaveBeenCalledWith('video-mid', 1_080, undefined, undefined, { startTimeMs: 1_800_000 })
    const player = fake.players.at(-1)!
    const scheme = fake.getScheme()!
    const initReq = { uris: ['sabr://video?key=399%3A'], headers: {} }
    player.requestFilter!(fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, initReq, {})
    const op = scheme(initReq.uris[0], initReq, fake.shaka.net.NetworkingEngine.RequestType.SEGMENT, () => {}, () => {}) as { promise: Promise<unknown> }
    await op.promise
    expect(requestSegment).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'init',
      generation: 0,
      startTimeMs: 1_800_000,
    }))
    await controller.destroy()
  })

  it.each([false, true])('catches up on first live play unless a timestamp was chosen (chosen: %s)', async chosen => {
    const { video, player, controller } = await start({ isLive: true }, undefined, undefined, { autoPlay: false, paused: true })
    Object.assign(player, { seekRange: () => ({ start: 5, end: 180 }) })
    if (chosen) controller.cancelLiveCatchUp?.()
    video.currentTime = 64
    video.dispatchEvent(new Event('playing'))
    expect(video.currentTime).toBe(chosen ? 64 : 180)
    video.currentTime = 90
    video.dispatchEvent(new Event('playing'))
    expect(video.currentTime).toBe(90)
    await controller.destroy()
  })

  it('asks for the list of a live stream at once when the viewer goes on to live', async () => {
    const load = vi.spyOn(fake.shaka.Player.prototype, 'load') as unknown as ReturnType<typeof vi.fn>
    const { video, controller } = await start({ isLive: true })
    const parser = fake.newParser()
    parser.start(load.mock.lastCall![0] as string, {})
    load.mockRestore()
    expect(parser.update).not.toHaveBeenCalled()
    video.dispatchEvent(new Event('seeking'))
    expect(parser.update).toHaveBeenCalledOnce()
    await controller.destroy()
  })

  it('uses zero manifest tolerance for VOD seeks and preserves 2s tolerance on live streams', async () => {
    const toleranceOf = (configs: unknown[]) => configs.findLast(
      (entry): entry is { streaming: { inaccurateManifestTolerance: number } } =>
        Boolean((entry as { streaming?: { inaccurateManifestTolerance?: number } })?.streaming?.inaccurateManifestTolerance !== undefined),
    )?.streaming.inaccurateManifestTolerance

    const vod = await start({})
    expect(toleranceOf(vod.player.configs)).toBe(0)
    await vod.controller.destroy()

    const live = await start({ isLive: true })
    expect(toleranceOf(live.player.configs)).toBe(2)
    await live.controller.destroy()
  })
})

describe('pooled Shaka players', () => {
  const pageListeners = new Map<string, Set<(event: { persisted?: boolean }) => void>>()
  let detachSpy: ReturnType<typeof vi.fn<() => Promise<void>>>
  let resetConfigSpy: ReturnType<typeof vi.fn<() => void>>

  beforeEach(() => {
    // The Shaka module registers pagehide only once, across all the players in this suite.
    detachSpy = vi.fn(async () => {})
    resetConfigSpy = vi.fn()
    Reflect.set(fake.shaka.Player.prototype, 'detach', detachSpy)
    Reflect.set(fake.shaka.Player.prototype, 'resetConfiguration', resetConfigSpy)
    vi.stubGlobal('devicePixelRatio', 1)
    vi.stubGlobal('document', { documentElement: { dataset: {} }, visibilityState: 'visible' })
    vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: (event: { persisted?: boolean }) => void) => {
        const set = pageListeners.get(type) ?? new Set()
        set.add(listener)
        pageListeners.set(type, set)
      },
    })
  })

  afterEach(() => {
    for (const listener of pageListeners.get('pagehide') ?? []) listener({ persisted: false })
    Reflect.deleteProperty(fake.shaka.Player.prototype, 'detach')
    Reflect.deleteProperty(fake.shaka.Player.prototype, 'resetConfiguration')
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('waits for the element to detach even when abort began teardown', async () => {
    const abort = new AbortController()
    const detached = Promise.withResolvers<void>()
    detachSpy.mockReturnValueOnce(detached.promise)
    const { controller } = await start({}, undefined, undefined, { signal: abort.signal })
    abort.abort()
    const ready = vi.fn()
    const cleanup = controller.destroy().then(ready)
    await Promise.resolve()
    expect(detachSpy).toHaveBeenCalledOnce()
    expect(ready).not.toHaveBeenCalled()
    detached.resolve()
    await cleanup
    expect(ready).toHaveBeenCalledOnce()
  })

  it('parks a healthy VOD player on destroy via detach + resetConfiguration and reuses it next load', async () => {
    const first = await start({})
    expect(detachSpy).not.toHaveBeenCalled()
    await first.controller.destroy()
    expect(detachSpy).toHaveBeenCalledTimes(1)
    expect(resetConfigSpy).toHaveBeenCalledTimes(1)
    expect(first.player.destroyed).toBe(false)

    const second = await start({})
    expect(second.player).toBe(first.player)
    expect(second.player.destroyed).toBe(false)
    await second.controller.destroy()
  })

  it('pre-constructs one pooled player in warmShakaRuntime() and reuses it on the first load', async () => {
    const countBefore = fake.players.length
    warmShakaRuntime()
    expect(fake.players).toHaveLength(countBefore + 1)
    const prewarmed = fake.players.at(-1)!
    expect(detachSpy).not.toHaveBeenCalled()

    const first = await start({})
    expect(first.player).toBe(prewarmed)
    await first.controller.destroy()
  })

  it('destroys instead of pooling when the stream is refused, load fails, or playback is a preview', async () => {
    const refusedSession = await start({})
    const refusal = new Error(`${STREAM_REFUSED} (SABR stream status 2)`)
    refusedSession.player.dispatchEvent(failure(RECOVERABLE, refusal))
    await vi.waitFor(() => expect(refusedSession.player.destroyed).toBe(true))
    expect(detachSpy).not.toHaveBeenCalled()

    const countBeforePreview = fake.players.length
    const previewApi = {
      openPlayback: vi.fn(async () => ({
        id: 'playback:preview',
        isLive: false,
        manifest: '<MPD/>',
        videoFormats: [],
        audioFormats: [],
        storyboards: [],
        captionTracks: [],
        translationLanguages: [],
        endScreen: [],
      })),
      closePlayback: vi.fn(async () => {}),
    }
    const previewVideo = Object.assign(new EventTarget(), {
      getBoundingClientRect: () => ({ height: 360 }),
      play: vi.fn(async () => {}),
      currentTime: 0,
      paused: false,
      muted: true,
      videoHeight: 360,
      buffered: { length: 1, start: () => 0, end: () => 10 },
    })
    const previewController = await startShakaPlayback({
      api: previewApi as unknown as FrameApi,
      video: previewVideo as unknown as HTMLVideoElement,
      videoId: 'preview-1',
      startTime: 0,
      preview: true,
      signal: new AbortController().signal,
      onError: vi.fn(),
    })
    const previewPlayer = fake.players[countBeforePreview]!
    await previewController.destroy()
    expect(previewPlayer.destroyed).toBe(true)
    expect(detachSpy).not.toHaveBeenCalled()

    const countBeforeFail = fake.players.length
    const loadSpy = vi.spyOn(fake.shaka.Player.prototype, 'load').mockRejectedValueOnce(new Error('load failed'))
    await expect(start({})).rejects.toThrow('load failed')
    loadSpy.mockRestore()
    const failedPlayer = fake.players[countBeforeFail]!
    expect(failedPlayer.destroyed).toBe(true)
    expect(detachSpy).not.toHaveBeenCalled()
  })

  it('destroys a parked player automatically when its 30s idle TTL expires', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const first = await start({})
    await first.controller.destroy()
    expect(first.player.destroyed).toBe(false)

    await vi.advanceTimersByTimeAsync(30_000)
    await Promise.resolve()
    expect(first.player.destroyed).toBe(true)

    const second = await start({})
    expect(second.player).not.toBe(first.player)
    await second.controller.destroy()
  })

  it('destroys instead of pooling when the video element carries a MediaError', async () => {
    const errored = await start({}, undefined, undefined, { error: { code: 4 } })
    await errored.controller.destroy()
    expect(errored.player.destroyed).toBe(true)
    expect(detachSpy).not.toHaveBeenCalled()
  })

  it('does not hang the next playback if a parked player detach() stalls past POOLED_PLAYER_TAKE_TIMEOUT_MS', async () => {
    vi.useFakeTimers()
    detachSpy.mockImplementationOnce(() => new Promise(() => {}))
    const first = await start({})
    void first.controller.destroy()
    expect(detachSpy).toHaveBeenCalledTimes(1)

    let secondResolved = false
    const secondPromise = start({}).then((res) => {
      secondResolved = true
      return res
    })
    await vi.advanceTimersByTimeAsync(POOLED_PLAYER_TAKE_TIMEOUT_MS - 10)
    expect(secondResolved).toBe(false)
    await vi.advanceTimersByTimeAsync(20)
    const second = await secondPromise
    expect(secondResolved).toBe(true)
    expect(second.player).not.toBe(first.player)
    expect(first.player.destroyed).toBe(true)
    await second.controller.destroy()
  })
})
