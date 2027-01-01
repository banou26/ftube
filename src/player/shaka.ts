import type { EndScreenElement, OpenPlaybackOptions, PlaybackApi, PlaybackSession } from '../frame/protocol'
import type { AudioLayoutState } from './audio-layout'

import { MediaSource } from '@banou/ponyfill'
import shaka from 'shaka-player/dist/shaka-player.dash-es2021'

import { fknBrings, lineIsToBlame, lineWasGone } from '../engine/line'
import { noteLineSpeed } from '../engine/slow-start'
import { captionLabel } from '../frame/captions'
import { audioManifestLabel, audioManifestRole, audioRepresentationId, audioTracksOf, pickAudioFormat, trackHasDrc } from '../frame/formats'
import { codecsOf, SEGMENT_CANCELLED } from '../frame/protocol'
import { normalizeQualityHeight, qualityTierHeight } from '../frame/quality-tier'
import { markStartup } from '../perf'
import { askOnce } from './ask-once'
import { indexAudioLayouts, retainAudioCodecs } from './audio-layout'
import { createAutoQuality, sharperAuto } from './auto-quality'
import { buildQualityOptions, resolveQualityHeight } from './quality'
import { createPinnedQualityGuard, pickFallbackFormat } from './pinned-quality'
import { createStallWatch, isStreamRefusal, isTerminalSessionError, VOD_STALLED } from './restart'
import { atLiveEdge } from './seek-window'
import { bufferedAhead } from './use-player-state'

type Bridge = {
  api: PlaybackApi
  generation: number
  initialLiveManifest?: string
  // the newest generation Shaka loaded an index at, per track: an update loads it at the generation it began in
  latestInit: Record<'audio' | 'video', number>
  pendingInits: Set<Promise<unknown>>
  activeVideoMedia: Map<number, { formatKey: string, abort: () => void }>
  videoMediaOpId: number
  videoSwitchId: number
  switchingVideoTo?: string
  videoSwitchDone?: Promise<void>
  onVideoMediaSample?: (bytes: number, elapsedMs: number) => void
  onVideoMediaDelivered?: (formatKey: string) => void
  onDevice?: () => boolean
  player: shaka.Player
  /** Asks for the list of a live stream's pieces at once. */
  refresh?: () => void
  requestNumber: number
  session: PlaybackSession
  video: HTMLVideoElement
}

const SAFE_MARGIN_SECONDS = 1
const LINE_GONE_WAIT_MS = 1_000
const AUDIO_LAYOUT_EVENTS = ['adaptation', 'variantchanged', 'trackschanged', 'audiotrackschanged']

const trackPendingInit = (bridge: Bridge, settled: Promise<unknown>) => {
  const done = settled.then(() => {}, () => {})
  bridge.pendingInits.add(done)
  void done.finally(() => bridge.pendingInits.delete(done))
}

const waitForPendingInits = async (bridge: Bridge, isStopped: () => boolean) => {
  while (!isStopped() && bridge.pendingInits.size > 0) {
    await Promise.allSettled(Array.from(bridge.pendingInits))
    // yield a macrotask so Shaka's createSegmentIndex() -> onUpdate_() settles before switchInternal_() clears buffers
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

const drainAndSelect = async (bridge: Bridge, stopped: () => boolean, select: () => Promise<unknown>) => {
  for (;;) {
    await waitForPendingInits(bridge, stopped)
    if (stopped()) return false
    await select()
    if (stopped()) return false
    if (bridge.pendingInits.size === 0) return true
  }
}

const bridges = new Map<string, Bridge>()
let schemeInstalled = false
let diagnosticBridgeId: string | undefined

const POOLED_PLAYER_TTL_MS = 30_000

/** Maximum wait for a previously pooled player's `detach()` before creating a fresh instance. */
export const POOLED_PLAYER_TAKE_TIMEOUT_MS = 1_500

/** Maximum wait on VOD `video.play()` before returning player controls while playback finishes starting. */
export const PLAY_START_TIMEOUT_MS = 3_000

type PooledPlayer = {
  player: shaka.Player
  ready: Promise<boolean>
  timer: ReturnType<typeof setTimeout>
  taken: boolean
  destroy: () => void
}

let pooledPlayer: PooledPlayer | undefined
let pageHideBound = false

const clearPooledPlayer = (destroy = true) => {
  const parked = pooledPlayer
  if (!parked) return
  pooledPlayer = undefined
  clearTimeout(parked.timer)
  if (destroy) {
    parked.taken = true
    void parked.ready.finally(() => parked.destroy())
  }
}

const bindPageHidePoolCleanup = () => {
  if (pageHideBound || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
  pageHideBound = true
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) clearPooledPlayer(true)
  })
}

const takePooledPlayer = async (): Promise<shaka.Player> => {
  const parked = pooledPlayer
  if (!parked) return new shaka.Player()
  pooledPlayer = undefined
  clearTimeout(parked.timer)
  let timer: ReturnType<typeof setTimeout> | undefined
  const settled = await Promise.race([
    parked.ready.catch(() => false),
    new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), POOLED_PLAYER_TAKE_TIMEOUT_MS)
      ;(timer as { unref?: () => void }).unref?.()
    }),
  ])
  clearTimeout(timer)
  if (settled === 'timeout') {
    parked.taken = true
    parked.destroy()
    return new shaka.Player()
  }
  return settled ? parked.player : new shaka.Player()
}

const createPooledEntry = (candidate: shaka.Player, ready: Promise<boolean>): PooledPlayer => {
  bindPageHidePoolCleanup()
  let retired = false
  const destroy = () => {
    if (retired) return
    retired = true
    void candidate.destroy().catch(() => {})
  }
  const entry: PooledPlayer = {
    player: candidate,
    ready,
    timer: setTimeout(() => {
      if (pooledPlayer === entry) clearPooledPlayer(true)
    }, POOLED_PLAYER_TTL_MS),
    taken: false,
    destroy,
  }
  ;(entry.timer as { unref?: () => void }).unref?.()
  return entry
}

const parkPooledPlayer = async (candidate: shaka.Player) => {
  if (pooledPlayer) {
    await candidate.destroy().catch(() => {})
    return
  }
  const entry = createPooledEntry(candidate, Promise.resolve(false))
  const ready = candidate.detach()
    .then(() => {
      if (entry.taken) {
        entry.destroy()
        return false
      }
      candidate.resetConfiguration()
      return true
    })
    .catch(() => {
      if (pooledPlayer === entry) {
        pooledPlayer = undefined
        clearTimeout(entry.timer)
      }
      entry.destroy()
      return false
    })
  entry.ready = ready
  pooledPlayer = entry
  await ready
}

type SegmentTrace = {
  at: number
  kind: string
  track: string
  formatKey: string
  requestedMs: number
  deliveredMs?: number
  sequenceNumber?: number
  driftMs?: number
}
const SEGMENT_TRACE_LIMIT = 240
const segmentTrace: SegmentTrace[] = []
const traceSegment = (
  kind: string,
  track: string,
  requestedMs: number,
  segment: { formatKey: string, sequenceNumber?: number, startMs?: number },
) => {
  segmentTrace.push({
    at: Math.round(performance.now()),
    kind,
    track,
    formatKey: segment.formatKey,
    requestedMs,
    deliveredMs: segment.startMs,
    sequenceNumber: segment.sequenceNumber,
    driftMs: segment.startMs === undefined ? undefined : segment.startMs - requestedMs,
  })
  if (segmentTrace.length > SEGMENT_TRACE_LIMIT) segmentTrace.splice(0, segmentTrace.length - SEGMENT_TRACE_LIMIT)
  ;(globalThis as { __segmentTrace?: SegmentTrace[] }).__segmentTrace = segmentTrace
}

const rangeFromRequest = (request: shaka.extern.Request) => {
  const value = request.headers.Range ?? request.headers.range
  const match = value?.match(/^bytes=(\d+)-(\d*)$/)
  return match ? { start: Number(match[1]), end: match[2] ? Number(match[2]) : undefined } : undefined
}

const abortError = (uri: string) => new shaka.util.Error(
  shaka.util.Error.Severity.RECOVERABLE,
  shaka.util.Error.Category.NETWORK,
  shaka.util.Error.Code.OPERATION_ABORTED,
  uri,
)

const networkError = (uri: string, error: unknown) => error instanceof shaka.util.Error
  ? error
  : new shaka.util.Error(
      isTerminalSessionError(error) ? shaka.util.Error.Severity.CRITICAL : shaka.util.Error.Severity.RECOVERABLE,
      shaka.util.Error.Category.NETWORK,
      shaka.util.Error.Code.HTTP_ERROR,
      uri,
      error,
    )

/** Whether a piece failed only because the line is gone. */
const failedByLine = async (error: unknown) =>
  !isTerminalSessionError(error)
  && !(error instanceof Error && error.message === SEGMENT_CANCELLED)
  && await lineIsToBlame()

// errors the player made on purpose and that end nothing: the player error handler skips them
const quietErrors = new WeakSet<object>()

/**
 * Ends an init that a newer update of the same track has taken over. Two updates on one track deadlock Shaka 4.16.37,
 * and Shaka counts a failed index against the stream its update streams by then, which may be another one (APP-1212,
 * measured 2026-12-01). TIMEOUT is the one network failure Shaka disables no stream for, and CRITICAL is not retried.
 */
const supersededInit = (uri: string) => {
  const error = new shaka.util.Error(
    shaka.util.Error.Severity.CRITICAL,
    shaka.util.Error.Category.NETWORK,
    shaka.util.Error.Code.TIMEOUT,
    uri,
  )
  quietErrors.add(error)
  return error
}

class Parser extends shaka.dash.DashParser {
  override start (uri: string, playerInterface: unknown) {
    const bridge = bridges.get(new URL(uri).searchParams.get('session') ?? '')
    if (bridge) bridge.refresh = () => void this.update()
    return super.start(uri, playerInterface)
  }
}

const installScheme = () => {
  if (schemeInstalled) return
  schemeInstalled = true
  shaka.polyfill.installAll()
  if (navigator.mediaCapabilities) askOnce(navigator.mediaCapabilities)
  shaka.media.ManifestParser.registerParserByMime('application/dash+xml', () => new Parser())
  shaka.net.NetworkingEngine.registerScheme('sabr', (
    uri,
    request,
    requestType,
    progressUpdated,
    headersReceived,
  ) => {
    let isAborted = false
    let isInit = false
    let bridge: Bridge | undefined
    let segmentRequestId: string | undefined
    let abort = () => {}
    const aborted = new Promise<never>((_, reject) => {
      abort = () => {
        isAborted = true
        reject(abortError(uri))
      }
    })
    const response = (async (): Promise<shaka.extern.Response> => {
      const url = new URL(uri)
      bridge = bridges.get(url.searchParams.get('session') ?? '')
      if (!bridge) throw new Error('shaka: playback session is closed')
      if (requestType === shaka.net.NetworkingEngine.RequestType.MANIFEST) {
        const manifest = bridge.initialLiveManifest ?? await bridge.api.liveManifest(bridge.session.id, bridge.video.currentTime * 1_000)
        bridge.initialLiveManifest = undefined
        if (isAborted) throw abortError(uri)
        ;(globalThis as { __liveManifest?: unknown }).__liveManifest = { at: Math.round(performance.now()), manifest }
        const headers = { 'content-type': 'application/dash+xml' }
        headersReceived(headers)
        return {
          uri,
          originalUri: uri,
          originalRequest: request,
          data: new TextEncoder().encode(manifest).buffer as ArrayBuffer,
          status: 200,
          headers,
          fromCache: false,
          timeMs: 0,
        }
      }
      if (requestType !== shaka.net.NetworkingEngine.RequestType.SEGMENT) {
        throw new Error(`shaka: unsupported SABR request type ${requestType}`)
      }
      // not `url.hostname`, which Chrome before 130 and Firefox 128 leave empty for a scheme of one's own
      const track = /^sabr:\/\/(\w+)/.exec(uri)?.[1]
      if (track !== 'audio' && track !== 'video') throw new Error(`shaka: unknown track ${track}`)
      const formatKey = url.searchParams.get('key')
      if (!formatKey) throw new Error('shaka: SABR format key is missing')
      const generation = Number(url.searchParams.get('generation') ?? 0)
      const kind = url.searchParams.get('kind') === 'media' ? 'media' : 'init'
      // a seek outdates the media asked before it, but an init or index is the same at every position
      if (kind === 'media' && generation < bridge.generation) throw abortError(uri)
      isInit = kind === 'init'
      const activeBridge = bridge
      // An index load asked at a newer generation means a seek began a newer update on the track. The loads of one update
      // share its generation (WebM asks the index and the init together), and a retry keeps its URL's, so neither counts.
      // An init segment Shaka fetches inside an update that is already running is never superseded: it is that update.
      const isIndex = isInit && url.searchParams.get('index') === '1'
      if (isIndex) activeBridge.latestInit[track] = Math.max(activeBridge.latestInit[track], generation)
      const superseded = () => isIndex && generation < activeBridge.latestInit[track]
      let stamp = generation
      let startTimeMs = Number(url.searchParams.get('start') ?? 0)
      const catchUp = () => {
        stamp = activeBridge.generation
        startTimeMs = activeBridge.video.currentTime * 1_000
      }
      if (isInit && generation < activeBridge.generation) catchUp()
      const ask = () => {
        segmentRequestId = `${url.searchParams.get('session')}:${++activeBridge.requestNumber}`
        return activeBridge.api.requestSegment({
          requestId: segmentRequestId,
          sessionId: activeBridge.session.id,
          generation: stamp,
          track,
          kind,
          formatKey,
          range: rangeFromRequest(request),
          startTimeMs,
          // `n` is the live template's $Number$, which the manifest generator pins to the SABR sequence
          sequenceNumber: url.searchParams.has('n') ? Number(url.searchParams.get('n')) : undefined,
          snapshot: {
            currentTimeMs: activeBridge.video.currentTime * 1_000,
            playbackRate: activeBridge.video.playbackRate,
            bandwidthEstimate: activeBridge.player.getStats().estimatedBandwidth || 10_000_000,
            viewportWidth: Math.max(1, activeBridge.video.clientWidth),
            viewportHeight: Math.max(1, activeBridge.video.clientHeight),
          },
        })
      }
      let segment: Awaited<ReturnType<typeof ask>>
      let opId: number | undefined
      try {
        for (;;) {
          if (track === 'video' && kind === 'media') {
            if (activeBridge.switchingVideoTo && formatKey !== activeBridge.switchingVideoTo) {
              await activeBridge.videoSwitchDone
              throw abortError(uri)
            }
            if (opId === undefined) {
              opId = ++activeBridge.videoMediaOpId
              activeBridge.activeVideoMedia.set(opId, {
                formatKey,
                abort: () => {
                  abort()
                  if (segmentRequestId) {
                    void activeBridge.api.cancelSegment(activeBridge.session.id, segmentRequestId).catch(() => {})
                  }
                },
              })
            }
          }
          try {
            segment = await ask()
          } catch (error) {
            // the frame cancels what a seek outdated, an init included; an init Shaka still waits on is asked again
            const outdated = isInit && !isAborted && stamp < activeBridge.generation
              && error instanceof Error && error.message === SEGMENT_CANCELLED
            if (!outdated) {
              if (isAborted || activeBridge.onDevice?.() || !await failedByLine(error)) throw error
              // asked again for as long as the line is gone, unseen by Shaka, which would end the video after a few failures
              void activeBridge.api.cancelSegment(activeBridge.session.id, segmentRequestId!, true).catch(() => {})
              await new Promise((resolve) => setTimeout(resolve, LINE_GONE_WAIT_MS))
              if (isAborted) throw abortError(uri)
            }
            if (superseded()) throw supersededInit(uri)
            if (isInit && stamp < activeBridge.generation) catchUp()
            continue
          }
          if (superseded()) throw supersededInit(uri)
          break
        }
      } finally {
        if (opId !== undefined) activeBridge.activeVideoMedia.delete(opId)
      }
      if (isAborted) throw abortError(uri)
      traceSegment(kind, track, startTimeMs, segment)
      if (segment.end) throw new Error(`youtube: ${track} ended before the DASH timeline`)
      const headers = {
        'content-length': String(segment.data.byteLength),
        'content-type': segment.mimeType.split(';')[0] ?? 'application/octet-stream',
      }
      // Only uncached video media fetches represent genuine video throughput; mark everything else fromCache so
      // Shaka's NetworkingEngine.request fallback never feeds cached, init, or audio timings into the ABR estimator.
      const reportAbrSample = kind === 'media' && track === 'video' && segment.elapsedMs > 0
      headersReceived(headers)
      if (reportAbrSample) {
        progressUpdated(segment.elapsedMs, segment.data.byteLength, 0)
        activeBridge.onVideoMediaSample?.(segment.data.byteLength, segment.elapsedMs)
      }
      if (kind === 'media' && track === 'video') activeBridge.onVideoMediaDelivered?.(formatKey)
      return {
        uri,
        originalUri: uri,
        originalRequest: request,
        data: segment.data,
        status: 200,
        headers,
        fromCache: !reportAbrSample,
        timeMs: segment.elapsedMs,
      }
    })().catch((error) => {
      throw networkError(uri, error)
    })
    const settled = Promise.race([response, aborted])
    if (isInit && bridge) {
      trackPendingInit(bridge, settled)
    }
    return new shaka.util.AbortableOperation(settled, async () => {
      abort()
      if (bridge && segmentRequestId) {
        await bridge.api.cancelSegment(bridge.session.id, segmentRequestId).catch(() => {})
      }
    })
  }, shaka.net.NetworkingEngine.PluginPriority.PREFERRED, false)
}

/** Installs the custom `sabr:` scheme and pre-constructs one pooled `shaka.Player` on chunk warm. */
export const warmShakaRuntime = () => {
  installScheme()
  if (pooledPlayer || typeof window === 'undefined') return
  if (typeof shaka.Player.isBrowserSupported === 'function' && !shaka.Player.isBrowserSupported()) return
  try {
    const candidate = new shaka.Player()
    pooledPlayer = createPooledEntry(candidate, Promise.resolve(true))
  } catch {}
}

// Shaka's StreamUtils.meetsRestrictions swaps width and height whenever height > width (comparing minHeight/maxHeight
// against the SHORT side), so portrait formats (Shorts, vertical previews) must pass Math.min(width, height).
const restrictionHeight = (video: { width?: number, height?: number }) =>
  video.width && video.height ? Math.min(video.width, video.height) : video.height

/* Shaka opens a live stream on the formats the frame's session already streams. Its own pick differs (it rounds the
   element height UP and keeps the cheapest codec per resolution, the frame rounds down: 244 against 134 on a 1280x720
   window, measured 2026-11-06), and every listed segment the session holds only in another format is a fetch by address. */
const liveOpening = (session: PlaybackSession) => {
  const video = session.videoFormats.find((format) => format.key === session.selectedVideoKey)
  const audio = session.audioFormats.find((format) => format.key === session.selectedAudioKey)
  const height = video ? restrictionHeight(video) : undefined
  if (!video || !height || !audio) return {}
  return {
    preferredVideoCodecs: [codecsOf(video.mimeType).split('.')[0]!],
    preferredAudioCodecs: [codecsOf(audio.mimeType)],
    abr: { restrictToElementSize: false, restrictions: { minHeight: height, maxHeight: height } },
  }
}

// Multi-language and DRC manifests expose multiple AdaptationSets that can share `role="main"`, so pin Shaka's initial
// audio selection to the exact track and DRC variant the SABR session opened on.
const vodAudioOpening = (session: PlaybackSession) => {
  const audio = session.audioFormats.find((format) => format.key === session.selectedAudioKey)
  if (!audio) return {}
  const hasAnyDrc = session.audioFormats.some((format) => format.isDrc)
  const codec = codecsOf(audio.mimeType)
  return {
    preferredAudioLanguage: audio.language ?? '',
    preferredAudioRole: audioManifestRole(audio, hasAnyDrc),
    preferredAudioLabel: audioManifestLabel(audio, hasAnyDrc),
    preferredAudioChannelCount: audio.audioChannels ?? 2,
    preferredAudioCodecs: codec ? [codec, 'opus', 'mp4a.40.2', 'mp4a.40.5'] : ['opus', 'mp4a.40.2', 'mp4a.40.5'],
  }
}

// Aligns Shaka's opening video variant to the exact format prewarmStart() already requested over SABR so both init and
// segment 0 hit the prewarmed dual-track response. Keeps ABR enabled during load() so AbrManager honors
// abr.restrictions and picks highest-bitrate Opus audio (with abr.enabled: false during load, Shaka bypasses
// AbrManager and falls back to the first lowest-bitrate video/audio variant in the manifest).
const vodOpening = (session: PlaybackSession, { pinned }: { pinned: boolean }) => {
  const video = session.videoFormats.find((format) => format.key === session.selectedVideoKey)
  const height = video ? restrictionHeight(video) : undefined
  return {
    ...vodAudioOpening(session),
    ...(video && height
      ? {
          preferredVideoCodecs: [codecsOf(video.mimeType).split('.')[0]!],
          abr: {
            enabled: true,
            restrictToElementSize: false,
            defaultBandwidthEstimate: Math.max(pinned ? 10_000_000 : 1_500_000, video.bitrate * 2),
            restrictions: { minHeight: height, maxHeight: height },
          },
        }
      : {}),
  }
}

// a live session's own error, so the restart reopens the playback and keeps the engine
const LIVE_STALLED = 'youtube: live stream stopped delivering'

const describeShakaError = (error: shaka.util.Error) => {
  const cause = error.data.find((value: unknown) => value instanceof Error) as Error | undefined
  return cause ?? Object.assign(new Error(`shaka: error ${error.code} in category ${error.category}`), { cause: error })
}

export const startShakaPlayback = async ({
  api,
  video,
  videoId,
  playerParams,
  stableVolume,
  startTime,
  autoPlay = true,
  bufferingGoal = 30,
  maxHeight: requestedMaxHeight,
  preview = false,
  preferHighQuality = false,
  pinVideoFormat = false,
  abrMaxHeight,
  openOptions,
  sessionPromise: existingSessionPromise,
  signal,
  onError,
  onEndScreen,
  onAutoplayMuted,
  onAutoplayRefused,
  onQualityFallback,
  onAudioLayouts,
  onDevice,
  watchInBackground,
}: {
  api: PlaybackApi
  video: HTMLVideoElement
  videoId: string
  // the inline playback params of the card previewed or clicked, which the frame reads the watch page with
  playerParams?: string
  stableVolume?: boolean
  startTime: number
  autoPlay?: boolean
  bufferingGoal?: number
  maxHeight?: number
  preview?: boolean
  /** Let an embedded VOD replace buffered low resolution video when Auto measures enough bandwidth. */
  preferHighQuality?: boolean
  /** Keeps ABR off on `session.selectedVideoKey` after load (used by Shorts and fixed manual Watch quality). */
  pinVideoFormat?: boolean
  /** Caps ABR max height when restarting after a pinned-quality fallback while leaving ABR enabled. */
  abrMaxHeight?: number
  openOptions?: OpenPlaybackOptions
  sessionPromise?: Promise<PlaybackSession>
  signal: AbortSignal
  onError: (error: unknown) => void
  // the video's end screen; for a page read with a card's params, whose answer carries none, the plain page's
  onEndScreen?: (elements: EndScreenElement[]) => void
  // called when the browser blocks unmuted autoplay and playback falls back to muted
  onAutoplayMuted?: () => void
  // called when it does not let it start without sound either, so that only a press does
  onAutoplayRefused?: () => void
  /** Called after sustained or repeated stalls force a pinned VOD quality down to a lower tier. */
  onQualityFallback?: (height: number) => void
  /** Report the current channel count and playable alternatives for the active audio track. */
  onAudioLayouts?: (state: AudioLayoutState | undefined) => void
  /** Whether this device has the video: then a piece that fails for the line fails, and the video plays on from here. */
  onDevice?: () => boolean
  /** Continue stall detection for background listening, including a playlist that has already started. */
  watchInBackground?: () => boolean
}) => {
  if (signal.aborted) throw signal.reason
  installScheme()
  if (!shaka.Player.isBrowserSupported()) throw new Error('shaka: browser is not supported')

  const safeStartTime = Number.isFinite(startTime) && startTime > 0 ? startTime : 0
  const maxHeight = requestedMaxHeight ?? Math.max(360, Math.ceil(video.getBoundingClientRect().height * devicePixelRatio))
  const resolvedOptions: OpenPlaybackOptions | undefined = openOptions
    ?? (preview ? { preview: true } : safeStartTime > 0 ? { startTimeMs: Math.round(safeStartTime * 1_000) } : undefined)
  const soundOnly = resolvedOptions?.soundOnly === true
  const sessionPromise = existingSessionPromise
    ?? (resolvedOptions
      ? api.openPlayback(videoId, maxHeight, playerParams, stableVolume, resolvedOptions)
      : api.openPlayback(videoId, maxHeight, playerParams, stableVolume))
  void sessionPromise.catch(() => {})
  const closeSession = () => {
    void sessionPromise.then((session) => api.closePlayback(session.id)).catch(() => {})
  }

  const bridgeId = crypto.randomUUID()
  let player: shaka.Player | undefined
  let networking: shaka.net.NetworkingEngine | undefined
  let manifestUrl: string | undefined
  let requestFilter: shaka.extern.RequestFilter | undefined
  let restoreRequest: (() => void) | undefined
  let playerError: ((event: Event) => void) | undefined
  let buffering: ((event: Event) => void) | undefined
  let refreshAudioLayouts: (() => void) | undefined
  let seeking: (() => void) | undefined
  let unlockAbr: (() => void) | undefined
  let markFirstFrame: (() => void) | undefined
  let openingRestricted = false
  let pendingAbrUnlock: { key: string, config: Record<string, unknown> } | undefined
  let isBuffering = false
  let stallTimer: ReturnType<typeof setInterval> | undefined
  let pinnedWatchTimer: ReturnType<typeof setInterval> | undefined
  const captionUrls: string[] = []
  // eslint-disable-next-line prefer-const
  let abortListener: (() => void) | undefined
  let attached = false
  let refused = false
  let failed = false
  let destroyed = false

  // Aborting the request starts teardown. The owner also waits for it before reusing the element.
  let detached: Promise<void> | undefined
  const destroy = () => detached ??= detach()
  const detach = async () => {
    if (destroyed) return
    destroyed = true
    if (abortListener) signal.removeEventListener('abort', abortListener)
    clearInterval(stallTimer)
    clearInterval(pinnedWatchTimer)
    pendingAbrUnlock = undefined
    bridges.delete(bridgeId)
    restoreRequest?.()
    if (networking && requestFilter) networking.unregisterRequestFilter(requestFilter)
    if (player && playerError) player.removeEventListener('error', playerError)
    if (player && buffering) player.removeEventListener('buffering', buffering)
    if (player && refreshAudioLayouts) {
      for (const event of AUDIO_LAYOUT_EVENTS) player.removeEventListener(event, refreshAudioLayouts)
    }
    if (seeking) video.removeEventListener('seeking', seeking)
    if (unlockAbr) video.removeEventListener('loadeddata', unlockAbr)
    if (markFirstFrame) video.removeEventListener('timeupdate', markFirstFrame)
    if (diagnosticBridgeId === bridgeId) {
      diagnosticBridgeId = undefined
      delete document.documentElement.dataset.playbackBuffering
      delete document.documentElement.dataset.playerEngine
    }
    if (manifestUrl) URL.revokeObjectURL(manifestUrl)
    for (const url of captionUrls) URL.revokeObjectURL(url)
    const poolable = player
      && !preview
      && !refused
      && !failed
      && !video.error
      && attached
      && typeof player.detach === 'function'
      && typeof player.resetConfiguration === 'function'
    if (poolable) await parkPooledPlayer(player!)
    else await player?.destroy().catch(() => {})
    closeSession()
  }
  abortListener = () => void destroy()
  signal.addEventListener('abort', abortListener, { once: true })

  try {
    const activePlayer = await takePooledPlayer()
    if (destroyed || signal.aborted) {
      await activePlayer.destroy().catch(() => {})
      throw signal.reason
    }
    player = activePlayer
    networking = activePlayer.getNetworkingEngine() ?? undefined
    if (!networking) throw new Error('shaka: networking engine is missing')
    playerError = (event: Event) => {
      const detail = (event as Event & { detail?: shaka.util.Error }).detail
      if (destroyed || !detail || quietErrors.has(detail)) return
      const error = describeShakaError(detail)
      // a refused or terminal session error answers every later request at once, so Shaka would spin through
      // variants (~1600 requests/s): stop this player immediately and report the error once
      if (isStreamRefusal(error)) {
        refused = true
        void destroy()
        onError(error)
        return
      }
      if (isTerminalSessionError(error)) {
        failed = true
        void destroy()
        onError(error)
        return
      }
      if (detail.severity === shaka.util.Error.Severity.CRITICAL) {
        failed = true
        onError(error)
      }
    }
    buffering = (event: Event) => {
      if (destroyed) return
      diagnosticBridgeId = bridgeId
      const active = Boolean((event as Event & { buffering?: boolean }).buffering)
      isBuffering = active
      document.documentElement.dataset.playbackBuffering = String(active)
    }
    activePlayer.addEventListener('error', playerError)
    activePlayer.addEventListener('buffering', buffering)
    activePlayer.configure({
      preferredAudioCodecs: ['opus', 'mp4a.40.2', 'mp4a.40.5'],
      // Ignore navigator.connection.downlink so Brave/Chromium privacy caps do not drag Auto startup to 144p;
      // Shaka still adapts down from measured segment transfer rates on slow links.
      abr: { restrictToElementSize: true, useNetworkInformation: false, defaultBandwidthEstimate: 2_000_000 },
      abrFactory: createAutoQuality,
      manifest: { disableVideo: soundOnly },
      streaming: {
        bufferingGoal,
        rebufferingGoal: 0,
        bufferBehind: 30,
        segmentPrefetchLimit: 0,
        inaccurateManifestTolerance: 0,
        ignoreTextStreamFailures: true,
        // Prevent Shaka from detaching and resetting MediaSource without resetting our SABR adapter generation.
        allowMediaSourceRecoveries: false,
        retryParameters: {
          maxAttempts: 3,
          baseDelay: 500,
          backoffFactor: 2,
          fuzzFactor: 0.5,
          timeout: 30_000,
          stallTimeout: 20_000,
          connectionTimeout: 20_000,
        },
      },
    })

    await activePlayer.attach(video)
    attached = true
    if (signal.aborted) throw signal.reason

    const session = await sessionPromise
    if (signal.aborted) throw signal.reason
    const bridge: Bridge = {
      api,
      generation: 0,
      latestInit: { audio: 0, video: 0 },
      pendingInits: new Set<Promise<unknown>>(),
      activeVideoMedia: new Map(),
      videoMediaOpId: 0,
      videoSwitchId: 0,
      initialLiveManifest: session.isLive && session.manifest ? session.manifest : undefined,
      onDevice,
      player: activePlayer,
      requestNumber: 0,
      session,
      video,
    }
    bridges.set(bridgeId, bridge)
    // live's manifest has to be refetchable, and a blob's contents are frozen at creation
    const loadUrl = session.isLive
      ? `sabr://manifest?session=${bridgeId}`
      : (manifestUrl = URL.createObjectURL(new Blob([session.manifest], { type: 'application/dash+xml' })))
    requestFilter = (type, request, context) => {
      if (type !== shaka.net.NetworkingEngine.RequestType.SEGMENT) return
      request.uris = request.uris.map((uri) => {
        if (!uri.startsWith('sabr:')) return uri
        const url = new URL(uri)
        url.searchParams.set('session', bridgeId)
        url.searchParams.set('generation', String(bridge.generation))
        // SegmentBase index requests have no SegmentReference and reuse the init response cache.
        url.searchParams.set('kind', context?.segment ? 'media' : 'init')
        // createSegmentIndex loads the index (and for WebM the init) with no stream; StreamingEngine's fetches name one
        url.searchParams.set('index', context?.segment || context?.stream ? '0' : '1')
        const fallbackTime = bridge.generation === 0 && video.currentTime === 0 ? safeStartTime : video.currentTime
        url.searchParams.set('start', String((context?.segment?.getStartTime() ?? fallbackTime) * 1_000))
        return url.toString()
      })
    }
    networking.registerRequestFilter(requestFilter)
    // Track the outer NetworkingEngine.request operation across Shaka's retry backoff timers, not only each attempt.
    const originalRequest = Reflect.get(networking, 'request') as shaka.net.NetworkingEngine['request'] | undefined
    if (typeof originalRequest === 'function') {
      const hadOwnRequest = Object.hasOwn(networking, 'request')
      const wrappedRequest: shaka.net.NetworkingEngine['request'] = function (this: shaka.net.NetworkingEngine, type, request, context) {
        const pending = Reflect.apply(originalRequest, this, [type, request, context])
        const isInit =
          type === shaka.net.NetworkingEngine.RequestType.SEGMENT
          && !context?.segment
          && request.uris?.some((uri) => uri.startsWith('sabr:'))
        if (isInit) trackPendingInit(bridge, pending.promise)
        return pending
      }
      networking.request = wrappedRequest
      restoreRequest = () => {
        if (!networking || networking.request !== wrappedRequest) return
        if (hadOwnRequest) networking.request = originalRequest
        else Reflect.deleteProperty(networking, 'request')
      }
    }
    let lastTime = safeStartTime
    seeking = () => {
      bridge.generation += 1
      lastTime = video.currentTime
    }
    video.addEventListener('seeking', seeking)
    const supportedVideo = session.videoFormats.filter((format) => MediaSource.isTypeSupported(format.mimeType))
    const supportedAudio = session.isLive
      ? []
      : session.audioFormats.filter((format) => MediaSource.isTypeSupported(format.mimeType))
    const layouts = indexAudioLayouts(supportedAudio)
    const videoPool = supportedVideo.length > 0 ? supportedVideo : session.videoFormats
    const abrRestrictionMaxHeight = (() => {
      if (abrMaxHeight === undefined) return undefined
      const allowed = videoPool
        .map((format) => ({ tier: qualityTierHeight(format), height: restrictionHeight(format) }))
        .filter((entry): entry is { tier: number, height: number } =>
          entry.tier !== undefined && entry.height !== undefined && entry.tier <= abrMaxHeight)
      return allowed.length > 0 ? Math.max(...allowed.map((entry) => entry.height)) : abrMaxHeight
    })()
    // live gets its streaming budget BEFORE load, not after
    const pinnedOpening = preview || pinVideoFormat
    if (session.isLive) {
      activePlayer.configure({
        streaming: {
          bufferingGoal: 10,
          rebufferingGoal: 0.5,
          // how soon it sees that the list has a piece now that was missing
          updateIntervalSeconds: 0.25,
          bufferBehind: 30,
          inaccurateManifestTolerance: 2,
          gapDetectionThreshold: 0.3,
          gapPadding: 0.1,
          stallEnabled: true,
          stallThreshold: 0.5,
          stallSkip: 0.2,
        },
        // live runs WITHOUT automatic ABR: the SABR session streams one video format at a time, so every switch costs its cached readahead
        abr: { enabled: false, defaultBandwidthEstimate: 400_000 },
      })
      activePlayer.configure(liveOpening(session))
    } else if (soundOnly) {
      activePlayer.configure(vodAudioOpening(session))
    } else if (pinnedOpening) {
      activePlayer.configure(vodOpening(session, { pinned: true }))
    } else if (resolvedOptions?.prewarm !== false) {
      openingRestricted = true
      activePlayer.configure(vodOpening(session, { pinned: false }))
    } else {
      activePlayer.configure({
        ...vodAudioOpening(session),
        ...(abrRestrictionMaxHeight !== undefined
          ? { abr: { restrictToElementSize: false, restrictions: { minHeight: 0, maxHeight: abrRestrictionMaxHeight } } }
          : {}),
      })
    }
    if (preferHighQuality && !session.isLive && !soundOnly && !preview) {
      activePlayer.configure(sharperAuto(video, () => {
        if (destroyed || isBuffering || openingRestricted || pendingAbrUnlock || bridge.switchingVideoTo || bridge.pendingInits.size) return
        return activePlayer.getVariantTracks().find(track => track.active)
      }, activePlayer))
    }
    if (layouts.multiple && !preview) retainAudioCodecs(activePlayer)
    await activePlayer.load(loadUrl, safeStartTime || undefined, 'application/dash+xml')
    if (signal.aborted) throw signal.reason
    const showEndScreen = (elements: EndScreenElement[]) => {
      if (!destroyed) onEndScreen?.(elements)
    }
    if (!session.playerParams) showEndScreen(session.endScreen)
    else if (onEndScreen) void api.endScreen(videoId).then(showEndScreen, () => {})
    if (pinnedOpening && !session.isLive) {
      activePlayer.configure({ abr: { enabled: false, restrictToElementSize: false, restrictions: { minHeight: 0, maxHeight: Infinity } } })
    } else if (openingRestricted) {
      unlockAbr = () => {
        if (!openingRestricted || destroyed) return
        openingRestricted = false
        if (unlockAbr) video.removeEventListener('loadeddata', unlockAbr)
        activePlayer.configure({
          abr: abrRestrictionMaxHeight !== undefined
            ? { enabled: true, restrictToElementSize: false, restrictions: { minHeight: 0, maxHeight: abrRestrictionMaxHeight } }
            : { restrictToElementSize: true, restrictions: { minHeight: 0, maxHeight: Infinity } },
        })
      }
      if (video.readyState >= 2) unlockAbr()
      else video.addEventListener('loadeddata', unlockAbr, { once: true })
    } else if (!session.isLive && abrRestrictionMaxHeight !== undefined) {
      activePlayer.configure({
        abr: { enabled: true, restrictToElementSize: false, restrictions: { minHeight: 0, maxHeight: abrRestrictionMaxHeight } },
      })
    }
    const shouldAdvance = () => !video.paused && !video.ended && !lineWasGone()
      && (document.visibilityState === 'visible' || watchInBackground?.() === true)
    let cancelLiveCatchUp: (() => void) | undefined
    // no goToLive(): it seeks to the availability end, which is where the NEXT segment will begin, not where the newest one is
    if (session.isLive) {
      activePlayer.configure({ abr: { restrictToElementSize: true, restrictions: { minHeight: 0, maxHeight: Infinity } } })
      // Shaka starts where the edge was as the first manifest came, and the edge has gone on by the time that it takes to play
      if (!safeStartTime) {
        const catchUp = () => {
          if (destroyed) return
          const range = activePlayer.seekRange()
          if (!atLiveEdge(range, video.currentTime)) video.currentTime = range.end
        }
        video.addEventListener('playing', catchUp, { once: true, signal })
        cancelLiveCatchUp = () => video.removeEventListener('playing', catchUp)
      }
      // the list comes every 2.5 s, which is long to wait for somebody who goes on to live after a pause
      video.addEventListener('seeking', () => bridge.refresh?.(), { signal })
      const waitForBuffered = () => new Promise<void>((resolve) => {
        if (destroyed || signal.aborted || video.buffered.length > 0) return resolve()
        const events = ['progress', 'loadeddata', 'canplay', 'loadedmetadata'] as const
        const done = () => {
          clearTimeout(deadline)
          clearInterval(poll)
          signal.removeEventListener('abort', done)
          for (const event of events) video.removeEventListener(event, check)
          resolve()
        }
        const check = () => {
          if (destroyed || signal.aborted || video.buffered.length > 0) done()
        }
        const deadline = setTimeout(done, 10_000)
        const poll = setInterval(check, 50)
        signal.addEventListener('abort', done, { once: true })
        for (const event of events) video.addEventListener(event, check)
      })
      await waitForBuffered()
      if (!destroyed && !signal.aborted && video.buffered.length > 0) {
        const start = video.buffered.start(0)
        if (video.currentTime < start) video.currentTime = start + 0.1
      }
      const stalled = createStallWatch()
      if (!destroyed) stallTimer = setInterval(() => {
        if (!destroyed && stalled(video.currentTime, shouldAdvance(), Date.now())) onError(new Error(LIVE_STALLED))
      }, 1_000)
    } else if (!preview && !destroyed) {
      const stalled = createStallWatch()
      // the first piece in 720p takes 40 s and more on 250 kbit/s, and a start that is thrown away then never gets further
      stallTimer = setInterval(() => {
        const atEnd = Number.isFinite(video.duration) && video.duration > 0 && video.currentTime >= video.duration - 0.5
        const playing = !atEnd && shouldAdvance() && !fknBrings(session.id)
        if (!destroyed && stalled(video.currentTime, playing, Date.now())) {
          failed = true
          void destroy()
          onError(new Error(VOD_STALLED))
        }
      }, 1_000)
    }
    diagnosticBridgeId = bridgeId
    markStartup('player-attached')
    // A seek can fire timeupdate at the requested position before a single frame plays.
    lastTime = video.currentTime || safeStartTime
    markFirstFrame = () => {
      const now = video.currentTime
      const advanced = now > lastTime
      lastTime = now
      if (!advanced || video.seeking || video.paused || video.readyState < 2) return
      markStartup('first-frame')
      if (markFirstFrame) video.removeEventListener('timeupdate', markFirstFrame)
    }
    video.addEventListener('timeupdate', markFirstFrame)
    document.documentElement.dataset.playerEngine = 'shaka'

    const qualityOptions = buildQualityOptions(videoPool)
    const heights = qualityOptions.map(option => option.height)
    const hdrTrackIds = new Set(
      videoPool
        .filter((format) => format.hdr || /\bHDR\b/i.test(format.qualityLabel ?? ''))
        .flatMap((format) => [String(format.itag), format.key]),
    )

    // switching quality is two coordinated moves: the Shaka half alone leaves the SABR adapter advertising the old format
    let qualityRequestId = 0
    let qualityChain: Promise<void> = Promise.resolve()
    let switchNonce = 0
    const enqueueQuality = (run: () => Promise<void>) => {
      const next = qualityChain.then(run, run)
      qualityChain = next.catch(() => {})
      return next
    }
    const pinnedGuard = createPinnedQualityGuard()
    if (!session.isLive && !preview) {
      bridge.onVideoMediaSample = (bytes, elapsedMs) => {
        pinnedGuard.recordSample(bytes, elapsedMs)
        // The player's own estimate stays low for long after one segment that got stuck, the guard's while segments are small,
        // which measure the delay more than the line. So a line is as fast as the better of the two says.
        noteLineSpeed(Math.max(activePlayer.getStats().estimatedBandwidth, pinnedGuard.measuredBps ?? 0))
      }
      bridge.onVideoMediaDelivered = (formatKey) => {
        if (destroyed || !pendingAbrUnlock || pendingAbrUnlock.key !== formatKey) return
        const { config } = pendingAbrUnlock
        pendingAbrUnlock = undefined
        activePlayer.configure(config)
      }
      if (pinVideoFormat) {
        const openingFormat = videoPool.find((format) => format.key === session.selectedVideoKey)
        pinnedGuard.arm(openingFormat ? qualityTierHeight(openingFormat) : undefined, Date.now())
      }
    }

    const switchVideoFormat = async (
      format: (typeof videoPool)[number],
      {
        forceClear,
        safeMargin,
        abrConfig,
        unlockAbrOnDelivery,
        preferLowestBitrateVariant,
        stopped,
      }: {
        forceClear: boolean
        safeMargin: number
        abrConfig: Record<string, unknown>
        unlockAbrOnDelivery?: Record<string, unknown>
        preferLowestBitrateVariant: boolean
        stopped: () => boolean
      },
    ) => {
      const switchId = ++switchNonce
      let resolveSwitch: (() => void) | undefined
      pendingAbrUnlock = undefined
      bridge.videoSwitchId = switchId
      bridge.switchingVideoTo = format.key
      bridge.videoSwitchDone = new Promise<void>((resolve) => {
        resolveSwitch = resolve
      })
      try {
        for (const op of Array.from(bridge.activeVideoMedia.values())) {
          if (op.formatKey !== format.key) op.abort()
        }
        // Drain in-flight init/index fetches before switching tracks (same Shaka 4.16.37 StreamingEngine.onUpdate_ bug
        // documented in applyAudio below).
        const drained = await drainAndSelect(bridge, stopped, () => api.selectVideoFormat(session.id, format.key))
        if (!drained) return false
        activePlayer.configure(abrConfig)
        const variants = activePlayer.getVariantTracks()
        const activeTrack = variants.find((candidate) => candidate.active)
        const activeAudioId = activeTrack?.audioId
        const sameAudio = activeAudioId != null
          ? variants.filter((candidate) => candidate.audioId === activeAudioId)
          : variants
        const pool = sameAudio.some((candidate) => candidate.height === format.height) ? sameAudio : variants
        const matchingHeight = pool.filter((candidate) => candidate.height === format.height)
        const exactVideo = preferLowestBitrateVariant
          ? matchingHeight.filter((candidate) => candidate.originalVideoId === String(format.itag) || candidate.originalVideoId === format.key)
          : []
        const sourcePool = exactVideo.length > 0 ? exactVideo : matchingHeight
        const track = [...sourcePool].sort((a, b) =>
          preferLowestBitrateVariant ? a.bandwidth - b.bandwidth : b.bandwidth - a.bandwidth,
        )[0]
        if (!track) return false
        const currentHeight = activeTrack?.height || video.videoHeight || 0
        const changed = forceClear || (currentHeight > 0 && format.height !== currentHeight)
        pendingAbrUnlock = unlockAbrOnDelivery ? { key: format.key, config: unlockAbrOnDelivery } : undefined
        activePlayer.selectVariantTrack(track, changed, changed ? safeMargin : 0)
        return true
      } finally {
        if (bridge.videoSwitchId === switchId) {
          bridge.switchingVideoTo = undefined
          bridge.videoSwitchDone = undefined
        }
        resolveSwitch?.()
      }
    }

    const selectQuality = (height: number | 'auto') => {
      if (soundOnly) return Promise.resolve()
      const token = ++qualityRequestId
      const stopped = () => destroyed || token !== qualityRequestId
      openingRestricted = false
      if (unlockAbr) video.removeEventListener('loadeddata', unlockAbr)
      pendingAbrUnlock = undefined
      if (height === 'auto') {
        pinnedGuard.arm(undefined, Date.now())
        return enqueueQuality(async () => {
          if (stopped()) return
          activePlayer.configure({ abr: { enabled: true, restrictToElementSize: true, restrictions: { minHeight: 0, maxHeight: Infinity } } })
        })
      }
      const targetHeight = resolveQualityHeight(heights, height)
      const format = targetHeight === undefined
        ? undefined
        : videoPool
            .filter((candidate) => qualityTierHeight(candidate) === targetHeight)
            .sort((a, b) => b.bitrate - a.bitrate)[0]
      if (!format) return Promise.resolve()
      pinnedGuard.arm(targetHeight, Date.now())
      return enqueueQuality(async () => {
        if (stopped()) return
        await switchVideoFormat(format, {
          forceClear: false,
          safeMargin: SAFE_MARGIN_SECONDS,
          // restrictToElementSize also restricts manual picks, so it has to come off before selecting a taller track
          abrConfig: { abr: { enabled: false, restrictToElementSize: false, restrictions: { minHeight: 0, maxHeight: Infinity } } },
          preferLowestBitrateVariant: false,
          stopped,
        })
      })
    }

    if (!session.isLive && !preview) {
      let steppingDown = false
      pinnedWatchTimer = setInterval(() => {
        if (destroyed || steppingDown || pinnedGuard.activeHeight === undefined) return
        const ahead = video.buffered ? bufferedAhead(video.buffered, video.currentTime) - video.currentTime : 0
        const stalled = !lineWasGone() && (isBuffering || (typeof video.readyState === 'number' && video.readyState < 3 && ahead < 0.25))
        if (!pinnedGuard.check(Date.now(), {
          paused: video.paused,
          ended: Boolean(video.ended),
          seeking: Boolean(video.seeking),
          stalled,
          currentTime: video.currentTime,
        })) return
        const activeVariant = activePlayer.getVariantTracks?.().find((candidate) => candidate.active)
        const activeVariantHeight = normalizeQualityHeight(activeVariant?.height ?? undefined, activeVariant?.width ?? undefined) ?? 0
        const currentHeight = activeVariantHeight > 0
          ? Math.min(pinnedGuard.activeHeight, activeVariantHeight)
          : pinnedGuard.activeHeight
        const fallback = pickFallbackFormat(videoPool, currentHeight, pinnedGuard.measuredBps)
        const fallbackTier = fallback ? qualityTierHeight(fallback) : undefined
        if (!fallback?.height || fallbackTier === undefined) {
          pinnedGuard.arm(undefined, Date.now())
          return
        }
        steppingDown = true
        const token = ++qualityRequestId
        const stopped = () => destroyed || token !== qualityRequestId
        pinnedGuard.noteFallback(fallbackTier, Date.now())
        const targetCap = restrictionHeight(fallback) ?? fallback.height
        const measured = pinnedGuard.measuredBps
        const unlockAbrConfig = {
          abr: {
            enabled: true,
            restrictToElementSize: false,
            defaultBandwidthEstimate: Math.max(250_000, Math.round(measured ? measured * 0.75 : fallback.bitrate * 1.15)),
            restrictions: { minHeight: 0, maxHeight: targetCap },
          },
        }
        void enqueueQuality(async () => {
          if (stopped()) return
          const switched = await switchVideoFormat(fallback, {
            forceClear: true,
            safeMargin: 0,
            abrConfig: { abr: { enabled: false, restrictToElementSize: false, restrictions: { minHeight: 0, maxHeight: Infinity } } },
            unlockAbrOnDelivery: unlockAbrConfig,
            preferLowestBitrateVariant: true,
            stopped,
          })
          if (switched && !stopped()) onQualityFallback?.(fallbackTier)
        }).catch(() => {}).finally(() => {
          steppingDown = false
        })
      }, 1_000)
    }

    // A preloaded Short can leave the screen and return within the same playback session.
    const play = async (activation?: AbortSignal) => {
      if (destroyed || failed || signal.aborted || activation?.aborted) return
      for (const mutedAttempt of [false, true]) {
        try {
          await video.play()
          return
        } catch (error) {
          const name = (error as { name?: string } | null)?.name
          if (destroyed || failed || signal.aborted || activation?.aborted || name === 'AbortError') return
          // Only a browser autoplay restriction can be resolved by trying again without sound.
          if (name === 'NotAllowedError' && !mutedAttempt && !video.muted) {
            video.muted = true
            onAutoplayMuted?.()
            continue
          }
          if (mutedAttempt) video.muted = false
          if (name === 'NotAllowedError') onAutoplayRefused?.()
          else {
            failed = true
            onError(error)
          }
          return
        }
      }
    }
    const waitForVodPlayStart = async (playAttempt: Promise<void>) => {
      if (signal.aborted) throw signal.reason
      let timer: ReturnType<typeof setTimeout> | undefined
      let onAbort: (() => void) | undefined
      try {
        await Promise.race([
          playAttempt,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, PLAY_START_TIMEOUT_MS)
            ;(timer as { unref?: () => void }).unref?.()
          }),
          new Promise<never>((_resolve, reject) => {
            onAbort = () => reject(signal.reason)
            signal.addEventListener('abort', onAbort, { once: true })
          }),
        ])
      } finally {
        clearTimeout(timer)
        if (onAbort) signal.removeEventListener('abort', onAbort)
      }
    }
    if (autoPlay) {
      // live does not await play(): a live element that is gap-jumping can leave that promise pending indefinitely;
      // previews also return controls/storyboards immediately, and VOD bounds play() so stalled MSE exposes controls
      if (session.isLive || preview) void play()
      else await waitForVodPlayStart(play())
    }

    const audioTracks = audioTracksOf(supportedAudio)
    const initialAudio = session.audioFormats.find((format) => format.key === session.selectedAudioKey)
    if (onAudioLayouts && layouts.multiple && !preview && !destroyed) {
      refreshAudioLayouts = () => {
        if (!destroyed) onAudioLayouts(layouts.read(activePlayer.getVariantTracks())?.state)
      }
      for (const event of AUDIO_LAYOUT_EVENTS) activePlayer.addEventListener(event, refreshAudioLayouts)
      refreshAudioLayouts()
    }
    let activeAudioKey = initialAudio?.key
    let preferredChannels: number | undefined
    let audioChain: Promise<unknown> = Promise.resolve()
    let audioRequestId = 0
    let trackRequestId = 0

    const applyAudio = async (trackId: string | undefined, drc: boolean, token: number, channels?: number) => {
      const stopped = () => destroyed || token !== (channels === undefined ? trackRequestId : audioRequestId)
      if (stopped() || session.isLive) return
      const track = pickAudioFormat(supportedAudio, { trackId, drc })
      if (!track) return
      const count = channels ?? preferredChannels
      const available = layouts.multiple && !preview ? layouts.read(activePlayer.getVariantTracks(), track) : undefined
      const choice = count ? available?.choices.get(count) : undefined
      if (channels !== undefined && (!available?.state || !choice)) return
      const playable = available && !choice ? [...available.choices.values()].map(entry => entry.format) : []
      const format = choice?.format ?? pickAudioFormat(playable, { trackId, drc }) ?? track
      if (choice?.variant.active) preferredChannels = count
      if (format.key === activeAudioKey && (!choice || choice.variant.active)) return
      // Shaka 4.16.37 deadlocks StreamingEngine.onUpdate_() if switchInternal_() starts clearBuffer_() while a
      // stream.createSegmentIndex() init request is in flight: case 6 schedules an update while clearingBuffer is true,
      // and case 1 returns before resetting updateTimer, leaving a dead non-null timer that blocks every later update
      // and seek. Wait for in-flight init fetches to settle and re-sync the frame format if an old init ran meanwhile.
      const selectFormat = async (key: string) => {
        await api.selectAudioFormat(session.id, key)
        activeAudioKey = key
      }
      const otherVoice = session.audioFormats.find(({ key }) => key === activeAudioKey)?.audioTrackId !== format.audioTrackId
      const drained = await drainAndSelect(bridge, stopped, () => selectFormat(format.key))
      // with a margin Shaka keeps what was played, and somebody who goes back there would hear the old voice
      const safeMargin = video.paused || otherVoice ? 0 : SAFE_MARGIN_SECONDS
      if (choice && count) {
        // ABR can change the active video during the frame round trip. Re-read its playable pair and
        // check the actual switch because Shaka silently declines a newly restricted variant.
        try {
          if (!drained) return
          const latest = layouts.read(activePlayer.getVariantTracks(), track)
          const target = latest?.choices.get(count)
          if (target?.format.key !== format.key || (channels !== undefined && !latest?.state)) return
          if (!target.variant.active) activePlayer.selectVariantTrack(target.variant, true, safeMargin)
        } finally {
          if (!destroyed) {
            const actual = layouts.read(activePlayer.getVariantTracks())?.current ?? available?.current
            if (actual && actual.key !== activeAudioKey) await selectFormat(actual.key)
            if (!stopped() && actual?.key === format.key) preferredChannels = count
          }
        }
        return
      }
      if (!drained) return
      const variants = activePlayer.getVariantTracks?.() ?? []
      const repId = audioRepresentationId(format)
      const exact = variants.filter((candidate) => candidate.originalAudioId === repId)
      const matching = exact.length > 0
        ? exact
        : (() => {
            const ids = new Set(
              supportedAudio
                .filter((candidate) => candidate.audioTrackId === format.audioTrackId && Boolean(candidate.isDrc) === Boolean(format.isDrc))
                .map(audioRepresentationId),
            )
            return variants.filter((candidate) => candidate.originalAudioId !== null && ids.has(candidate.originalAudioId))
          })()
      const sample = matching[0]
      if (!sample) return
      // With manual quality (ABR off), selectAudioTrack picks the first (lowest-bitrate) audio representation in the
      // AdaptationSet, so select the exact highest-bitrate variant directly when ABR is disabled.
      const abrEnabled = activePlayer.getConfiguration?.().abr?.enabled !== false
      const audioTrack = abrEnabled
        ? activePlayer.getAudioTracks?.().find((candidate) =>
            candidate.language === sample.language
            && candidate.label === sample.label
            && candidate.codecs === sample.audioCodec
            && (candidate.roles[0] ?? '') === (sample.audioRoles?.[0] ?? '')
            && (sample.channelsCount == null || candidate.channelsCount == null || candidate.channelsCount === sample.channelsCount),
          )
        : undefined
      if (audioTrack) {
        activePlayer.selectAudioTrack(audioTrack, safeMargin)
        return
      }
      const activeVideoId = variants.find((candidate) => candidate.active)?.originalVideoId
      const target = (activeVideoId ? matching.find((candidate) => candidate.originalVideoId === activeVideoId) : undefined) ?? sample
      activePlayer.selectVariantTrack(target, true, safeMargin)
    }

    // A channel pick waits for a pending language or DRC change. A newer track supersedes both.
    const selectAudio = (trackId: string | undefined, drc: boolean, channels?: number) => {
      const token = ++audioRequestId
      if (channels === undefined) trackRequestId = token
      const run = audioChain.then(() => applyAudio(trackId, drc, token, channels)).finally(refreshAudioLayouts)
      audioChain = run.catch(() => {})
      return run
    }

    const hasDrc = (trackId?: string) => !session.isLive && trackHasDrc(supportedAudio, trackId)

    // Shaka is addressed by the numeric id it assigned: `getTextTracks` builds fresh objects on every call
    const captionIds = new Map<string, number>()
    let captionChain: Promise<unknown> = Promise.resolve()

    let captionRevision = 0
    const applyCaption = async (revision: number, trackId: string, translateTo?: string, withOriginal?: boolean) => {
      if (destroyed || revision !== captionRevision) return
      const track = session.captionTracks.find((candidate) => candidate.id === trackId)
      if (!track) return
      const key = JSON.stringify([trackId, translateTo, !!withOriginal])
      if (!captionIds.has(key)) {
        const vtt = await api.captionCues(session.id, trackId, translateTo, withOriginal)
        if (destroyed || revision !== captionRevision) return
        const url = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }))
        captionUrls.push(url)
        const label = captionLabel(session.captionTracks, session.translationLanguages, { trackId, translateTo, withOriginal }) ?? track.label
        const added = await activePlayer.addTextTrackAsync(url, translateTo ?? track.languageCode, 'subtitles', 'text/vtt', undefined, label)
        if (destroyed) return
        captionIds.set(key, added.id)
      }
      if (revision !== captionRevision) return
      const target = activePlayer.getTextTracks().find((candidate) => candidate.id === captionIds.get(key))
      if (!target) return
      activePlayer.selectTextTrack(target)
      activePlayer.setTextTrackVisibility(true)
    }

    // Shaka adds tracks in order, but hiding captions must never wait for the network.
    const selectCaption = async (trackId: string | undefined, translateTo?: string, withOriginal?: boolean) => {
      const revision = ++captionRevision
      if (!trackId) {
        if (!destroyed) activePlayer.setTextTrackVisibility(false)
        return
      }
      const run = captionChain.then(() => applyCaption(revision, trackId, translateTo, withOriginal))
      captionChain = run.catch(() => {})
      return run
    }

    return {
      player: activePlayer,
      play,
      cancelLiveCatchUp,
      destroy,
      heights,
      qualityOptions,
      hdrTrackIds,
      selectQuality,
      audioTracks,
      audioTrackId: initialAudio?.audioTrackId,
      hasDrc,
      selectAudio,
      lengthSeconds: session.lengthSeconds,
      storyboards: session.storyboards,
      captionTracks: session.captionTracks,
      translationLanguages: session.translationLanguages,
      selectCaption,
      // REPORTED rather than hardcoded false: the live branch falls through to this same return, and returning false is what left a live stream showing a 3348:27:07 / 0:00 clock instead of a LIVE badge
      isLive: session.isLive,
    }
  } catch (error) {
    failed = true
    await destroy()
    throw error instanceof shaka.util.Error ? describeShakaError(error) : error
  }
}
