import type { Exhaustive, SourceApi } from '../sources/types'

import type { CaptionTrack, TranslationLanguage } from './captions'
import type { EndScreenElement } from './end-screen'
import type { Storyboard } from './storyboard'

import { SOURCE_METHODS } from '../sources/types'

export type { CaptionPick, CaptionTrack, TranslationLanguage } from './captions'
export type { EndScreenElement } from './end-screen'
export type { AudioTrack } from './formats'
export type { Storyboard, StoryboardFrame } from './storyboard'

/** What a player says once its tries are used up and YouTube gave no reason. The reason of ours goes to the console. */
export const UNPLAYABLE = 'This video can\'t be played right now'

/** What it says while YouTube refuses one video after another, which it does for minutes at a time (measured 2026-12-26). */
export const YOUTUBE_REFUSES = 'YouTube isn\'t answering right now'

/** What it says once FKN's servers, through which every video comes, answer nothing. */
export const FKN_SILENT = 'Can\'t reach FKN\'s servers'

/** What it says where this browser lets no video start, as one that keeps FKN's page away. Also the message of the error for that. */
export const CANNOT_START = 'This video can\'t start in this browser'
/** The setting has the second name in Cromite. */
export const NO_WEBASSEMBLY = 'This browser blocks WebAssembly. Allow it, or JavaScript JIT, for this site.'
/** A live stream has its sound in AAC alone, which a Linux without ffmpeg lacks. */
export const NO_SOUND_FORMAT = 'This browser can\'t play this stream\'s sound'

/** The words for a failure that no other try helps, as the browser is why. */
export const cannotStart = (error: unknown) =>
  error instanceof Error && [CANNOT_START, NO_WEBASSEMBLY, NO_SOUND_FORMAT].includes(error.message) ? error.message : undefined

/** What it says of a video that YouTube refuses where FKN's server is, and not, as far as is known, where the viewer is. */
export const NOT_IN_FTUBE = 'YouTube doesn\'t play this video in FTube'

/** What it says of a video to look around in, which it can only show laid flat. */
export const SPHERICAL_VIDEO = 'FTube can’t play 360° videos.'

/** A missing watch page can be retried within the same engine. */
export const isWatchPageNotFound = (error: unknown) =>
  error instanceof Error && error.message === 'youtube: the watch page returned 404'

/** A watch page that YouTube sent elsewhere or held back, while no other way to start the video helped either. */
export const isWatchPageRefused = (error: unknown) =>
  error instanceof Error && /^youtube: the watch page returned (?:3\d\d|403|429)$/.test(error.message)

/**
 * Leads the message every segment request of a playback fails with once its stream was refused twice in a row: the
 * session that replaced a refused one was refused too. Not a `PlaybackRefusal`: the watch page said the video plays.
 */
export const STREAM_REFUSED = 'youtube: stream refused'

/** The message a segment request fails with when the app aborted it, or a later seek outdated it before it ran. */
export const SEGMENT_CANCELLED = 'youtube: segment request cancelled'

/** Cold unattested PoTokens are refused past YouTube's 60 s preview boundary, so starts or seeks past 50 s wait for BotGuard. */
export const COLD_START_MAX_MS = 50_000

/**
 * What youtube.com shows in place of the player when upstream refuses a video, in its own words: the title and the
 * line under it, the channel's avatar over the video's thumbnail for a members-only video, and whether it offers
 * Sign in, and at its large size as on the age gate. `final` marks a refusal that asking again cannot change, such as a deleted, members-only, age-restricted
 * or private video, which the players show at once rather than retrying.
 */
export type PlaybackRefusal = {
  /** Upstream playability status, independent of localized text and the optional sign-in action. */
  status?: string
  title: string
  description?: string
  thumbnail?: string
  avatar?: string
  signIn?: boolean
  largeSignIn?: boolean
  /** Wait for the viewer without skipping the item in a queue or automatically reopening it. */
  manualRetry?: boolean
  /** When a stream or premiere that has not begun is to begin, in milliseconds since 1970. */
  startsAt?: number
  /** How long YouTube itself waits before it asks again whether such a stream has begun. */
  pollMs?: number
  final: boolean
}

/** Whether a video is not there yet: a stream or premiere that has not begun, or one that stopped for a while. */
export const isComing = (refusal: Pick<PlaybackRefusal, 'status'> | undefined) => refusal?.status === 'LIVE_STREAM_OFFLINE'

/** A sign-in request that leaves the current video available for Retry. Private and age-restricted videos are final. */
export const isLoginPrompt = (refusal: PlaybackRefusal | undefined) => refusal?.status === 'LOGIN_REQUIRED' && !refusal.final

/** Leads a playback refusal from the initial open or a segment request, followed by the refusal as JSON. */
export const PLAYBACK_REFUSED = 'youtube: refused: '

export const refusedWith = (refusal: PlaybackRefusal) => new Error(`${PLAYBACK_REFUSED}${JSON.stringify(refusal)}`)

/** The refusal a playback error carries, undefined for any other failure. */
export const playbackRefusal = (error: unknown): PlaybackRefusal | undefined => {
  if (!(error instanceof Error) || !error.message.startsWith(PLAYBACK_REFUSED)) return undefined
  try {
    return JSON.parse(error.message.slice(PLAYBACK_REFUSED.length)) as PlaybackRefusal
  } catch {
    return undefined
  }
}

export type PlaybackFormat = {
  key: string
  itag: number
  mimeType: string
  bitrate: number
  width?: number
  height?: number
  qualityLabel?: string
  fps?: number
  hdr?: boolean
  audioTrackId?: string
  audioTrackName?: string
  isOriginal?: boolean
  isAutoDubbed?: boolean
  isDrc?: boolean
  language?: string
  audioChannels?: number
  // optional rather than zero-filled: a `{0,0}` range is a REAL range meaning "one byte"
  initRange?: { start: number, end: number }
  indexRange?: { start: number, end: number }
  // live only: one segment's worth, and sequence maps onto time through it
  targetDurationMs?: number
}

// a format mimeType's codecs parameter, '' when it names none
export const codecsOf = (mimeType: string) => mimeType.match(/codecs="([^"]+)"/)?.[1] ?? ''

export type PlaybackSnapshot = {
  currentTimeMs: number
  playbackRate: number
  bandwidthEstimate: number
  viewportWidth: number
  viewportHeight: number
}

export type PlaybackSession = {
  id: string
  durationMs: number
  /** YouTube's own length of the video, the one its cards show. Unset while it is live. */
  lengthSeconds?: number
  manifest: string
  videoFormats: PlaybackFormat[]
  audioFormats: PlaybackFormat[]
  selectedVideoKey: string
  selectedAudioKey: string
  storyboards: Storyboard[]
  // always empty for live: Shaka refuses a side-loaded text track when the presentation duration is infinite (CANNOT_ADD_EXTERNAL_TEXT_TO_LIVE_STREAM)
  captionTracks: CaptionTrack[]
  translationLanguages: TranslationLanguage[]
  endScreen: EndScreenElement[]
  /** The card params the watch page was read with, whose answer carries no end screen; unset for a plain read. */
  playerParams?: string
  isLive: boolean
}

export type SegmentRequest = {
  requestId: string
  sessionId: string
  generation: number
  track: 'audio' | 'video'
  kind: 'init' | 'media'
  formatKey?: string
  // the index of a WebM file leaves the end of its last piece open
  range?: { start: number, end?: number }
  startTimeMs: number
  // live only: the SABR sequence the manifest named, and the only address the session can resolve exactly; absent for VOD, which addresses by byte range
  sequenceNumber?: number
  snapshot: PlaybackSnapshot
}

type SegmentMetadata = {
  generation: number
  track: 'audio' | 'video'
  kind: 'init' | 'media'
  formatKey: string
  mimeType: string
  sequenceNumber?: number
  startMs?: number
  durationMs?: number
  elapsedMs: number
}

export type SegmentEnvelope = SegmentMetadata & ({
  end: true
  data?: never
} | {
  end?: false
  data: ArrayBuffer
})

export type OpenPlaybackOptions = {
  /** Uses the faster `/player` path when a warmed player is ready and trims the VOD manifest to the selected pair. */
  preview?: boolean
  /** Prewarms the opening dual-track SABR request at `startTimeMs` (default 0) before returning. Defaults to true for VOD. */
  prewarm?: boolean
  /** Initial playback start position in milliseconds so mid-video opens prewarm the target time instead of t = 0. */
  startTimeMs?: number
  /** Physical box size for `object-fit: contain` (Shorts): picks the smallest tier covering either dimension. */
  cover?: { width: number, height: number }
  /** Exact height pinned by user settings so playback opens directly on it without a post-load switch. */
  pinnedHeight?: number
  /** Says nothing of it to YouTube, since what is opened is kept and not watched. */
  unwatched?: boolean
  /** Wait for the active Shorts slide to play before counting its start. */
  short?: boolean
  /** Asks YouTube for the sound alone. The session still lists its video formats. */
  soundOnly?: boolean
  /** The sound track to open on, such as a dub, where the video has it. */
  audioTrackId?: string
  /** The voice to open on otherwise, as `Settings.audioLanguage`, which it defaults to. */
  audioLanguage?: string
}

/** Optional intent controls for `prefetchPlayback`. */
export type PrefetchPlaybackOptions = {
  /** Only use cached fast `/player`; skip if no cached player hint is present instead of fetching 2 MB `/watch`. */
  fastOnly?: boolean
  /** Speculatively open and prewarm a VOD SABR session ahead of click without registering watch history yet. */
  prewarmSession?: {
    maxHeight?: number
    stableVolume?: boolean
    pinnedHeight?: number
  }
}

/** Selectable MP4 video or M4A/WebM audio stream entry returned by `downloadFormats`. */
export type DownloadFormatOption = {
  key: string
  itag: number
  kind: 'video' | 'audio'
  container: 'mp4' | 'm4a' | 'webm'
  mimeType: string
  codec: string
  qualityLabel: string
  height?: number
  bitrate: number
  estimatedBytes?: number
  audioTrackId?: string
  audioTrackName?: string
  isOriginal?: boolean
  isAutoDubbed?: boolean
  language?: string
}

/** Available downloadable streams for a video, or `isLive: true` when still broadcasting. */
export type DownloadFormatsResult = {
  videoId: string
  durationMs: number
  isLive: boolean
  videoFormats: DownloadFormatOption[]
  audioFormats: DownloadFormatOption[]
  storyboards?: Storyboard[]
}

/** Stream selection passed to `startDownload` in the engine frame. */
export type StartDownloadOptions = {
  videoId: string
  mode: 'video' | 'audio'
  videoKey?: string
  audioKey: string
  startMs?: number
  endMs?: number
  /** For bytes that go to a file as they come: in any formats, and of any size, as neither a muxer nor the memory limits them. */
  toDisk?: boolean
}

/** Handle and MIME metadata returned when a SABR download session starts. */
export type StartDownloadResult = {
  downloadId: string
  estimatedBytes?: number
  container: 'mp4' | 'm4a' | 'webm'
  mimeType: string
}

/** Batch of transferable stream buffers and progress counters returned by `pollDownload`. */
export type DownloadPollResult = {
  videoChunks: ArrayBuffer[]
  audioChunks: ArrayBuffer[]
  loadedBytes: number
  totalBytes?: number
  done: boolean
  error?: string
}

/** What the player asks of a video: the engine answers it out of YouTube's stream. */
export type PlaybackApi = Pick<FrameApi,
  | 'openPlayback' | 'closePlayback' | 'requestSegment' | 'cancelSegment' | 'liveManifest'
  | 'selectVideoFormat' | 'selectAudioFormat' | 'captionCues' | 'endScreen'>

export type FrameApi = SourceApi & {
  prefetchPlayback(videoId: string, playerParams?: string, options?: PrefetchPlaybackOptions): Promise<void>
  warmPlayback(): Promise<void>
  /**
   * Opens a playback of the video; a card's hover preview, or a click on the card, passes its inline playback params
   * as `playerParams`.
   */
  openPlayback(
    videoId: string,
    maxHeight?: number,
    playerParams?: string,
    stableVolume?: boolean,
    options?: boolean | OpenPlaybackOptions,
  ): Promise<PlaybackSession>
  shortStarted(sessionId: string): Promise<void>
  /** Why YouTube does not play the video, asked without opening it. Undefined when it plays. */
  askRefusal(videoId: string): Promise<PlaybackRefusal | undefined>
  /** The end screen of the video's plain watch page, which the answer to a card's params leaves out. */
  endScreen(videoId: string): Promise<EndScreenElement[]>
  requestSegment(request: SegmentRequest, progress?: (phase: string) => void): Promise<SegmentEnvelope>
  /** The manifest of a live stream as far as it has come, for a player that is at `playerMs`. */
  liveManifest(sessionId: string, playerMs: number): Promise<string>
  captionCues(sessionId: string, trackId: string, translateTo?: string, withOriginal?: boolean): Promise<string>
  /** `withStream` also ends what still comes in behind the piece, which can wait for good on a line that went silent. */
  cancelSegment(sessionId: string, requestId: string, withStream?: boolean): Promise<void>
  selectVideoFormat(sessionId: string, formatKey: string): Promise<void>
  selectAudioFormat(sessionId: string, formatKey: string): Promise<void>
  closePlayback(sessionId: string): Promise<void>
  downloadFormats(videoId: string): Promise<DownloadFormatsResult>
  startDownload(options: StartDownloadOptions): Promise<StartDownloadResult>
  pollDownload(downloadId: string): Promise<DownloadPollResult>
  cancelDownload(downloadId: string): Promise<void>
  resetIdentity(): Promise<void>
}

export const FRAME_METHODS = [
  ...SOURCE_METHODS,
  'prefetchPlayback',
  'warmPlayback',
  'openPlayback',
  'shortStarted',
  'askRefusal',
  'endScreen',
  'requestSegment',
  'liveManifest',
  'captionCues',
  'cancelSegment',
  'selectVideoFormat',
  'selectAudioFormat',
  'closePlayback',
  'downloadFormats',
  'startDownload',
  'pollDownload',
  'cancelDownload',
  'resetIdentity',
] as const satisfies readonly (keyof FrameApi)[]

export type FrameMethod = (typeof FRAME_METHODS)[number]

export type FrameMethodsAreExhaustive = Exhaustive<Exclude<keyof FrameApi, FrameMethod>>
