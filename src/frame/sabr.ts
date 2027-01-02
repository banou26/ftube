import type {
  PlayerHttpRequest,
  PlayerHttpResponse,
  RequestFilter,
  ResponseFilter,
  SabrPlayerAdapter,
  SabrRequestMetadata,
} from 'googlevideo/sabr-streaming-adapter'
import type { SabrFormat } from 'googlevideo/shared-types'
import type { CacheManager, RequestMetadataManager } from 'googlevideo/utils'
import type { PlaybackFormat, PlaybackSnapshot, SegmentEnvelope, SegmentRequest } from './protocol'
import type { SabrSource } from './innertube'

import { AbortSignal, MediaSource } from '@banou/ponyfill'
import { BinaryReader, BinaryWriter, WireType } from '@bufbuild/protobuf/wire'
import { SabrStreamingAdapter, SabrUmpProcessor } from 'googlevideo/sabr-streaming-adapter'
import { LiveMetadata, MediaHeader, SabrContextWritePolicy, UMPPartId, VideoPlaybackAbrRequest } from 'googlevideo/protos'
import { FormatKeyUtils } from 'googlevideo/utils'
import { GVS_ORIGIN_KEY } from './innertube'
import { NO_SOUND_FORMAT, refusedWith } from './protocol'
import { egressFetch } from './egress'
import { pickAudioFormat, pickInitialVideoFormat, shownFormats, type VideoSelection } from './formats'

type AdapterState = {
  snapshot: PlaybackSnapshot
  audio?: SabrFormat
  video?: SabrFormat
  requestFilter?: RequestFilter
  responseFilter?: ResponseFilter
  metadata?: RequestMetadataManager
  cache?: CacheManager | null
}

type ExecutedResponse = PlayerHttpResponse & {
  metadata: SabrRequestMetadata
  elapsedMs: number
  endOfTrack: boolean
  partial: boolean
  partTypes: number[]
  incomplete?: { actual: number, expected: number }
}

/** The position googlevideo reads as a live stream's head: it answers with a seek and the segment two behind it, as
    youtube.com's live player asks first. */
export const LIVE_HEAD_MS = Number.MAX_SAFE_INTEGER

/** Populates default playback authorization, AV1 threshold, audio track, and DRC fields on a SABR ABR request. */
export const applyClientAbrDefaults = (
  decoded: ReturnType<typeof VideoPlaybackAbrRequest.decode>,
  audioFormat: Pick<SabrFormat, 'audioTrackId' | 'isDrc'> | undefined,
) => {
  decoded.clientAbrState ??= {}
  decoded.clientAbrState.playbackAuthorization ??= {
    authorizedFormats: [
      { trackType: 1, isHdr: false },
      { trackType: 2, isHdr: false },
      { trackType: 2, isHdr: true },
    ],
  }
  decoded.clientAbrState.av1QualityThreshold = 1_080
  if (audioFormat) {
    decoded.clientAbrState.audioTrackId = audioFormat.audioTrackId
    decoded.clientAbrState.drcEnabled = audioFormat.isDrc ?? false
  }
}

const MAX_SEGMENT_ATTEMPTS = 3
const MAX_HARVESTED_SEGMENT_BYTES = 32 * 1024 * 1024
const MAX_MEDIA_CACHE_BYTES = 32 * 1024 * 1024
const VOD_PRUNE_THRESHOLD_BYTES = 16 * 1024 * 1024
const VOD_BEHIND_KEEP_MS = 30_000
const START_TIME_TOLERANCE_MS = 2
const REFRESH_ERROR = 'SabrSessionRefreshError'
// under Shaka's own 30s segment timeout, so a wait turns into a retry we control
const LIVE_SEGMENT_WAIT_MS = 20_000
// delivered segments kept in the timeline the live manifest ends with
const LIVE_TIMELINE_LIMIT = 48
// a live session keeps answers from this many segments behind the server's head on, and its pump starts there when the opening answer brought no segment
const LIVE_START_SEGMENTS = 3
// how much of a live stream is loaded past what the player asked for last
const LIVE_AHEAD_MS = 30_000
const LIVE_REFUSALS = 2

const bytes = (value: ArrayBuffer | ArrayBufferView | null | undefined) => {
  if (!value) return undefined
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
}

const headers = (input: Headers) => Object.fromEntries(input.entries())

const bytesToHex = (input: Uint8Array) => Array.from(input, (byte) => byte.toString(16).padStart(2, '0')).join('')

const base64ToKey = (token: string) => {
  try {
    const normalized = token.replace(/-/g, '+').replace(/_/g, '/')
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
    const raw = atob(padded)
    const out = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i)
    return bytesToHex(out)
  } catch {
    return undefined
  }
}

export const wait = (durationMs: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason)
  const complete = () => {
    signal?.removeEventListener('abort', aborted)
    resolve()
  }
  const timer = setTimeout(complete, durationMs)
  const aborted = () => {
    clearTimeout(timer)
    signal?.removeEventListener('abort', aborted)
    reject(signal?.reason)
  }
  signal?.addEventListener('abort', aborted, { once: true })
})

export type SabrSessionRefreshError = Error & { status?: number, waitExhausted?: boolean }

const refreshError = (message: string, status?: number): SabrSessionRefreshError =>
  Object.assign(new Error(message), { name: REFRESH_ERROR, ...(status !== undefined ? { status } : {}) })

export const isSabrSessionRefreshError = (error: unknown): error is SabrSessionRefreshError =>
  error instanceof Error && error.name === REFRESH_ERROR

export const raceAbort = <T>(value: Promise<T> | T, signal?: AbortSignal): Promise<T> => {
  const promise = Promise.resolve(value)
  if (!signal) return promise
  if (signal.aborted) {
    void promise.catch(() => {})
    return Promise.reject(signal.reason)
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      void promise.catch(() => {})
      reject(signal.reason)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (resolved) => {
        signal.removeEventListener('abort', onAbort)
        resolve(resolved)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

type UmpVarInt = { value: number, offset: number }

const readUmpVarIntLength = (first: number) =>
  first < 128 ? 1 : first < 192 ? 2 : first < 224 ? 3 : first < 240 ? 4 : 5

const COMPACT_HEAD_THRESHOLD = 32

export const createUmpFramer = () => {
  let chunks: Uint8Array[] = []
  let headIndex = 0
  let headOffset = 0
  let bufferedBytes = 0

  const peekByte = (offset: number): number | undefined => {
    if (offset >= bufferedBytes) return undefined
    let remaining = offset
    for (let index = headIndex; index < chunks.length; index += 1) {
      const chunk = chunks[index]!
      const start = index === headIndex ? headOffset : 0
      const available = chunk.byteLength - start
      if (remaining < available) return chunk[start + remaining]
      remaining -= available
    }
    return undefined
  }

  const peekVarInt = (offset: number): UmpVarInt | undefined => {
    const first = peekByte(offset)
    if (first === undefined) return undefined
    const length = readUmpVarIntLength(first)
    if (offset + length > bufferedBytes) return undefined
    if (length === 1) return { value: first, offset: offset + 1 }
    if (length === 2) return { value: (first & 0x3f) + 64 * peekByte(offset + 1)!, offset: offset + 2 }
    if (length === 3) {
      return {
        value: (first & 0x1f) + 32 * (peekByte(offset + 1)! + 256 * peekByte(offset + 2)!),
        offset: offset + 3,
      }
    }
    if (length === 4) {
      return {
        value: (first & 0x0f) + 16 * (peekByte(offset + 1)! + 256 * (peekByte(offset + 2)! + 256 * peekByte(offset + 3)!)),
        offset: offset + 4,
      }
    }
    const b1 = peekByte(offset + 1)!
    const b2 = peekByte(offset + 2)!
    const b3 = peekByte(offset + 3)!
    const b4 = peekByte(offset + 4)!
    return {
      value: b1 + 256 * (b2 + 256 * (b3 + 256 * b4)),
      offset: offset + 5,
    }
  }

  const takeBytes = (byteLength: number): Uint8Array => {
    const encoded = new Uint8Array(byteLength)
    let copied = 0
    while (copied < byteLength) {
      const chunk = chunks[headIndex]!
      const available = chunk.byteLength - headOffset
      const need = Math.min(available, byteLength - copied)
      encoded.set(chunk.subarray(headOffset, headOffset + need), copied)
      copied += need
      headOffset += need
      if (headOffset === chunk.byteLength) {
        headIndex += 1
        headOffset = 0
      }
    }
    bufferedBytes -= byteLength
    if (bufferedBytes === 0) {
      chunks = []
      headIndex = 0
      headOffset = 0
    } else if (headIndex >= COMPACT_HEAD_THRESHOLD) {
      chunks = chunks.slice(headIndex)
      headIndex = 0
    }
    return encoded
  }

  return {
    push(chunk: Uint8Array) {
      if (chunk.byteLength > 0) {
        chunks.push(chunk)
        bufferedBytes += chunk.byteLength
      }
      const frames: { type: number, data: Uint8Array, payload: Uint8Array }[] = []
      while (bufferedBytes > 0) {
        const type = peekVarInt(0)
        if (!type) break
        const size = peekVarInt(type.offset)
        if (!size || size.offset + size.value > bufferedBytes) break
        const encoded = takeBytes(size.offset + size.value)
        frames.push({
          type: type.value,
          data: encoded,
          payload: encoded.subarray(size.offset),
        })
      }
      return frames
    },
    get partial() { return bufferedBytes > 0 },
  }
}

const createProgressThrottle = (emit: (phase: string) => void, intervalMs = 250) => {
  let lastPhase: string | undefined
  let lastBodyAt = -Infinity
  return (phase: string) => {
    if (phase !== 'body' || lastPhase !== 'body') {
      lastPhase = phase
      if (phase === 'body') lastBodyAt = performance.now()
      emit(phase)
      return
    }
    const now = performance.now()
    if (now - lastBodyAt < intervalMs) return
    lastBodyAt = now
    emit(phase)
  }
}

type UmpFrame = ReturnType<ReturnType<typeof createUmpFramer>['push']>[number]
type CollectedUmpSegment = {
  formatKey: string
  header: ReturnType<typeof MediaHeader.decode>
  data: Uint8Array
  elapsedMs: number
}

export const createUmpSegmentCollector = () => {
  const pending = new Map<number, {
    header: ReturnType<typeof MediaHeader.decode>
    chunks: Uint8Array[]
    size: number
    startedAt: number
  }>()
  return {
    push(frame: UmpFrame): CollectedUmpSegment | undefined {
      if (frame.type === UMPPartId.MEDIA_HEADER) {
        const header = MediaHeader.decode(frame.payload)
        pending.set(header.headerId ?? 0, { header, chunks: [], size: 0, startedAt: performance.now() })
        return
      }
      if (frame.type !== UMPPartId.MEDIA && frame.type !== UMPPartId.MEDIA_END) return
      const headerId = frame.payload[0]
      if (headerId === undefined) return
      const segment = pending.get(headerId)
      if (!segment) return
      if (frame.type === UMPPartId.MEDIA) {
        const chunk = frame.payload.subarray(1)
        segment.size += chunk.byteLength
        if (segment.size > MAX_HARVESTED_SEGMENT_BYTES) pending.delete(headerId)
        else segment.chunks.push(chunk)
        return
      }
      pending.delete(headerId)
      const expected = Number(segment.header.contentLength ?? 0)
      if (expected > 0 && segment.size !== expected) return
      const data = new Uint8Array(segment.size)
      let offset = 0
      for (const chunk of segment.chunks) {
        data.set(chunk, offset)
        offset += chunk.byteLength
      }
      return {
        formatKey: FormatKeyUtils.fromMediaHeader(segment.header),
        header: segment.header,
        data,
        elapsedMs: Math.max(0, performance.now() - segment.startedAt),
      }
    },
    clear: () => pending.clear(),
  }
}

export const inspectUmpChunks = (chunks: Uint8Array[]) => {
  const framer = createUmpFramer()
  const partTypes: number[] = []
  for (const chunk of chunks) {
    for (const frame of framer.push(chunk)) partTypes.push(frame.type)
  }
  return {
    endOfTrack: partTypes.includes(UMPPartId.END_OF_TRACK),
    partial: framer.partial,
    partTypes,
  }
}

// UMP part 69, which googlevideo 4.0.4 does not name
const CUEPOINT_LIST = 69

type Cuepoint = { id: string, startMs: number, durationMs: number }

// read as googlevideo 5's SabrStream reads a CuepointList: each CuepointInfo (1) holds a cuepoint (1) and a timeRange (4)
const readCuepoints = (payload: Uint8Array) => {
  const cuepoints: Cuepoint[] = []
  const list = new BinaryReader(payload)
  while (list.pos < list.len) {
    const [field, wireType] = list.tag()
    if (field !== 1) {
      list.skip(wireType)
      continue
    }
    const info = new BinaryReader(list.bytes())
    let id = '', durationSec = 0, playheadSec = 0, startTicks = 0, timescale = 1_000
    while (info.pos < info.len) {
      const [infoField, infoType] = info.tag()
      if (infoField !== 1 && infoField !== 4) {
        info.skip(infoType)
        continue
      }
      const inner = new BinaryReader(info.bytes())
      while (inner.pos < inner.len) {
        const [innerField, innerType] = inner.tag()
        if (infoField === 1 && innerField === 3) durationSec = inner.double()
        else if (infoField === 1 && innerField === 4) playheadSec = inner.double()
        else if (infoField === 1 && innerField === 6) id = inner.string()
        else if (infoField === 4 && innerField === 1) startTicks = Number(inner.int64())
        else if (infoField === 4 && innerField === 3) timescale = inner.int32()
        else inner.skip(innerType)
      }
    }
    const startMs = Math.floor((startTicks / timescale - playheadSec) * 1_000)
    const durationMs = Math.round(durationSec * 1_000)
    // a time that is not finite would make every later request fail to encode, for the rest of the session
    if (id && Number.isFinite(startMs) && Number.isFinite(durationMs)) cuepoints.push({ id, startMs, durationMs })
  }
  return cuepoints
}

/* VideoPlaybackAbrRequest's ssapPlaybackInfos (24), which googlevideo 4.0.4 does not encode: cuepointId 7, state 8 (11,
   RATECONTROL_CLIENT, what youtube.com sends with no ad played), startTimeMs 10, durationMs 11 */
const encodeSsapPlaybackInfos = (cuepoints: Iterable<Cuepoint>) => {
  const writer = new BinaryWriter()
  for (const { id, startMs, durationMs } of cuepoints) {
    writer.tag(24, WireType.LengthDelimited).fork()
      .tag(7, WireType.LengthDelimited).string(id)
      .tag(8, WireType.Varint).int32(11)
      .tag(10, WireType.Varint).int64(startMs)
      .tag(11, WireType.Varint).int64(durationMs)
      .join()
  }
  return writer.finish()
}

const describeNoMedia = (response: ExecutedResponse) => {
  const sabrError = response.metadata.error?.sabrError
  if (sabrError) return `SABR error ${sabrError.type ?? 'unknown'}:${sabrError.code ?? 'unknown'}`
  const streamStatus = response.metadata.streamInfo?.streamProtectionStatus?.status
  if (streamStatus !== undefined) return `SABR stream status ${streamStatus}`
  if (response.metadata.streamInfo?.reloadPlaybackContext) return 'SABR player reload requested'
  if (response.partial) return 'truncated UMP response'
  const parts = response.partTypes.map((type) => UMPPartId[type] ?? String(type)).join(', ')
  return parts ? `UMP response contained ${parts}` : 'UMP response contained no parts'
}

const createPlayerAdapter = (state: AdapterState): SabrPlayerAdapter => ({
  initialize: (_player, metadata, cache) => {
    state.metadata = metadata
    state.cache = cache
  },
  getPlayerTime: () => state.snapshot.currentTimeMs / 1_000,
  getPlaybackRate: () => state.snapshot.playbackRate,
  getBandwidthEstimate: () => state.snapshot.bandwidthEstimate,
  getActiveTrackFormats: () => ({ audioFormat: state.audio, videoFormat: state.video }),
  registerRequestInterceptor: (interceptor) => {
    state.requestFilter = interceptor
  },
  registerResponseInterceptor: (interceptor) => {
    state.responseFilter = interceptor
  },
  dispose: () => {},
})

// Returns the MP4 init prefix through `moov` when `data` actually carries one, else undefined (never treats WebM or plain media boxes as init).
const extractMoovInit = (data: Uint8Array): Uint8Array | undefined => {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let offset = 0
  while (offset + 8 <= view.byteLength) {
    const size = view.getUint32(offset)
    if (size < 8 || offset + size > view.byteLength) return undefined
    const type = String.fromCharCode(
      view.getUint8(offset + 4),
      view.getUint8(offset + 5),
      view.getUint8(offset + 6),
      view.getUint8(offset + 7),
    )
    offset += size
    if (type === 'moov') return data.subarray(0, offset)
  }
  return undefined
}

// rangeless (live) only: a VOD range answer ends with a sidx that cutting at moov would drop
const initSegmentPrefix = (data: Uint8Array) => extractMoovInit(data) ?? data

/** Callbacks a live SABR session uses to notify its owner of delivered media and session-level refusals. */
export type LiveSessionCallbacks = {
  onLiveMedia?: () => void
  onLiveRefresh?: (reason: string, status?: number) => void
}

/**
 * One SABR playback session over a source.
 *
 * `liveFromMs` is where a live session starts asking: a refreshed session passes the previous session's timeline end so
 * it continues there. Without it, the first answer's LIVE_METADATA decides the start, a few segments behind the head.
 *
 * With `soundOnly` it never asks for the picture: not beside the sound at a start or a seek, nor to follow a live stream.
 */
export const createSabrSession = (
  source: SabrSource,
  maxHeight = 1_080,
  liveFromMs?: number,
  stableVolume = false,
  callbacks?: LiveSessionCallbacks,
  videoSelection?: Omit<VideoSelection, 'maxHeight'>,
  { soundOnly = false, audioTrackId, audioLanguage }: { soundOnly?: boolean, audioTrackId?: string, audioLanguage?: string } = {},
) => {
  const videoFormats = shownFormats(source.playbackFormats).filter((format) => format.width && format.height)
  const audioFormats = source.playbackFormats.filter((format) => !format.width)
  const initialVideoFormat = pickInitialVideoFormat(
    videoFormats,
    { maxHeight, ...videoSelection },
    (mimeType) => MediaSource.isTypeSupported(mimeType),
  )
  const supportedAudio = audioFormats.filter((format) => MediaSource.isTypeSupported(format.mimeType))
  if (audioFormats.length && !supportedAudio.length) throw new Error(NO_SOUND_FORMAT)
  const initialAudioFormat = pickAudioFormat(supportedAudio, { trackId: audioTrackId, language: audioLanguage, drc: !source.isLive && stableVolume })
  if (!initialVideoFormat || !initialAudioFormat) throw new Error('youtube: no supported audio and video formats')
  let videoFormat: PlaybackFormat = initialVideoFormat
  let audioFormat: PlaybackFormat = initialAudioFormat
  // the track asked for first, whose answers bring the other one along where that is wanted
  const leadTrack: 'audio' | 'video' = soundOnly ? 'audio' : 'video'
  const leadFormat = () => soundOnly ? audioFormat : videoFormat
  // A prewarm can be refused before the player requests its first piece. Keep that answer for
  // the player, but forget the preliminary prompt once the stream delivers real media.
  let startupLogin = source.startupLogin
  let signInError: Error | undefined
  const stopForLogin = () => {
    if (!startupLogin) return
    signInError ??= refusedWith(startupLogin)
    throw signInError
  }
  // Every live stream measured used 5s segments
  const targetDurationMs = initialVideoFormat.targetDurationMs ?? initialAudioFormat.targetDurationMs ?? 5_000
  /* a live segment is asked for at its middle, never its start: the server can answer a start with the segment that
     ENDS there (measured 2026-11-09 on rFZHOHl-L8A, in 10 of 12 sessions), so a pump holding that segment's video was
     sent its audio again and fell behind the head at one segment per three answers */
  const insideLiveSegment = (startMs: number) => startMs + targetDurationMs / 2

  const byKey = new Map(source.formats.map((format) => [FormatKeyUtils.fromFormat(format), format]))
  const playbackByKey = new Map(source.playbackFormats.map((format) => [format.key, format]))
  const state: AdapterState = {
    snapshot: {
      currentTimeMs: 0,
      playbackRate: 1,
      bandwidthEstimate: 10_000_000,
      viewportWidth: 1_280,
      viewportHeight: 720,
    },
    audio: byKey.get(audioFormat.key),
    video: byKey.get(videoFormat.key),
  }
  const adapter = new SabrStreamingAdapter({
    clientInfo: source.clientInfo as never,
    playerAdapter: createPlayerAdapter(state),
  })
  adapter.setStreamingURL(source.streamingUrl)
  adapter.setUstreamerConfig(source.ustreamerConfig)
  adapter.setServerAbrFormats(source.formats)
  const coldTokenKeys = new Set<string>()
  const coldTokenStrings = new Set<string>()
  let activeRequestStartTimeMs = 0
  adapter.onMintPoToken(async () => {
    if (source.mintWithKind) {
      const { token, kind } = await source.mintWithKind({ startTimeMs: activeRequestStartTimeMs })
      if (kind === 'cold') {
        coldTokenStrings.add(token)
        const key = base64ToKey(token)
        if (key) coldTokenKeys.add(key)
      }
      return token
    }
    return source.mint()
  })
  adapter.attach(null)

  /* Status 3 asks for a new BotGuard session. Status 2 is told to the tokens of a `brief` one, through every retry, and
     a new session cleared it on the same stream 5 of 5 times. So a status 2 on a segment it could not use replaces the
     session too, once per stream so it cannot loop. */
  let replacedOnStatus2 = false
  const recoverFor = async (streamStatus: number | undefined): Promise<boolean> => {
    if (streamStatus === 3) {
      await source.recoverMint()
      return true
    }
    if (streamStatus !== 2 || replacedOnStatus2) return false
    replacedOnStatus2 = true
    await source.recoverMint()
    return true
  }

  type CachedMedia = CollectedUmpSegment & {
    cacheKey: string
    durationMs?: number
    sequenceNumber?: number
    startMs: number
    track: 'audio' | 'video'
    harvestElapsedMs?: number
  }
  type ActiveHarvest = {
    done: Promise<void>
    formatKeys: Set<string>
    generation: number
    fromInit: boolean
    startTimeMs: number
    onProgress: Set<(phase: string) => void>
    reader: ReadableStreamDefaultReader<Uint8Array>
  }
  const mediaCache = new Map<string, CachedMedia>()
  let mediaCacheBytes = 0
  // only delivered segments are advertised; the server answers a live request at its address clamped into its DVR window (12 h deep on a 24/7 stream, measured 2026-11-06), so an answer to media time 0 is the window's OLDEST segment
  const liveTimeline = new Map<number, { sequenceNumber: number, startMs: number, durationMs: number }>()
  // LIVE_METADATA's head: the start of the newest segment the server has
  let liveHeadMs: number | undefined
  let liveStartMs = liveFromMs
  // LIVE_METADATA's oldest seekable time, where the server's DVR window starts
  let liveWindowStartMs: number | undefined
  const noteLiveHead = (payload: Uint8Array) => {
    const metadata = LiveMetadata.decode(payload)
    const windowStartMs = Number(metadata.minSeekableTimeTicks) / (metadata.minSeekableTimescale ?? 0) * 1_000
    if (Number.isFinite(windowStartMs) && windowStartMs > 0) liveWindowStartMs = Math.max(liveWindowStartMs ?? 0, windowStartMs)
    const headMs = Number(metadata.headTimeMs)
    if (!Number.isFinite(headMs) || headMs <= 0) return
    liveHeadMs = Math.max(liveHeadMs ?? headMs, headMs)
    liveStartMs ??= headMs - LIVE_START_SEGMENTS * targetDurationMs
  }
  /* before the start, only an answer near its address is kept: an answer to media time 0, the window's oldest segment,
     is not. Near, not at: an address on a segment's start was measured answered with the segment before it (2026-11-06). */
  const keepsLiveMedia = (startMs: number, askedMs: number) => liveStartMs !== undefined
    && (startMs >= liveStartMs || Math.abs(startMs - askedMs) <= LIVE_START_SEGMENTS * targetDurationMs)
  const liveEndMs = () => [...liveTimeline.values()]
    .reduce((end, segment) => Math.max(end, segment.startMs + segment.durationMs), liveStartMs ?? 0)
  /* an ad cuepoint is announced (CUEPOINT_LIST) on a "backoff, no media" answer at its segment, which stays refused until
     a request names the cuepoint. youtube.com names it in every request until its buffer passes the cuepoint's end.
     Measured 2026-11-10 on rFZHOHl-L8A, a 60 s cuepoint every 36 segments: asked again naming it, 11 of 11 were served,
     6 of them after the server's 5 s backoff; another video format, youtube.com's top-level fields or its ClientAbrState
     fields were refused 2 of 2 each, and without the name 6 of 6 were refused for good. The DVR window behind the head
     has them too, so a request names those at its own position: the pump's at the head, a seek's hours behind it. */
  const cuepoints = new Map<string, Cuepoint>()
  const noteCuepoints = (payload: Uint8Array) => {
    for (const cuepoint of readCuepoints(payload)) {
      if (!cuepoints.has(cuepoint.id)) cuepoints.set(cuepoint.id, cuepoint)
    }
  }
  const announcedCuepoints = (positionMs: number) => {
    for (const [id, { startMs, durationMs }] of cuepoints) {
      if (startMs + durationMs <= (liveWindowStartMs ?? 0)) cuepoints.delete(id)
    }
    return [...cuepoints.values()]
      .filter(({ startMs, durationMs }) => startMs < positionMs + targetDurationMs && positionMs < startMs + durationMs)
  }
  const recordLiveSegment = (segment: CachedMedia, targetMs: number) => {
    const { sequenceNumber, startMs, track } = segment
    if (sequenceNumber === undefined) return
    if (track === 'audio' && liveTimeline.has(sequenceNumber)) return
    liveTimeline.set(sequenceNumber, {
      sequenceNumber,
      startMs,
      durationMs: segment.durationMs && segment.durationMs > 0 ? segment.durationMs : targetMs,
    })
    // the lowest sequence goes, not the first filed: a seek's answers hours behind the head arrive after the head's
    while (liveTimeline.size > LIVE_TIMELINE_LIMIT) liveTimeline.delete(Math.min(...liveTimeline.keys()))
  }
  let resolveCacheChange: () => void = () => {}
  let cacheChange = new Promise<void>((resolve) => {
    resolveCacheChange = resolve
  })
  let activeHarvest: ActiveHarvest | undefined

  const notifyCacheChange = () => {
    const resolve = resolveCacheChange
    cacheChange = new Promise<void>((nextResolve) => {
      resolveCacheChange = nextResolve
    })
    resolve()
  }

  const initCacheKey = (formatKey: string) => {
    const sabrFormat = byKey.get(formatKey)
    return sabrFormat && FormatKeyUtils.createSegmentCacheKey({
      itag: sabrFormat.itag,
      xtags: sabrFormat.xtags,
      isInitSeg: true,
    } as never, sabrFormat)
  }

  const storeCollectedSegment = (segment: CollectedUmpSegment, askedMs: number) => {
    const sabrFormat = byKey.get(segment.formatKey)
    if (!sabrFormat) return
    if (segment.header.isInitSeg) {
      const cacheKey = FormatKeyUtils.createSegmentCacheKey(segment.header, sabrFormat)
      const existing = bytes(state.cache?.getInitSegment(cacheKey))
      if (!existing || existing.byteLength < segment.data.byteLength) {
        state.cache?.setInitSegment(cacheKey, segment.data)
      }
      notifyCacheChange()
      return
    }
    const format = playbackByKey.get(segment.formatKey)
    const startMs = Number(segment.header.startMs)
    if (!format || !Number.isFinite(startMs)) return
    if (source.isLive && !keepsLiveMedia(startMs, askedMs)) return
    const cacheKey = `${segment.formatKey}:${startMs}:${segment.header.sequenceNumber ?? ''}`
    if (mediaCache.has(cacheKey)) return
    const cached: CachedMedia = {
      ...segment,
      cacheKey,
      durationMs: segment.header.durationMs === undefined ? undefined : Number(segment.header.durationMs),
      sequenceNumber: segment.header.sequenceNumber,
      startMs,
      track: format.width ? 'video' : 'audio',
      ...(format.width && segment.elapsedMs >= 10 ? { harvestElapsedMs: Math.round(segment.elapsedMs) } : {}),
    }
    mediaCache.set(cacheKey, cached)
    if (cached.track === leadTrack) startupLogin = undefined
    if (source.isLive) {
      recordLiveSegment(cached, targetDurationMs)
    }
    if (source.isLive || !format.initRange) {
      const initKey = initCacheKey(segment.formatKey)
      if (initKey && !bytes(state.cache?.getInitSegment(initKey))?.byteLength) {
        const moov = extractMoovInit(segment.data)
        if (moov?.byteLength) state.cache?.setInitSegment(initKey, moov)
      }
    }
    mediaCacheBytes += segment.data.byteLength
    const keepAnchorMs = Math.min(state.snapshot?.currentTimeMs ?? askedMs, askedMs)
    if (!source.isLive && mediaCacheBytes > VOD_PRUNE_THRESHOLD_BYTES) {
      const keepFromMs = keepAnchorMs - VOD_BEHIND_KEEP_MS
      for (const [key, entry] of mediaCache) {
        if (mediaCacheBytes <= VOD_PRUNE_THRESHOLD_BYTES) break
        if (entry.startMs + (entry.durationMs ?? 0) < keepFromMs) {
          mediaCache.delete(key)
          mediaCacheBytes -= entry.data.byteLength
        }
      }
    }
    if (!source.isLive && mediaCacheBytes > MAX_MEDIA_CACHE_BYTES) {
      for (const [key, entry] of mediaCache) {
        if (mediaCacheBytes <= MAX_MEDIA_CACHE_BYTES) break
        if (entry.startMs + (entry.durationMs ?? 0) <= keepAnchorMs) {
          mediaCache.delete(key)
          mediaCacheBytes -= entry.data.byteLength
        }
      }
    }
    while (mediaCacheBytes > MAX_MEDIA_CACHE_BYTES) {
      const oldest = mediaCache.entries().next().value as [string, CachedMedia] | undefined
      if (!oldest) break
      mediaCache.delete(oldest[0])
      mediaCacheBytes -= oldest[1].data.byteLength
    }
    notifyCacheChange()
    if (source.isLive && cached.sequenceNumber !== undefined) callbacks?.onLiveMedia?.()
  }

  /* A live segment that the manifest lists under `sequenceNumber` at `startMs`. Before the first delivered one it numbers
     them as if each were as long as the next, so there only the time is right: 53SxFKpbKDE had 13 short ones in 12 h, of
     0.3 to 1.2 s (2026-12-26), and the numbers were 13 too high behind them. */
  const findCachedLive = (track: 'audio' | 'video', formatKey: string, sequenceNumber: number, startMs: number) => {
    const insideMs = insideLiveSegment(startMs)
    let there: CachedMedia | undefined
    for (const segment of mediaCache.values()) {
      if (segment.track !== track || segment.formatKey !== formatKey) continue
      if (segment.sequenceNumber === sequenceNumber && Math.abs(segment.startMs - startMs) < targetDurationMs / 2) return segment
      // a live segment's header gives no length
      if (segment.startMs <= insideMs && insideMs < segment.startMs + targetDurationMs && segment.startMs >= (there?.startMs ?? 0)) there = segment
    }
    return there
  }

  const cachedSequenceRange = (track: 'audio' | 'video', formatKey: string) => {
    let oldest: number | undefined
    let newest: number | undefined
    for (const segment of mediaCache.values()) {
      if (segment.track !== track || segment.formatKey !== formatKey) continue
      const sequence = segment.sequenceNumber
      if (sequence === undefined) continue
      if (oldest === undefined || sequence < oldest) oldest = sequence
      if (newest === undefined || sequence > newest) newest = sequence
    }
    return { oldest, newest }
  }

  const startToleranceFor = (formatKey: string) => {
    const format = playbackByKey.get(formatKey)
    return !source.isLive && format && !format.initRange
      ? Math.max(START_TIME_TOLERANCE_MS, Math.floor(targetDurationMs / 4))
      : START_TIME_TOLERANCE_MS
  }

  const findCachedMedia = (track: 'audio' | 'video', formatKey: string, startTimeMs: number) => {
    const toleranceMs = startToleranceFor(formatKey)
    let closest: CachedMedia | undefined
    for (const segment of mediaCache.values()) {
      if (segment.track !== track || segment.formatKey !== formatKey) continue
      if (Math.abs(segment.startMs - startTimeMs) > toleranceMs) continue
      if (!closest || Math.abs(segment.startMs - startTimeMs) < Math.abs(closest.startMs - startTimeMs)) {
        closest = segment
      }
    }
    return closest
  }

  const hasCachedNear = (track: 'audio' | 'video', formatKey: string, targetMs: number) => {
    const toleranceMs = startToleranceFor(formatKey)
    for (const segment of mediaCache.values()) {
      if (segment.track !== track || segment.formatKey !== formatKey) continue
      const durationMs = segment.durationMs ?? 0
      if (durationMs > 0) {
        if (targetMs >= segment.startMs - toleranceMs && targetMs < segment.startMs + durationMs - toleranceMs) {
          return true
        }
      } else if (Math.abs(targetMs - segment.startMs) <= toleranceMs) {
        return true
      }
    }
    return false
  }

  const withAbort = <T>(promise: Promise<T>, signal?: AbortSignal) => {
    if (!signal) return promise
    if (signal.aborted) return Promise.reject(signal.reason)
    return new Promise<T>((resolve, reject) => {
      const aborted = () => reject(signal.reason)
      signal.addEventListener('abort', aborted, { once: true })
      void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', aborted))
    })
  }

  const waitWithProgress = async <T>(
    listeners: Set<(phase: string) => void>,
    progress: (phase: string) => void,
    phase: string,
    promise: Promise<T>,
    waitSignal?: AbortSignal,
  ): Promise<T> => {
    listeners.add(progress)
    try {
      progress(phase)
      return await withAbort(promise, waitSignal)
    } finally {
      listeners.delete(progress)
    }
  }

  const cancelActiveHarvest = async () => {
    const harvest = activeHarvest
    if (!harvest) return
    activeHarvest = undefined
    notifyCacheChange()
    await harvest.reader.cancel().catch(() => {})
  }

  let chain: Promise<unknown> = Promise.resolve()
  // inits fork from the last serial operation so they never overtake pending media work
  let serialTail: Promise<unknown> = Promise.resolve()

  // SabrStreamingAdapter only resets its buffered-range tracking on a *backward* seek
  // clearing it on ANY seek is what makes the next request look like a fresh start; without it the request claims a tiny buffered window far behind the position and the server withholds media entirely (streamProtectionStatus 2 + PLAYBACK_START_POLICY, no MEDIA parts), which the retry loop refresh-loops on
  // the playback cookie is deliberately NOT reset here: it carries session/format state and a seek only changes playerTimeMs, not the session
  let seekGeneration = 0
  let resetGeneration = 0
  let dualMediaGeneration = 0
  const sabrInternals = () => adapter as unknown as {
    initializedFormats?: { clear?: () => void, delete?: (key: string) => void }
    activeDelayPromise?: Promise<void> | null
    lastPlaybackCookie?: unknown
    sabrContexts?: Map<number, unknown>
    activeSabrContextTypes?: Set<number>
    isDisposed?: boolean
  }
  const resetBufferTracking = (formatKeys?: string[]) => {
    const internals = sabrInternals()
    if (!formatKeys) {
      internals.initializedFormats?.clear?.()
      internals.activeDelayPromise = null
      return
    }
    for (const key of formatKeys) internals.initializedFormats?.delete?.(key)
  }
  const waitForSegmentRetry = async (
    response: ExecutedResponse,
    attempt: number,
    progress: (phase: string) => void,
    signal: AbortSignal | undefined,
  ) => {
    const info = response.metadata.streamInfo
    if (info?.reloadPlaybackContext) throw refreshError(`youtube: ${describeNoMedia(response)}`)
    const serverBackoff = info?.nextRequestPolicy?.backoffTimeMs ?? 0
    // A wait-only reply asks us to stay on this stream. The adapter holds its timer
    // and playback state, so use the second batch here instead of reopening the video.
    const waitOnly = !source.isLive && serverBackoff > 0
      && !response.partial && !response.incomplete && !response.data?.byteLength
      && response.partTypes.length === 1 && response.partTypes[0] === UMPPartId.NEXT_REQUEST_POLICY
    if (attempt + 1 >= MAX_SEGMENT_ATTEMPTS * (waitOnly ? 2 : 1)) {
      const reason = response.incomplete
        ? `incomplete segment ${response.incomplete.actual}/${response.incomplete.expected}`
        : describeNoMedia(response)
      const error = refreshError(`youtube: ${reason} after ${attempt + 1} attempts`)
      if (waitOnly) error.waitExhausted = true
      throw error
    }
    const retryStarted = performance.now()
    const recovered = await recoverFor(info?.streamProtectionStatus?.status)
    if (recovered) sabrInternals().activeDelayPromise = null
    const localBackoff = 200 * 2 ** (attempt % MAX_SEGMENT_ATTEMPTS)
    const remainingDelay = Math.min(2_000, Math.max(serverBackoff, localBackoff)) - (performance.now() - retryStarted)
    progress('retry')
    if (signal?.aborted) throw signal.reason
    if (remainingDelay > 0) await wait(remainingDelay, signal)
  }
  const applyHarvestControlPart = (
    partType: number,
    streamInfo: SabrRequestMetadata['streamInfo'],
    generation: number,
  ) => {
    const internals = sabrInternals()
    if (!streamInfo || closeController.signal.aborted || internals.isDisposed || generation !== seekGeneration) return
    if (partType === UMPPartId.SABR_REDIRECT && streamInfo.redirect?.url) {
      adapter.setStreamingURL(streamInfo.redirect.url)
    } else if (partType === UMPPartId.NEXT_REQUEST_POLICY && streamInfo.nextRequestPolicy) {
      // Backoff delays in harvest are ignored so background draining never parks the next request, and live cookies
      // are skipped because an older harvest tail can overtake a newer live request's cookie.
      if (!source.isLive) internals.lastPlaybackCookie = streamInfo.nextRequestPolicy.playbackCookie
    } else if (partType === UMPPartId.SABR_CONTEXT_SENDING_POLICY && streamInfo.sabrContextSendingPolicy) {
      const policy = streamInfo.sabrContextSendingPolicy
      for (const type of policy.startPolicy ?? []) internals.activeSabrContextTypes?.add(type)
      for (const type of policy.stopPolicy ?? []) internals.activeSabrContextTypes?.delete(type)
      for (const type of policy.discardPolicy ?? []) internals.sabrContexts?.delete(type)
    } else if (partType === UMPPartId.SABR_CONTEXT_UPDATE && streamInfo.sabrContextUpdate) {
      const update = streamInfo.sabrContextUpdate
      if (update.type === undefined || !update.value?.length) return
      if (!internals.sabrContexts?.has(update.type) || update.writePolicy === SabrContextWritePolicy.OVERWRITE) {
        internals.sabrContexts?.set(update.type, update)
      }
      if (update.sendByDefault) internals.activeSabrContextTypes?.add(update.type)
    }
  }

  const selectFormat = (track: 'audio' | 'video', key: string) => {
    const formats = track === 'video' ? videoFormats : audioFormats
    const next = formats.find((format) => format.key === key)
    if (!next) throw new Error(`youtube: unknown ${track} format ${key}`)
    const previousKey = track === 'video' ? videoFormat.key : audioFormat.key
    void cancelActiveHarvest()
    // clearing the switched track's buffer metadata avoids sending stale ranges when switching back to a previously used audio track or DRC variant
    if (previousKey !== next.key) resetBufferTracking([previousKey, next.key])
    // the live timeline deliberately SURVIVES a format switch: sequence numbers are aligned across formats
    if (track === 'video') {
      videoFormat = next
      state.video = byKey.get(next.key)
    } else {
      audioFormat = next
      state.audio = byKey.get(next.key)
    }
    return next
  }

  const execute = async (
    url: string,
    requestHeaders: Record<string, string>,
    startTimeMs: number,
    init: boolean,
    generation: number,
    progress: (phase: string) => void,
    signal?: AbortSignal,
    dualTrack = false,
    coldUpgraded = false,
  ): Promise<ExecutedResponse> => {
    if (signal?.aborted) throw signal.reason
    if (signInError) throw signInError
    const request: PlayerHttpRequest = {
      url,
      method: 'GET',
      // Clone because SabrStreamingAdapter.requestFilter deletes request.headers.Range in place.
      headers: { ...requestHeaders },
      segment: {
        getStartTime: () => startTimeMs / 1_000,
        isInit: () => init,
      },
    }
    progress('request-filter')
    activeRequestStartTimeMs = startTimeMs
    const filtered = (state.requestFilter ? await raceAbort(state.requestFilter(request), signal) : undefined) ?? request
    if (signal?.aborted) throw signal.reason
    let mintedCold = false
    let sentDualTrack = false
    let requestBody = bytes(filtered.body)
    if (requestBody && filtered.url.includes('googlevideo.com')) {
      const decoded = VideoPlaybackAbrRequest.decode(requestBody)
      const poToken = decoded.streamerContext?.poToken
      if (poToken?.byteLength && coldTokenKeys.has(bytesToHex(poToken))) mintedCold = true
      // SabrStreamingAdapter fills audioTrackId and drcEnabled from the requested format, which leaves them unset on video requests
      applyClientAbrDefaults(decoded, state.audio)
      decoded.clientAbrState ??= {}
      decoded.clientAbrState.clientViewportWidth = state.snapshot.viewportWidth
      decoded.clientAbrState.clientViewportHeight = state.snapshot.viewportHeight
      // the adapter's trip through seconds sends 9007199254740990, which googlevideo answers sabr.invalid_input_stream (measured 2026-11-11)
      if (startTimeMs === LIVE_HEAD_MS) decoded.clientAbrState.playerTimeMs = String(LIVE_HEAD_MS)
      const cachedTracks = new Set(Array.from(mediaCache.values(), (segment) => segment.track))
      const wantsDualInit = Boolean(init && dualTrack && state.audio && state.video && cachedTracks.size < 2)
      const wantsDualMedia = Boolean(!init && dualTrack && !source.isLive && state.audio && state.video)
      if (wantsDualInit || wantsDualMedia) {
        sentDualTrack = true
        decoded.clientAbrState.enabledTrackTypesBitfield = 0
        decoded.clientAbrState.stickyResolution = state.video!.height
        decoded.clientAbrState.lastManualSelectedResolution = state.video!.height
        decoded.preferredAudioFormatIds = [state.audio!]
        decoded.preferredVideoFormatIds = [state.video!]
        decoded.selectedFormatIds = wantsDualInit ? [] : [state.audio!, state.video!]
        decoded.bufferedRanges = []
      }
      // the adapter claims the segment the pump just delivered as buffered, and a live init asked there is answered with no video at all (measured 2026-11-06: three empty answers, then a session refresh)
      if (init && source.isLive) decoded.bufferedRanges = []
      requestBody = Uint8Array.of(...VideoPlaybackAbrRequest.encode(decoded).finish(), ...encodeSsapPlaybackInfos(announcedCuepoints(startTimeMs)))
      filtered.body = requestBody
    } else if (coldTokenStrings.size > 0) {
      try {
        const parsed = new URL(filtered.url)
        const pot = parsed.searchParams.get('pot') ?? parsed.pathname.match(/\/pot\/([^/]+)/)?.[1]
        if (pot && coldTokenStrings.has(pot)) mintedCold = true
      } catch {}
    }
    const metadata = state.metadata?.getRequestMetadata(filtered.url)
    if (!metadata) throw new Error('youtube: SABR request metadata is missing')
    const started = performance.now()
    progress('fetch')
    const response = await egressFetch(filtered.url, {
      method: filtered.method,
      headers: {
        ...filtered.headers,
        origin: 'https://www.youtube.com',
        referer: 'https://www.youtube.com/',
        'content-type': 'application/x-protobuf',
      },
      body: requestBody ? Uint8Array.from(requestBody).buffer : undefined,
      redirect: 'manual',
    }, signal)
    progress('headers')
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      if (response.status === 401 || response.status === 403) stopForLogin()
      if (response.status === 403 && !coldUpgraded && mintedCold && source.upgradeColdMint) {
        progress('token-upgrade')
        if (await raceAbort(source.upgradeColdMint(), signal)) {
          sabrInternals().activeDelayPromise = null
          return execute(
            url,
            requestHeaders,
            startTimeMs,
            init,
            generation,
            progress,
            signal,
            dualTrack,
            true,
          )
        }
      }
      throw refreshError(`youtube: segment returned ${response.status}`, response.status)
    }
    const processor = new SabrUmpProcessor(metadata, state.cache ?? undefined)
    const collector = createUmpSegmentCollector()
    const framer = createUmpFramer()
    const reader = response.body?.getReader()
    const partTypes: number[] = []
    type ProcessingResult = Awaited<ReturnType<typeof processor.processChunk>>
    let result: ProcessingResult
    let readerDone = false
    let readerHandedOff = false
    let harvesting = false
    const cancelUnconsumedReader = () => {
      if (!reader || readerDone || readerHandedOff) return
      readerDone = true
      void reader.cancel().catch(() => {})
    }
    const initHeaderIds = new Set<number>()
    const process = async (chunk: Uint8Array) => {
      for (const frame of framer.push(chunk)) {
        partTypes.push(frame.type)
        if (frame.type === UMPPartId.LIVE_METADATA) noteLiveHead(frame.payload)
        if (frame.type === CUEPOINT_LIST && source.isLive) noteCuepoints(frame.payload)
        const collected = collector.push(frame)
        if (collected) storeCollectedSegment(collected, startTimeMs)
        // A dual-track or unbuffered media response may carry init segments; cache them via collector without letting SabrUmpProcessor return an init blob as media.
        if (!init) {
          if (frame.type === UMPPartId.MEDIA_HEADER) {
            const header = MediaHeader.decode(frame.payload)
            const headerId = header.headerId ?? 0
            if (header.isInitSeg) {
              initHeaderIds.add(headerId)
              continue
            }
            initHeaderIds.delete(headerId)
          } else if (frame.type === UMPPartId.MEDIA || frame.type === UMPPartId.MEDIA_END) {
            const headerId = frame.payload[0]
            if (headerId !== undefined && initHeaderIds.has(headerId)) {
              if (frame.type === UMPPartId.MEDIA_END) initHeaderIds.delete(headerId)
              continue
            }
          }
        }
        const mediaPart = frame.type === UMPPartId.MEDIA_HEADER
          || frame.type === UMPPartId.MEDIA
          || frame.type === UMPPartId.MEDIA_END
        if (!result || !mediaPart) {
          const prevStreamInfo = metadata.streamInfo
          const next = await processor.processChunk(frame.data)
          if (harvesting && !mediaPart && metadata.streamInfo !== prevStreamInfo) {
            applyHarvestControlPart(frame.type, metadata.streamInfo, generation)
          }
          if (next?.done && !result) result = next
        }
      }
    }
    const reportBody = createProgressThrottle(progress)
    try {
      if (reader) {
        while (!result) {
          const chunk = await reader.read()
          if (chunk.done) {
            readerDone = true
            break
          }
          reportBody('body')
          await process(chunk.value)
        }
      } else {
        const chunk = new Uint8Array(await response.arrayBuffer())
        reportBody('body')
        await process(chunk)
        readerDone = true
      }
      const data = result?.data
      const mediaHeader = metadata.streamInfo?.mediaHeader
      const expectedLength = Number(mediaHeader?.contentLength ?? 0)
      const actualLength = data?.byteLength ?? 0
      const incomplete = !init && expectedLength > 0 && actualLength !== expectedLength
        ? { actual: actualLength, expected: expectedLength }
        : undefined
      if (incomplete && metadata.streamInfo) delete metadata.streamInfo.mediaHeader
      let delegated = false
      const output: ExecutedResponse = {
        url: filtered.url,
        method: filtered.method,
        headers: headers(response.headers),
        data,
        makeRequest: (nextUrl, nextHeaders) => {
          delegated = true
          cancelUnconsumedReader()
          return execute(
            nextUrl,
            nextHeaders,
            startTimeMs,
            init,
            generation,
            progress,
            signal,
            dualTrack,
            coldUpgraded,
          )
        },
        metadata,
        elapsedMs: performance.now() - started,
        incomplete,
        endOfTrack: partTypes.includes(UMPPartId.END_OF_TRACK),
        partial: framer.partial,
        partTypes: [...partTypes],
      }
      progress('response-filter')
      const modified = await state.responseFilter?.(output)
      Object.assign(output, modified)
      const streamStatus = output.metadata.streamInfo?.streamProtectionStatus?.status
      if (!output.data?.byteLength && (streamStatus === 2 || streamStatus === 3)) stopForLogin()
      if (
        !output.data?.byteLength
        && !delegated
        && !coldUpgraded
        && mintedCold
        && (streamStatus === 2 || streamStatus === 3)
        && source.upgradeColdMint
      ) {
        cancelUnconsumedReader()
        progress('token-upgrade')
        if (await raceAbort(source.upgradeColdMint(), signal)) {
          sabrInternals().activeDelayPromise = null
          return execute(
            url,
            requestHeaders,
            startTimeMs,
            init,
            generation,
            progress,
            signal,
            dualTrack,
            true,
          )
        }
      }
      if (incomplete && mediaHeader) {
        metadata.streamInfo ??= {}
        metadata.streamInfo.mediaHeader = mediaHeader
      }
      if (reader && result?.done && !readerDone && !delegated && result.data?.byteLength) {
        if (closeController.signal.aborted || generation < seekGeneration) {
          collector.clear()
          cancelUnconsumedReader()
        } else {
          // Cancel any prior harvest before replacing activeHarvest so a prewarm/live stream cannot leak its reader.
          void cancelActiveHarvest()
          const harvestFormats = sentDualTrack || source.isLive ? [state.audio, state.video] : [metadata.format]
          const harvest: ActiveHarvest = {
            done: Promise.resolve(),
            formatKeys: new Set(harvestFormats.flatMap((format) => {
              const key = FormatKeyUtils.fromFormat(format)
              return key ? [key] : []
            })),
            generation,
            fromInit: init,
            startTimeMs,
            onProgress: new Set(),
            reader,
          }
          const notifyHarvest = createProgressThrottle((phase) => {
            for (const listener of harvest.onProgress) listener(phase)
          })
          readerHandedOff = true
          activeHarvest = harvest
          harvesting = true
          let harvestDone = false
          harvest.done = (async () => {
            for (;;) {
              const chunk = await reader.read()
              if (chunk.done) {
                harvestDone = true
                break
              }
              notifyHarvest('body')
              await process(chunk.value)
            }
          })().catch(() => {}).finally(() => {
            if (!harvestDone) void reader.cancel().catch(() => {})
            collector.clear()
            if (activeHarvest === harvest) activeHarvest = undefined
            notifyCacheChange()
          })
        }
      } else {
        collector.clear()
      }
      output.elapsedMs = performance.now() - started
      return output
    } finally {
      cancelUnconsumedReader()
    }
  }

  let livePump: Promise<void> | undefined
  let livePumpStopped = false
  // a position the server keeps answering with no media
  let refused: { atMs: number, count: number } | undefined
  // what the player asked for last, or where it is
  let wantedMs: number | undefined

  const stopLivePumpForRefresh = (reason: string, status?: number) => {
    livePumpStopped = true
    if (closeController.signal.aborted) return
    if (status !== undefined) callbacks?.onLiveRefresh?.(reason, status)
    else callbacks?.onLiveRefresh?.(reason)
  }

  const runLivePump = async () => {
    let protectionRefusals = 0
    while (!closeController.signal.aborted) {
      try {
        const filing = activeHarvest
        if (filing) {
          await filing.done
          continue
        }
        const fromMs = liveEndMs()
        const aheadMs = wantedMs === undefined ? 0 : fromMs - wantedMs
        // the player is paused, or plays further back
        if (aheadMs > LIVE_AHEAD_MS) {
          await withAbort(cacheChange, closeController.signal)
          continue
        }
        // it went on from there to live, and nobody watches what is in between
        const toHead = aheadMs < -targetDurationMs
        if (toHead) {
          wantedMs = undefined
          resetBufferTracking()
        }
        /* NOT on `chain`: at the head the server holds this request until the next segment exists (about one segment,
           measured 4.4 to 5.5 s), and every cached answer queued behind it waited as long. So it runs beside Shaka's
           requests on the one adapter: they share its request counter (each answer finds its own metadata by `rn`), its
           playback cookie (the newest answer's wins) and the activeHarvest slot (the newest harvest's), and every answer
           is filed by its own media headers, whichever request carried it. */
        const response = await execute(
          `sabr://${leadTrack}?key=${encodeURIComponent(leadFormat().key)}`,
          {},
          toHead ? LIVE_HEAD_MS : insideLiveSegment(fromMs),
          false,
          seekGeneration,
          () => {},
          closeController.signal,
        )
        await activeHarvest?.done
        if (closeController.signal.aborted) return
        if (liveEndMs() > fromMs) {
          refused = undefined
          protectionRefusals = 0
          continue
        }
        if (!response.data?.byteLength) {
          const streamInfo = response.metadata.streamInfo
          if (streamInfo?.reloadPlaybackContext) {
            stopLivePumpForRefresh(describeNoMedia(response))
            return
          }
          const streamStatus = streamInfo?.streamProtectionStatus?.status
          if (streamStatus === 3 || streamStatus === 2) {
            const canRecover = protectionRefusals === 0 && (streamStatus === 3 || !replacedOnStatus2)
            if (canRecover) {
              protectionRefusals += 1
              await recoverFor(streamStatus)
              continue
            }
            stopLivePumpForRefresh(describeNoMedia(response))
            return
          }
          refused = refused?.atMs === fromMs ? { atMs: fromMs, count: refused.count + 1 } : { atMs: fromMs, count: 1 }
          /* measured 2026-11-06: a position answered "backoff, no media" again once the head is past it stays refused
             for good, to a new SABR session too (7 and 11 reopened sessions in a row), while the next one is served. Every
             such refusal measured on 2026-11-10 announced an ad cuepoint, which naming it clears (see cuepoints). One that
             stays refused all the same is stepped past, and the manifest lists only the run after the hole ($Number$ is
             positional, see contiguousTail), which Shaka moves forward into. */
          if (refused.count >= LIVE_REFUSALS && liveHeadMs !== undefined && liveHeadMs > fromMs) {
            liveStartMs = Math.max(liveStartMs ?? 0, fromMs + targetDurationMs)
            refused = undefined
          }
        }
        // never asked again at once: the adapter already waits out the server's own backoff before its next request
        await wait(Math.round(targetDurationMs / 2), closeController.signal)
      } catch (error) {
        if (closeController.signal.aborted) return
        if (isSabrSessionRefreshError(error)) {
          stopLivePumpForRefresh(error.message, error.status)
          return
        }
        await wait(1_000, closeController.signal).catch(() => {})
      }
    }
  }

  /** Keeps a live stream coming to its player, which is at `playerMs` or wants what is there. */
  const ensureLivePump = (playerMs?: number) => {
    if (playerMs) {
      wantedMs = playerMs
      notifyCacheChange()
    }
    if (!source.isLive || livePump || livePumpStopped || closeController.signal.aborted) return
    livePump = runLivePump().finally(() => {
      livePump = undefined
    })
  }

  const initFetches = new Map<string, Promise<Uint8Array>>()
  const initProgress = new Map<string, Set<(phase: string) => void>>()
  let dualInit: { formats: Set<string>, done: Promise<void | SabrSessionRefreshError>, onProgress: Set<(phase: string) => void> } | undefined
  // init blob fetches are shared between requesters, so they die with the session, not with one signal
  const closeController = new AbortController()

  const fetchInitBlob = async (
    track: 'audio' | 'video',
    format: PlaybackFormat,
    startTimeMs: number,
    generation: number,
    progress: (phase: string) => void,
    dualTrack: boolean,
    attempt = 0,
  ): Promise<Uint8Array> => {
    const end = Math.max(format.initRange?.end ?? 0, format.indexRange?.end ?? 0)
    const response = await execute(
      `sabr://${track}?key=${encodeURIComponent(format.key)}`,
      // `bytes=0-0` would return one byte, get cached, and fail every later append (shaka 3014)
      format.initRange ? { Range: `bytes=0-${end}` } : {},
      startTimeMs,
      true,
      generation,
      progress,
      closeController.signal,
      dualTrack,
    )
    // which answer is the init depends on how it was asked: a RANGE request (VOD) returns the init+index head as the BODY, a rangeless one (live) returns a several-hundred-KB MEDIA blob as the body while the real init arrives on the stream, filed under the same key by storeCollectedSegment
    // preferring the body for live hands MSE media as an init segment, leaving readyState and videoWidth at 0 with no error
    const collected = bytes(state.cache?.getInitSegment(initCacheKey(format.key) ?? ''))
    const data = format.initRange
      ? bytes(response.data)
      : initSegmentPrefix(collected?.byteLength ? collected : bytes(response.data) ?? new Uint8Array())
    if (data?.byteLength) {
      const cacheKey = initCacheKey(format.key)
      if (cacheKey) {
        const existing = bytes(state.cache?.getInitSegment(cacheKey))
        if (!existing || existing.byteLength < data.byteLength) state.cache?.setInitSegment(cacheKey, data)
        notifyCacheChange()
      }
      try {
        if (response.url.includes('googlevideo.com')) localStorage.setItem(GVS_ORIGIN_KEY, new URL(response.url).origin)
      } catch {}
      return data
    }
    await waitForSegmentRetry(response, attempt, progress, closeController.signal)
    return fetchInitBlob(track, format, startTimeMs, generation, progress, dualTrack, attempt + 1)
  }

  const startInitFetch = (
    track: 'audio' | 'video',
    format: PlaybackFormat,
    startTimeMs: number,
    generation: number,
    progress: (phase: string) => void,
    wantDual: boolean,
  ) => {
    const listeners = new Set<(phase: string) => void>([progress])
    initProgress.set(format.key, listeners)
    const dualListeners = wantDual ? new Set<(phase: string) => void>() : undefined
    const forward = (phase: string) => {
      for (const listener of listeners) listener(phase)
      if (dualListeners) {
        for (const listener of dualListeners) listener(phase)
      }
    }
    const blobPromise = fetchInitBlob(track, format, startTimeMs, generation, forward, wantDual)
    initFetches.set(format.key, blobPromise)
    const currentDual = dualListeners && {
      formats: new Set([videoFormat.key, audioFormat.key]),
      // Both tracks spent the same wait budget, even if one joined halfway through.
      done: blobPromise.then(() => {}, (error: unknown) =>
        isSabrSessionRefreshError(error) && error.waitExhausted ? error : undefined),
      onProgress: dualListeners,
    }
    if (currentDual) dualInit = currentDual
    void blobPromise.catch(() => {}).finally(() => {
      if (initFetches.get(format.key) === blobPromise) {
        initFetches.delete(format.key)
        initProgress.delete(format.key)
      }
      if (currentDual && dualInit === currentDual) dualInit = undefined
    })
    return blobPromise
  }

  const prewarmStart = (startTimeMs = 0) => {
    const format = leadFormat()
    if (source.isLive || !format.initRange || initFetches.has(format.key) || dualInit) return
    const targetMs = Math.max(0, Number.isFinite(startTimeMs) ? startTimeMs : 0)
    const clampedMs = source.durationMs > 0 ? Math.min(targetMs, Math.max(0, source.durationMs - 1_000)) : targetMs
    void startInitFetch(leadTrack, format, clampedMs, seekGeneration, () => {}, !soundOnly).catch(() => {})
  }

  const requestSegment = (
    request: SegmentRequest,
    progress: (phase: string) => void = () => {},
    signal?: AbortSignal,
  ) => {
    const crossesGeneration = request.generation > seekGeneration || request.generation > resetGeneration
    if (request.generation > seekGeneration) {
      seekGeneration = request.generation
    }
    // Wait on chain across generation boundaries so an older-generation init cannot overlap a newer resetBufferTracking().
    const base = request.kind === 'init' && !crossesGeneration ? serialTail : chain
    const run = base.then(async () => {
      if (signal?.aborted) throw signal.reason
      if (signInError) throw signInError
      if (request.generation > resetGeneration) {
        resetGeneration = request.generation
        resetBufferTracking()
      }
      state.snapshot = request.snapshot
      const currentFormat = request.track === 'video' ? videoFormat : audioFormat
      const format = request.formatKey && request.formatKey !== currentFormat.key
        ? selectFormat(request.track, request.formatKey)
        : currentFormat
      const { start, end } = request.range ?? {}
      const requestedRange = start !== undefined && end !== undefined ? { start, end } : request.kind === 'init' ? format.initRange : undefined
      // a live init is answered with media too, so it is asked at the timeline rather than at 0
      const startTimeMs = source.isLive && request.kind === 'init'
        ? [...liveTimeline.values()].reduce((newest, segment) => Math.max(newest, segment.startMs), Math.max(request.startTimeMs, liveStartMs ?? 0))
        : request.startTimeMs
      const range = requestedRange ? `bytes=${requestedRange.start}-${requestedRange.end}` : undefined
      const getCachedSegment = (): SegmentEnvelope | undefined => {
        if (request.kind === 'init') {
          const cacheKey = initCacheKey(format.key)
          const cached = cacheKey ? bytes(state.cache?.getInitSegment(cacheKey)) : undefined
          if (!cached?.byteLength) return
          if (requestedRange) {
            if (requestedRange.end >= cached.byteLength) return
            return {
              generation: request.generation,
              track: request.track,
              kind: request.kind,
              formatKey: format.key,
              mimeType: format.mimeType,
              elapsedMs: 0,
              end: false as const,
              data: cached.slice(requestedRange.start, requestedRange.end + 1).buffer,
            }
          }
          return {
            generation: request.generation,
            track: request.track,
            kind: request.kind,
            formatKey: format.key,
            mimeType: format.mimeType,
            elapsedMs: 0,
            end: false as const,
            data: Uint8Array.from(cached).buffer as ArrayBuffer,
          }
        }
        if (request.kind === 'media') {
          const cached = request.sequenceNumber === undefined
            ? findCachedMedia(request.track, format.key, request.startTimeMs)
            : findCachedLive(request.track, format.key, request.sequenceNumber, request.startTimeMs)
          if (!cached) return
          const elapsedMs = cached.harvestElapsedMs ?? 0
          cached.harvestElapsedMs = undefined
          return {
            generation: request.generation,
            track: request.track,
            kind: request.kind,
            formatKey: format.key,
            mimeType: format.mimeType,
            elapsedMs,
            end: false as const,
            sequenceNumber: cached.sequenceNumber,
            startMs: cached.startMs,
            durationMs: cached.durationMs,
            data: Uint8Array.from(cached.data).buffer as ArrayBuffer,
          }
        }
      }
      const getHarvestedSegment = async () => {
        let cached = getCachedSegment()
        if (cached) return cached
        const harvest = activeHarvest
        if (!harvest) return
        if (harvest.generation !== request.generation || !harvest.formatKeys.has(format.key)) {
          await cancelActiveHarvest()
          return
        }
        if (!source.isLive && harvest.fromInit && request.kind === 'media' && Math.abs(request.startTimeMs - harvest.startTimeMs) > 15_000) {
          await cancelActiveHarvest()
          return
        }
        while (activeHarvest === harvest) {
          const changed = cacheChange
          await waitWithProgress(harvest.onProgress, progress, 'cache-wait', Promise.race([changed, harvest.done]), signal)
          cached = getCachedSegment()
          if (cached) return cached
        }
        return getCachedSegment()
      }
      /** What the server delivered, where that is a whole segment. */
      const segmentOf = ({ data, elapsedMs, incomplete, metadata }: ExecutedResponse): SegmentEnvelope | undefined => {
        const raw = bytes(data)
        const whole = raw && request.kind === 'init' && !requestedRange ? initSegmentPrefix(raw) : raw
        if (!whole?.byteLength || incomplete) return
        if (request.kind === 'media' && request.track === leadTrack) startupLogin = undefined
        const media = metadata.streamInfo?.mediaHeader
        return {
          generation: request.generation,
          track: request.track,
          kind: request.kind,
          formatKey: format.key,
          mimeType: format.mimeType,
          elapsedMs,
          end: false,
          sequenceNumber: media?.sequenceNumber,
          startMs: media?.startMs !== undefined ? Number(media.startMs) : undefined,
          durationMs: media?.durationMs !== undefined ? Number(media.durationMs) : undefined,
          data: Uint8Array.from(whole).buffer as ArrayBuffer,
        }
      }
      const fetchSegment = async (attempt = 0): Promise<SegmentEnvelope> => {
        const harvested = await getHarvestedSegment()
        if (harvested) return harvested
        if (activeHarvest) await cancelActiveHarvest()
        const otherTrack = request.track === 'video' ? 'audio' : 'video'
        const otherFormat = request.track === 'video' ? audioFormat : videoFormat
        const wantDualMedia = !source.isLive
          && !soundOnly
          && request.kind === 'media'
          && attempt === 0
          && request.generation > 0
          && request.generation > dualMediaGeneration
          && !hasCachedNear(otherTrack, otherFormat.key, startTimeMs)
        if (wantDualMedia) dualMediaGeneration = request.generation
        const response = await execute(
          `sabr://${request.track}?key=${encodeURIComponent(format.key)}`,
          range ? { Range: range } : {},
          startTimeMs,
          request.kind === 'init',
          request.generation,
          progress,
          signal,
          wantDualMedia,
        )
        const segment = segmentOf(response)
        if (segment) return segment
        if (request.kind === 'media' && response.endOfTrack && !response.data?.byteLength) {
          return {
            generation: request.generation,
            track: request.track,
            kind: request.kind,
            formatKey: format.key,
            mimeType: format.mimeType,
            elapsedMs: response.elapsedMs,
            end: true,
          }
        }
        await waitForSegmentRetry(response, attempt, progress, signal)
        return fetchSegment(attempt + 1)
      }
      const awaitLiveSequence = async (sequenceNumber: number): Promise<SegmentEnvelope> => {
        const deadline = Date.now() + LIVE_SEGMENT_WAIT_MS
        const fetchSignal = signal ? AbortSignal.any([signal, closeController.signal]) : closeController.signal
        ensureLivePump(request.startTimeMs)
        let fetches = 0
        // an address answered with no media is asked once more, which names the ad cuepoint the answer announced
        let allowed = 1
        for (;;) {
          if (closeController.signal.aborted) throw closeController.signal.reason
          // captured BEFORE the lookup: a segment can land between the miss and the await
          const changed = cacheChange
          const cached = getCachedSegment()
          if (cached) return cached
          const harvest = activeHarvest
          if (harvest?.formatKeys.has(format.key)) {
            await waitWithProgress(harvest.onProgress, progress, 'live-wait', Promise.race([changed, harvest.done]), fetchSignal)
            continue
          }
          /* behind what the pump has reached, so the pump will never bring it in this format: listed because another
             format or the other track delivered it (Shaka opening on its own pick, a quality switch), or older than a
             refreshed session's start. The server answers it by its address. */
          const addressMs = request.startTimeMs < liveEndMs() ? request.startTimeMs : undefined
          if (addressMs !== undefined && fetches < allowed) {
            fetches += 1
            // Clear stale buffered-range metadata so SabrStreamingAdapter does not advertise a newer segment when backfilling an older one.
            resetBufferTracking([format.key])
            progress('live-fetch')
            const response = await execute(
              `sabr://${request.track}?key=${encodeURIComponent(format.key)}`,
              {},
              insideLiveSegment(addressMs),
              false,
              request.generation,
              progress,
              fetchSignal,
            )
            if (!response.data?.byteLength) {
              await recoverFor(response.metadata.streamInfo?.streamProtectionStatus?.status)
              allowed = 2
            }
            const segment = segmentOf(response)
            // the stream has nothing at that time, and the server answers with what comes after it
            if (segment?.startMs !== undefined && segment.startMs > insideLiveSegment(addressMs)) return segment
            continue
          }
          // Plain errors, NEVER refreshError: a refresh starts with an empty live timeline and the manifest is generated from it
          const { oldest, newest } = cachedSequenceRange(request.track, format.key)
          if (oldest !== undefined && sequenceNumber < oldest) {
            throw new Error(`youtube: live segment ${sequenceNumber} is older than the session window`)
          }
          if (newest !== undefined && sequenceNumber <= newest) {
            throw new Error(`youtube: live segment ${sequenceNumber} was not delivered`)
          }
          if (Date.now() > deadline) {
            throw new Error(`youtube: live segment ${sequenceNumber} did not arrive in time`)
          }
          progress('live-wait')
          await withAbort(changed, fetchSignal)
        }
      }
      if (request.kind === 'media' && request.sequenceNumber !== undefined) {
        return awaitLiveSequence(request.sequenceNumber)
      }
      if (request.kind === 'init' && (requestedRange || (!source.isLive && format.targetDurationMs !== undefined))) {
        let cached = getCachedSegment()
        if (cached) return cached
        const hasMediaForFormat = () => {
          for (const segment of mediaCache.values()) {
            if (segment.formatKey === format.key) return true
          }
          return false
        }
        // When a dual-track init fetch or its background harvest already carries this format, wait for its init bytes
        // instead of launching a second concurrent SABR request that competes on WebVPN and overwrites activeHarvest.
        while (!initFetches.has(format.key)) {
          const pendingDual = dualInit?.formats.has(format.key) ? dualInit : undefined
          const harvest = activeHarvest?.formatKeys.has(format.key) ? activeHarvest : undefined
          if (!pendingDual && !harvest) break
          if (!pendingDual && hasMediaForFormat()) break
          const changed = cacheChange
          const pending = pendingDual ?? harvest!
          const error = await waitWithProgress(pending.onProgress, progress, 'cache-wait', Promise.race([changed, pending.done]), signal)
          cached = getCachedSegment()
          if (cached) return cached
          if (error) throw error
        }
        let blobPromise = initFetches.get(format.key)
        let attachedInitProgress: Set<(phase: string) => void> | undefined
        if (!blobPromise) {
          const wantDual = !soundOnly && initFetches.size === 0 && !dualInit
          blobPromise = startInitFetch(request.track, format, startTimeMs, request.generation, progress, wantDual)
          attachedInitProgress = initProgress.get(format.key)
        } else {
          attachedInitProgress = initProgress.get(format.key)
          attachedInitProgress?.add(progress)
        }
        let blob: Uint8Array
        try {
          blob = await withAbort(blobPromise, signal)
        } finally {
          attachedInitProgress?.delete(progress)
        }
        if (requestedRange) {
          if (requestedRange.end < blob.byteLength) {
            return {
              generation: request.generation,
              track: request.track,
              kind: request.kind,
              formatKey: format.key,
              mimeType: format.mimeType,
              elapsedMs: 0,
              end: false as const,
              data: blob.slice(requestedRange.start, requestedRange.end + 1).buffer as ArrayBuffer,
            } satisfies SegmentEnvelope
          }
          return fetchSegment()
        }
        return {
          generation: request.generation,
          track: request.track,
          kind: request.kind,
          formatKey: format.key,
          mimeType: format.mimeType,
          elapsedMs: 0,
          end: false as const,
          data: Uint8Array.from(blob).buffer as ArrayBuffer,
        } satisfies SegmentEnvelope
      }
      return fetchSegment()
    })
    if (request.kind === 'init') {
      chain = Promise.allSettled([chain, run]).then(() => {})
    } else {
      chain = run.catch(() => {})
      serialTail = chain
    }
    return run
  }

  return {
    durationMs: source.durationMs,
    manifest: source.manifest,
    videoFormats,
    audioFormats,
    targetDurationMs,
    get liveSegments() { return [...liveTimeline.values()] },
    get liveEndMs() { return liveEndMs() },
    get liveWindowStartMs() { return liveWindowStartMs },
    startLivePump: ensureLivePump,
    prewarmStart,
    get videoFormat() { return videoFormat },
    get audioFormat() { return audioFormat },
    soundOnly,
    leadTrack,
    get leadFormat() { return leadFormat() },
    requestSegment,
    cancelHarvest: () => { void cancelActiveHarvest() },
    selectVideoFormat: (key: string) => selectFormat('video', key),
    selectAudioFormat: (key: string) => selectFormat('audio', key),
    close: () => {
      closeController.abort(new Error('youtube: playback session closed'))
      initFetches.clear()
      initProgress.clear()
      dualInit = undefined
      void cancelActiveHarvest()
      mediaCache.clear()
      mediaCacheBytes = 0
      notifyCacheChange()
      adapter.dispose()
    },
  }
}
