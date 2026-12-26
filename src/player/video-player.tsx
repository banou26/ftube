import type { TargetedEvent } from 'preact'
import type { VideoPool } from './video-pool'
import type shaka from 'shaka-player/dist/shaka-player.dash-es2021'

import type { LiveActivityBindingHandle, LiveActivityBroadcastState } from '../social/live-activity'
import type { AudioTrack, CaptionPick, CaptionTrack, EndScreenElement, PlaybackApi, PlaybackRefusal, PlaybackSession, Storyboard, TranslationLanguage } from '../frame/protocol'
import type { Point } from '../components/ui/popup'
import type { WatchMetaQuery } from '../generated/graphql'
import type { AudioLayoutState } from './audio-layout'
import type { BezelCue } from './bezel'
import type { PlayerChapter } from './chapters'
import type { ClipRange } from './clips'
import type { EmbedBackground, EmbedColor, EmbedFit } from './embed-params'
import type { EmbedErrorCode, EmbedLiveControl } from './embed-api'
import type { HeatMarker } from './heatmap'
import type { QualityOption } from './quality'
import type { RepeatState } from './repeat'
import type { SkipSegment } from './sponsorblock'
import type { TheaterMode } from './theater'
import type { UpNext } from './up-next'

// must stay type-only: a value import puts the on-demand shaka chunk back in the entry
import type { startShakaPlayback } from './shaka'

import { borrowPress } from '@banou/ponyfill/media-element'
import { AlertCircle, Play, Scissors } from 'lucide-react'
import { logPlayerFailure } from '../frame/failure-log'
import { cannotStart, FKN_SILENT, isComing, playbackRefusal, UNPLAYABLE, YOUTUBE_REFUSES } from '../frame/protocol'
import { captionToTurnOn, defaultTrack, detectVideoLanguage, ORIGINAL_VOICE, startingCaption } from '../frame/captions'
import { EMBED_ERROR_CODE, refusalErrorCode } from './embed-api'

import { css } from '@emotion/react'
import { createPortal } from 'preact/compat'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useHistoryState } from 'wouter/use-browser-location'

import { askRefusal, resetEngine, startEngine } from '../engine/client'
import { fknBrings, fknIsSilent, lineIsToBlame } from '../engine/line'
import { freeLine, lineIsBusy, startedSlowly } from '../engine/slow-start'
import { registerPrimaryPlayer, notifyPrimaryAudible, setPrimaryDocked } from './audio-coordinator'
import { clampClipRange, clipPlayAction, clipTickAction, formatClipRangeLabel } from './clips'
import { CLEAR_POSTER, showFirstFrame } from './clear-poster'
import { followRefusal } from './coming'
import { PlaybackVideo } from './playback-video'
import { Elsewhere, ENDS_EARLY, EndsEarly, endsEarly, linkHere } from './ends-early'
import { warmShaka } from './prefetch'
import { estimatedWatchHeight, openingAutoMaxHeight } from './quality'
import { repeatRestartTarget, repeatStateForStart, shouldPreemptCustomRepeatEnd } from './repeat'
import { createRestartBudget, isStreamRefusal, resetsEngine } from './restart'
import { revealCards } from './cards'
import { registerSeek, clearSeek } from './seek'
import { clampToWindow, liveBarState, liveResumeTime, seekWindow, timeAtShare } from './seek-window'
import { closePlayer, getPlayerSession, setPanel, setPlayerPaused, setPlayerPlayingHeight, setPlayerStoryboards, setPlayingChapter } from './session'
import { observeWatchCompletion } from './watch-later'
import { watchToEnd } from './finished'
import { keepPlace, placeOf } from './places'
import { isEasterEggHeaderActive } from '../easter-egg/header-bridge'
import { getSettings, holdVideoSettings, subscribeSettings, updateSettings, useSetting } from '../settings'
import { useChannelSpeed } from './channel-speed'
import { clearTabPlaybackFields, getEffectivePlaybackRate, getEffectiveQuality, isSoundOnly, subscribeTabPlayback, updateTabPlayback } from './tab-playback'
import { Dialog } from '../components/ui/dialog'
import { showToast } from '../components/ui/toast'
import { PartyPlayback, tellGuest } from '../components/party-playback'
import { party } from '../party'
import { useFollowing, useParty } from '../party/use-party'
import { useKeptVideos } from '../offline/store'
import { AudioPermissionPrompt } from './audio-prompt'
import { AmbientBars, useWatchAmbientSurface } from './ambient-glow'
import { Bezel } from './bezel'
import { SpeedBoostPill, useLongPressSpeed } from './speed-boost'
import { captionBase, CaptionOverlay, drawsOwnCaptions, nativeCueStyle } from './caption-overlay'
import { captionDeclarations, stepCaptionSize } from './caption-style'
import { chapterIndexAt, chapterStep } from './chapters'
import { isSpaceTarget, isTypingTarget, PlayerControls } from './controls'
import { nextTap, tapSide, type TapRun } from './double-tap-seek'
import { EndScreen, UpNextCountdown } from './end-screen'
import { EndScreenElements } from './end-screen-elements'
import { FrameGenOverlay } from './frame-gen-overlay'
import { InfoCards } from './info-cards'
import type { NativeTransitionController } from './ios-playback'

import { followTurns, getFullscreenElement, subscribeFullscreen, togglePlayerFullscreen } from './fullscreen'
import { GetExtension } from './get-extension'
import { bindNativeTransitionResume } from './ios-playback'
import { endLouder } from './louder'
import { bindMediaSession, setMediaSessionTrackHandlers, syncMediaSessionState, updateMediaSessionMetadata } from './media-session'
import { MiniplayerControls, MiniplayerCorners } from './miniplayer'
import { NoConnection, useLineGone } from './no-connection'
import { subscribeVideoPip } from './pip'
import { useFrame } from './player-frame'
import { RefusalScreen } from './refusal-screen'
import { MAX_RATE, stepRate } from './rates'
import { PlayerMenu } from './player-menu'
import { StatsForNerds } from './stats-for-nerds'
import { keepVoice, planPlayerSettingsSync } from './settings-sync'
import { bindShortsMiniplayerWheel, type ShortsWheelStep } from './shorts-miniplayer-wheel'
import { ShortcutsDialog } from './shortcuts'
import { endSleepTimer, getSleepTimer, useSleepTimer } from './sleep-timer'
import { canListen } from './song'
import { SongNote } from './song-note'
import { SEGMENT_CATEGORIES, segmentAction } from './segment-options'
import { CLOCK_SLACK, offeredSegment, skipTarget } from './sponsorblock'
import {
  decideSurfaceClick,
  isExplicitNonTouchPointer,
  isRecentTouch,
  isTouchPointer,
  resolveSurfacePointerType,
  shouldIgnoreHoverPointer,
} from './surface-interaction'
import { TimedCommentsOverlay } from './timed-comments-overlay'
import { endAction, REFUSED_SECONDS } from './up-next'
import { usePlayerState } from './use-player-state'
import { stepVideoVolume, toggleVideoMute, volumeText } from './volume'
import { signIn } from '../sign-in'
import { postFinished } from '../social/finished'
import { INACTIVE_LIVE_ACTIVITY_STATE, watchLiveActivity } from '../social/live-activity'

// the player's box is its frame's, which stays as the video changes; this fills it, less the panel beside it in full screen
export const playerStyle = css`
  position: absolute;
  inset: 0;
  background: #000;
  color-scheme: dark;
  /* a double tap seeks (APP-1379), so the browser must not zoom on it or hold back the second tap */
  touch-action: manipulation;
  transition: background-color 0.2s ease;
  /* the controls and the end screen lay out for the player's own width, which is the miniplayer's 400 px wherever the page is */
  container: player / inline-size;

  &[data-ambient-seamless='true'] {
    background: transparent;
  }

  &[data-embed-bg='transparent'],
  &[data-embed-bg='transparent'][data-ambient-seamless='true'] {
    background: transparent;
  }

  &[data-embed-color='white'] .quality-badge {
    color: #0f0f0f;
  }

  video {
    position: relative;
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }

  .poster {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    pointer-events: none;
  }

  /* frame generation (APP-1443): the generated frames over the video, in its box, and only once there is one to show */
  .frame-gen-canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    pointer-events: none;
    visibility: hidden;
  }

  .frame-gen-canvas[data-presenting='true'] {
    visibility: visible;
  }

  .frame-gen-badge {
    position: absolute;
    top: 1.2rem;
    left: 1.2rem;
    padding: 0.4rem 0.8rem;
    border-radius: 0.4rem;
    background: rgba(0, 0, 0, 0.6);
    color: #fff;
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1.6rem;
    pointer-events: none;
    user-select: none;
  }

  &[data-embed-fit='cover'] video,
  &[data-embed-fit='cover'] .frame-gen-canvas,
  &[data-embed-fit='cover'] .poster {
    object-fit: cover;
  }

  &.idle {
    cursor: none;
  }

  &[data-embed-chromeless='true'],
  &[data-embed-chromeless='true'].idle {
    cursor: default;
  }

  .playback-status {
    position: absolute;
    inset: 0;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 1.2rem;
    padding: 0 1.6rem;
    pointer-events: none;
    color: var(--text-on-media);
    font: 600 14px/1.4 system-ui, sans-serif;
    text-align: center;
    text-wrap: balance;
    text-shadow: 0 1px 4px #000;
  }

  .playback-retry {
    pointer-events: auto;
    height: 3.6rem;
    padding: 0 1.6rem;
    border: none;
    border-radius: 1.8rem;
    background: #ffffff;
    color: #0f0f0f;
    font: 500 14px/1 system-ui, sans-serif;
    cursor: pointer;
  }

  .first-play {
    position: absolute;
    top: 50%;
    left: 50%;
    display: grid;
    place-items: center;
    width: 6.8rem;
    height: 4.8rem;
    margin: -2.4rem 0 0 -3.4rem;
    border: none;
    border-radius: 1.4rem;
    background: rgba(15, 15, 15, 0.82);
    color: #ffffff;
    cursor: pointer;
  }

  .first-play:hover,
  .first-play:focus-visible {
    background: var(--brand);
    color: var(--brand-ink);
  }

  .first-play:focus-visible {
    outline: 2px solid #ffffff;
    outline-offset: 3px;
  }

  .spinner {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 4.8rem;
    height: 4.8rem;
    margin: -2.4rem 0 0 -2.4rem;
    border: 0.4rem solid rgba(255, 255, 255, 0.25);
    border-top-color: #ffffff;
    border-radius: 50%;
    animation: player-spin 0.8s linear infinite;
    pointer-events: none;
  }

  @keyframes player-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .segment-actions {
    position: absolute;
    right: 1.2rem;
    bottom: var(--player-controls-clearance, 8rem);
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.6rem;
    max-width: calc(100% - 2.4rem);
  }

  .sponsor-skip {
    height: 3.6rem;
    padding: 0 1.6rem;
    border: none;
    border-radius: 1.8rem;
    background: rgba(0, 0, 0, 0.6);
    color: #ffffff;
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
  }

  .sponsor-skip:hover {
    background: rgba(0, 0, 0, 0.8);
  }

  .clip-bar {
    position: absolute;
    left: 1.2rem;
    bottom: 1.2rem;
    z-index: 3;
    display: inline-flex;
    align-items: center;
    gap: 0.8rem;
    max-width: calc(100% - 2.4rem);
    padding: 0.5rem 0.6rem 0.5rem 1.2rem;
    border-radius: 2rem;
    background: rgba(15, 15, 15, 0.86);
    color: #ffffff;
    font-size: 1.3rem;
    line-height: 1.8rem;
    backdrop-filter: blur(8px);
    transition: bottom 0.2s ease, opacity 0.2s ease;
  }

  .clip-bar.raised {
    bottom: var(--player-controls-clearance, 8rem);
  }

  .clip-badge {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
    max-width: 40rem;
    font-weight: 500;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .clip-badge svg {
    flex: none;
  }

  .clip-label {
    display: grid;
    min-width: 0;
  }

  .clip-label > span {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .clip-exit {
    flex: none;
    height: 2.8rem;
    padding: 0 1.2rem;
    border: 1px solid rgba(255, 255, 255, 0.28);
    border-radius: 1.4rem;
    background: rgba(255, 255, 255, 0.14);
    color: #ffffff;
    font: inherit;
    font-size: 1.2rem;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .clip-exit:hover {
    background: rgba(255, 255, 255, 0.24);
  }

  .clip-exit:focus-visible {
    outline: 2px solid #ffffff;
    outline-offset: 2px;
  }

  @container player (max-width: 600px) {
    .segment-actions {
      right: 0.8rem;
      bottom: var(--player-controls-clearance, 7.6rem);
      max-width: calc(100% - 1.6rem);
    }

    .sponsor-skip {
      height: 3.2rem;
      padding: 0 1.2rem;
      font-size: 1.3rem;
    }

    .clip-bar {
      left: 0.8rem;
      max-width: calc(100% - 1.6rem);
      gap: 0.6rem;
      padding: 0.4rem 0.5rem 0.4rem 1rem;
      font-size: 1.2rem;
    }

    .clip-bar.raised {
      bottom: var(--player-controls-clearance, 7.6rem);
    }

    .clip-exit {
      height: 2.6rem;
      padding: 0 1rem;
    }
  }
`

const IDLE_MS = 2_500
// how long youtube.com shows its caption sample after + or - (measured 2026-11-10)
const CAPTION_SAMPLE_MS = 1_000
// how long before a sponsor part Skip sponsor shows, and after a skip Undo does, in seconds of the video
const SPONSOR_NOTICE = 5
const SEEK_STEP = 5
const JUMP_STEP = 10
const STARTUP_TIMEOUT_MS = 45_000

const requestPlayerFullscreen = (video: HTMLVideoElement | null) => {
  void togglePlayerFullscreen(video?.closest('[data-player-root]') ?? null, video).catch(() => {})
}

/**
 * What the player moves on to, decided by the persistent player that owns it.
 *
 * `queued` says whether a playlist entry follows, so the end of the video calls
 * `onNext` at once; otherwise `pick` is the autoplay countdown's target and
 * `suggestions` fill the end screen. `onPrevious` is Shift+P, set only in a
 * playlist. `onOpen` plays a picked video, which on the watch page navigates
 * and in the miniplayer plays in place.
 */
export type PlayerUpNext = {
  autoplay: boolean
  onAutoplay: (value: boolean) => void
  queued: () => boolean
  pick?: UpNext
  suggestions: readonly UpNext[]
  onNext?: () => void
  onPrevious?: () => void
  onOpen: (target: UpNext) => void
}

const FALLBACK_FPS = 30

type CardTeaser = NonNullable<WatchMetaQuery['watch']>['cardTeasers'][number]

const timesUpStyle = css`
  display: flex;
  gap: 0.8rem;

  button {
    flex: 1;
    height: 3.6rem;
    border: none;
    border-radius: 1.8rem;
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
  }

  .add-time {
    background: var(--bg-chip);
    color: var(--text-primary);
  }

  .add-time:hover {
    background: var(--bg-chip-hover);
  }

  .done {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .done:hover {
    background: var(--bg-inverse-hover);
  }
`

/** The seconds that play. A clip made on youtube.com has its title and its maker in the history entry (../routes/clip). */
const ClipLabel = ({ clip }: { clip: ClipRange }) => {
  const made = useHistoryState<{ clip?: { title?: string | null, author?: string | null } } | null>()?.clip
  return (
    <span className='clip-badge'>
      <Scissors size={14} strokeWidth={1.75} aria-hidden='true' />
      <span className='clip-label'>
        {made?.title ? <span>{made.title}</span> : undefined}
        <span>Clip: {formatClipRangeLabel(clip)}{made?.author ? ` by ${made.author}` : ''}</span>
      </span>
    </span>
  )
}

export type EmbedControllerHandle = {
  player: shaka.Player
  heights: number[]
  captionTracks: CaptionTrack[]
  selectQuality: (value: 'auto' | number) => void
  selectCaption: (choice: CaptionPick | undefined) => void
}

export type EmbedVideoOptions = {
  autoPlay: boolean
  muted?: boolean
  volume?: number
  playbackRate?: number
  quality?: 'auto' | number
  chromeless: boolean
  showControls: boolean
  disableKeyboard: boolean
  allowFullscreen: boolean
  allowPip: boolean
  fit: EmbedFit
  background: EmbedBackground
  accentColor: EmbedColor
  playsInline: boolean
  ccLoadPolicy?: 0 | 1
  ccLangPref?: string
  hl?: string
  isolateSettings: boolean
  liveControlRef?: { current: EmbedLiveControl }
  endAt?: number
  onEndReached?: () => void
  onFatalError?: (code: EmbedErrorCode) => void
  /** What YouTube said of the video before the press. */
  refusal?: PlaybackRefusal
  onControllerReady?: (handle: EmbedControllerHandle | undefined) => void
  watchHref?: string
}

const classifyEmbedError = (error: unknown, refused: PlaybackRefusal | undefined): EmbedErrorCode => {
  if (isStreamRefusal(error)) return EMBED_ERROR_CODE.NOT_EMBEDDABLE
  return refused ? refusalErrorCode(refused) : EMBED_ERROR_CODE.HTML5_ERROR
}

const VideoPlayer = (
  {
    videoId, playerParams, list, title, poster, channelName, channelId, channelAvatar, isLiveHint = false, offer, startAt, clip, clipSuspended = false, onExitClip,
    defaultLoop = false, docked = false, claimed = true, compactDock,
    isShort = false, onStepShort, canDocumentPip = false, inDocumentPip = false, onToggleDocumentPip,
    theater = 'default', onTheater, onMiniplayer, upNext, embed,
    chapters, heatmap, segments = [], teasers = [], cardsAvatar, ambientMode, onAmbientMode, annotations = false, onAnnotations, timedComments = false, onTimedComments, commentsHidden = false, videoPool, onVideoElement, togglePlayRef, toggleCaptionRef, seekByRef,
  }: {
    videoId: string
    playerParams?: string
    list?: string
    title?: string
    poster?: string
    channelName?: string
    channelId?: string
    channelAvatar?: string
    isLiveHint?: boolean
    offer?: string | null
    startAt?: number
    clip?: ClipRange
    clipSuspended?: boolean
    onExitClip?: () => void
    defaultLoop?: boolean
    docked?: boolean
    claimed?: boolean
    /** Full-width progress belongs to the compact dock, outside the clipped video thumbnail. */
    compactDock?: HTMLElement | null
    isShort?: boolean
    onStepShort?: (delta: ShortsWheelStep) => void
    canDocumentPip?: boolean
    inDocumentPip?: boolean
    onToggleDocumentPip?: () => void
    theater?: TheaterMode
    onTheater?: () => void
    onMiniplayer?: () => void
    upNext?: PlayerUpNext
    embed?: EmbedVideoOptions
    chapters?: readonly PlayerChapter[]
    heatmap?: readonly HeatMarker[]
    segments?: readonly SkipSegment[]
    teasers?: readonly CardTeaser[]
    cardsAvatar?: string | null
    ambientMode?: boolean
    onAmbientMode?: () => void
    annotations?: boolean
    onAnnotations?: () => void
    timedComments?: boolean
    onTimedComments?: () => void
    commentsHidden?: boolean
    videoPool?: VideoPool
    onVideoElement?: (video: HTMLVideoElement | null) => void
    togglePlayRef?: { current?: () => void }
    toggleCaptionRef?: { current?: () => void }
    seekByRef?: { current?: (delta: number) => void }
  },
) => {
  const compact = Boolean(compactDock)
  const isEmbed = Boolean(embed)
  const isChromeless = Boolean(embed?.chromeless)
  const isolateSettings = Boolean(embed?.isolateSettings)
  const embedRef = useRef(embed)
  embedRef.current = embed
  const dockedRef = useRef(docked)
  dockedRef.current = docked
  const claimedRef = useRef(claimed)
  claimedRef.current = claimed
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null)
  const bindVideo = useCallback((node: HTMLVideoElement | null) => {
    videoRef.current = node
    setVideoElement(node)
    onVideoElement?.(node)
  }, [onVideoElement])
  useLayoutEffect(() => videoElement ? borrowPress(videoElement) : undefined, [videoElement])
  // the leader of a party says where the others are
  const [opensAt] = useState(() => startAt ?? (isEmbed || isShort || clip || party.follow.leads(videoId) ? undefined : placeOf(videoId)) ?? 0)
  const resumeAt = useRef(opensAt)
  // seconds of the video seen before this try, and what a time in a link skips is not
  const seen = useRef(startAt === undefined ? opensAt : 0)
  const sourceKeyRef = useRef(`${videoId}:${startAt ?? 0}`)
  const nextSourceKey = `${videoId}:${startAt ?? 0}`
  if (sourceKeyRef.current !== nextSourceKey) {
    sourceKeyRef.current = nextSourceKey
    resumeAt.current = startAt ?? 0
  }
  const endReachedRef = useRef(false)
  const [attempt, setAttempt] = useState(0)
  const restarts = useMemo(() => createRestartBudget(), [videoId])
  const [loading, setLoading] = useState(true)
  const [hasFrame, setHasFrame] = useState(false)
  // Reset synchronously on videoId change so the previous video's frame does not flash before the playback effect runs.
  const frameVideoIdRef = useRef(videoId)
  if (frameVideoIdRef.current !== videoId) {
    frameVideoIdRef.current = videoId
    if (hasFrame) setHasFrame(false)
  }
  const [posterTier, setPosterTier] = useState<'maxres' | 'hq' | 'none'>(() => lineIsBusy() ? 'hq' : 'maxres')
  const [status, setStatus] = useState('')
  const [refusal, setRefusal] = useState(embed?.refusal)
  const coming = isComing(refusal)
  // a stream that has not begun plays by itself once it does
  useEffect(() => coming
    ? followRefusal(() => askRefusal(videoId), answer => isComing(answer) ? setRefusal(answer) : setAttempt(value => value + 1), refusal)
    : undefined, [refusal])
  // what waited for the video on a slow line waits for nothing then
  useEffect(() => {
    if (status || refusal) freeLine()
  }, [status, refusal])
  const [autoMuted, setAutoMuted] = useState(false)
  const dismissAutoMuted = useCallback(() => setAutoMuted(false), [])
  const [canEndEarly, setCanEndEarly] = useState(false)
  // the browser starts nothing by itself, so the video stands as before its first frame until it is pressed
  const [startsOnPress, setStartsOnPress] = useState(false)
  const [player, setPlayer] = useState<shaka.Player | undefined>(undefined)
  const [heights, setHeights] = useState<number[]>([])
  const [qualityOptions, setQualityOptions] = useState<QualityOption[]>([])
  const [hdrTrackIds, setHdrTrackIds] = useState<ReadonlySet<string>>(() => new Set())
  const [storyboards, setStoryboards] = useState<Storyboard[]>([])
  const [lengthSeconds, setLengthSeconds] = useState<number | undefined>(undefined)
  const [endScreen, setEndScreen] = useState<EndScreenElement[]>([])
  const [isLive, setIsLive] = useState(false)
  const [quality, setQuality] = useState<'auto' | number>(() => embed?.quality ?? (isolateSettings ? 'auto' : getEffectiveQuality()))
  const qualityRef = useRef(quality)
  const fallbackMaxHeightRef = useRef<number | undefined>(undefined)
  const fallbackVideoIdRef = useRef(videoId)
  if (fallbackVideoIdRef.current !== videoId) {
    fallbackVideoIdRef.current = videoId
    fallbackMaxHeightRef.current = undefined
  }
  const selectQualityRef = useRef<((height: number | 'auto') => Promise<void>) | undefined>(undefined)
  // a video kept on this device plays from there until a quality is picked
  const kept = useKeptVideos().find(({ id }) => id === videoId && !isEmbed && !isShort)
  const keptRef = useRef(kept)
  keptRef.current = kept
  const [fromDevice, setFromDevice] = useState(Boolean(kept))
  const [keptThumbnail, setKeptThumbnail] = useState<string | undefined>(undefined)
  const [soundPicked, setSoundPicked] = useState(() => !isolateSettings && isSoundOnly())
  const soundOnly = (soundPicked || (fromDevice && kept !== undefined && !kept.quality)) && !isShort
  // what a video keeps as it opens again: after a failure, or with its sound alone and back
  const reopening = useRef<{ paused: boolean, audioTrackId?: string } | undefined>(undefined)
  const [audioTracks, setAudioTracks] = useState<AudioTrack[]>([])
  const audioTracksRef = useRef<AudioTrack[]>([])
  audioTracksRef.current = audioTracks
  const [audioTrackId, setAudioTrackId] = useState<string | undefined>(undefined)
  const audioTrackIdRef = useRef<string | undefined>(undefined)
  const [audioLayout, setAudioLayout] = useState<AudioLayoutState | undefined>(undefined)
  const [hasDrc, setHasDrc] = useState(false)
  const hasDrcRef = useRef<((trackId?: string) => boolean) | undefined>(undefined)
  const [stableVolume, setStableVolume] = useState(() => isolateSettings ? false : getSettings().stableVolume)
  const stableVolumeRef = useRef(stableVolume)
  const selectAudioRef = useRef<((trackId: string | undefined, drc: boolean, channels?: number) => Promise<void>) | undefined>(undefined)
  const lastSettingsRef = useRef(getSettings())
  const selfCaptionWriteRef = useRef(false)
  const manualCaptionRef = useRef(false)
  const [captionTracks, setCaptionTracks] = useState<CaptionTrack[]>([])
  const captionTracksRef = useRef<CaptionTrack[]>([])
  captionTracksRef.current = captionTracks
  const [translationLanguages, setTranslationLanguages] = useState<TranslationLanguage[]>([])
  const translationLanguagesRef = useRef<TranslationLanguage[]>([])
  translationLanguagesRef.current = translationLanguages
  const [caption, setCaption] = useState<CaptionPick | undefined>(undefined)
  const captionRef = useRef<CaptionPick | undefined>(undefined)
  captionRef.current = caption
  const selectCaptionRef = useRef<((trackId: string | undefined, translateTo?: string) => Promise<void>) | undefined>(undefined)
  const [active, setActive] = useState(true)
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [cancelled, setCancelled] = useState(false)
  const [bezel, setBezel] = useState<BezelCue | undefined>(undefined)
  const [shortcuts, setShortcuts] = useState(false)
  const closeShortcuts = useCallback(() => setShortcuts(false), [])
  const [repeat, setRepeat] = useState<RepeatState>(() => (defaultLoop ? { mode: 'simple' } : { mode: 'off' }))
  useEffect(() => {
    setRepeat(defaultLoop ? { mode: 'simple' } : { mode: 'off' })
  }, [defaultLoop, videoId])
  useEffect(() => {
    if (isLive) setRepeat({ mode: 'off' })
  }, [isLive])
  const [cueStyle, setCueStyle] = useState('')
  const [captionBaseSize, setCaptionBaseSize] = useState(0)
  const [nativeView, setNativeView] = useState(false)
  const [sample, setSample] = useState<number | undefined>(undefined)
  const sampleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [timesUp, setTimesUp] = useState(false)
  const sleepTimerEnabled = useSetting('sleepTimerEnabled') && !isEmbed
  const frameGeneration = useSetting('frameGeneration')
  const [sleepMenu, setSleepMenu] = useState(0)
  const closeTimesUp = useCallback(() => setTimesUp(false), [])
  // as on youtube.com, Escape on Time's up over a finished video also cancels the countdown to the next one
  const escapeTimesUp = useCallback(() => {
    setTimesUp(false)
    if (videoRef.current?.ended) setCancelled(true)
  }, [])
  const addTime = useCallback(() => {
    setTimesUp(false)
    setSleepMenu(value => value + 1)
  }, [])
  const nativeTransitionRef = useRef<NativeTransitionController | null>(null)
  const liveActivityHandleRef = useRef<LiveActivityBindingHandle | null>(null)
  const [liveActivity, setLiveActivity] = useState<LiveActivityBroadcastState>(INACTIVE_LIVE_ACTIVITY_STATE)
  const markExplicitPause = useCallback(() => {
    nativeTransitionRef.current?.markExplicitPause()
  }, [])
  // before a press of the viewer's own plays or pauses the video, on it, its button, the keyboard or a media key
  const onUserPress = useCallback((plays: boolean) => {
    if (!plays) markExplicitPause()
    tellGuest(videoId, plays)
  }, [markExplicitPause, videoId])
  // youtube.com's miniplayer has no Time's up: a timer that runs out there says so in a toast
  const sleepTimer = useSleepTimer(() => {
    if (!getSettings().sleepTimerEnabled) return
    markExplicitPause()
    // the party would start it again, or go on to the next one
    if (party.leaderId() && !party.isLeader()) party.follow.set(false)
    videoRef.current?.pause()
    if (docked) showToast('Sleep timer has been turned off')
    else setTimesUp(true)
  })
  // and docking, as Back from the watch page does, closes it
  useEffect(() => {
    if (docked || !sleepTimerEnabled) setTimesUp(false)
  }, [docked, sleepTimerEnabled])
  // from the player's corner, so the menu follows the player as the page scrolls
  const [menu, setMenu] = useState<Point | undefined>(undefined)
  const closeMenu = useCallback(() => setMenu(undefined), [])
  const [statsOpen, setStatsOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [songOpen, setSongOpen] = useState(false)
  const hasSongNote = !embed && canListen()
  // what was open as the pointer went down, since the press closes it before the click comes
  const menuAtPress = useRef(false)
  const songAtPress = useRef(false)
  const closedByClick = useRef(false)
  const noteOpenAtPress = () => {
    menuAtPress.current = menu !== undefined || songOpen
    songAtPress.current = songOpen
  }
  const lastPointerTypeRef = useRef('')
  const activeAtPressRef = useRef(true)
  const lastTouchAtRef = useRef(0)
  const lastTouchEndAtRef = useRef(0)
  const touchGestureRef = useRef(false)
  const doubleTapRef = useRef<TapRun | undefined>(undefined)
  const surfaceRef = useRef<HTMLDivElement | null>(null)
  const [touchMiniControls, setTouchMiniControls] = useState(false)
  const touchMiniAtPressRef = useRef(false)
  const touchMiniTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const flash = useCallback((icon: BezelCue['icon'], text?: string) => {
    setBezel(previous => ({ id: (previous?.id ?? 0) + 1, icon, text }))
  }, [])

  const revealTouchMiniControls = useCallback(() => {
    setTouchMiniControls(true)
    clearTimeout(touchMiniTimerRef.current)
    touchMiniTimerRef.current = setTimeout(() => setTouchMiniControls(false), IDLE_MS)
  }, [])

  const hideTouchMiniControls = useCallback(() => {
    clearTimeout(touchMiniTimerRef.current)
    touchMiniTimerRef.current = undefined
    setTouchMiniControls(false)
  }, [])

  useEffect(() => {
    if (!docked || compact) hideTouchMiniControls()
    return () => clearTimeout(touchMiniTimerRef.current)
  }, [docked, compact, hideTouchMiniControls])

  const state = usePlayerState(videoElement, player)
  const chapterList = chapters ?? []
  const chapterIndex = chapterIndexAt(chapterList, state.currentTime)
  useEffect(() => {
    if (!isEmbed) setPlayingChapter(chapterIndex)
  }, [isEmbed, chapterIndex])
  // Wait until playback has initialized so initial pre-play mounting does not mark live chat overlays paused.
  useEffect(() => {
    if (isEmbed || !player || loading) return
    setPlayerPaused(state.paused || state.ended)
  }, [isEmbed, player, loading, state.paused, state.ended])
  useEffect(() => () => {
    if (!isEmbed) setPlayerPaused(false)
  }, [isEmbed])
  const frame = useFrame()
  const grid = frame?.grid ?? false
  const annotationsEnabled = annotations !== false
  // in full screen youtube.com opens the description beside the video, and on the page it expands the one under it
  const openCards = () => {
    if (frame?.fullscreen) frame.setAside('description')
    else revealCards()
  }
  // youtube.com moves on from a finished video only once Time's up is closed
  const [filmstripOpen, setFilmstripOpen] = useState(false)
  const activeClip = useMemo(
    () => (!isLive && !isShort && clip && state.duration > 0 ? clampClipRange(clip, state.duration) : undefined),
    [clip, isLive, isShort, state.duration],
  )
  const displayClip = activeClip ?? (!isLive && !isShort ? clip : undefined)
  const settlingClipStartRef = useRef<number | undefined>(undefined)
  const clipFloorRef = useRef(0)

  const embedEndAt = embed?.endAt
  const loopStart = startAt ?? 0
  const clipActive = Boolean(activeClip && !clipSuspended)
  const sleepEndsAtVideoEnd = sleepTimerEnabled && sleepTimer === 'end'
  const repeatActive = !isLive && !clipActive && repeat.mode !== 'off'
  const removeWatchedLater = useSetting('removeWatchedLater')
  const completion = useRef<ReturnType<typeof observeWatchCompletion> | undefined>(undefined)
  useLayoutEffect(() => {
    if (!videoElement || isEmbed || isShort) return
    const observer = observeWatchCompletion(videoElement, videoId)
    completion.current = observer
    return () => {
      completion.current = undefined
      observer.dispose()
    }
  }, [videoElement, videoId, isEmbed, isShort])
  // An ineligible part of this pass stays ineligible, even after returning from a clip, dock or repeat.
  const skipCleanup = !removeWatchedLater || !!startAt || !!clip || clipSuspended || repeatActive
    || isLive || isLiveHint || docked || inDocumentPip || !!status || !!refusal || attempt > 0
  useLayoutEffect(() => {
    if (skipCleanup) completion.current?.cancel()
  }, [skipCleanup, videoElement, videoId, isEmbed, isShort])
  const repeatRestart = !repeatActive
    ? undefined
    : repeat.mode === 'custom'
      ? repeatRestartTarget(repeat, state.duration)
      : (isEmbed ? loopStart : 0)
  const useNativeLoop = repeatActive
    && repeat.mode === 'simple'
    && !sleepEndsAtVideoEnd
    && !(isEmbed && (embedEndAt !== undefined || loopStart > 0))
  const applyRepeat = useCallback((next: RepeatState) => {
    if (isLive) {
      setRepeat({ mode: 'off' })
      return
    }
    if (activeClip && !clipSuspended) return
    const duration = videoRef.current?.duration
    const normalized = next.mode === 'custom' ? repeatStateForStart(next.startAt, duration) : next
    setRepeat(normalized)
    const element = videoRef.current
    if (!element || !element.ended || normalized.mode === 'off') return
    setCancelled(false)
    const target = normalized.mode === 'custom'
      ? (repeatRestartTarget(normalized, Number.isFinite(duration) ? duration : undefined) ?? 0)
      : (isEmbed ? loopStart : 0)
    element.currentTime = target
    void element.play().catch(() => {})
  }, [isLive, activeClip, clipSuspended, isEmbed, loopStart])

  useFollowing()
  // the next video would take an open song panel with it, and in a party it is the host's to open
  const held = songOpen || Boolean(party.follow.player(videoId)) || (sleepTimerEnabled && (timesUp || sleepTimer === 'end'))
  const ending = state.ended && !repeatActive && !activeClip && upNext
    ? endAction({ queued: !held && upNext.queued(), autoplay: upNext.autoplay, pick: upNext.pick, cancelled: cancelled || held })
    : undefined
  const onNext = upNext?.onNext
  const onPrevious = upNext?.onPrevious

  useEffect(() => {
    if (ending === 'advance') onNext?.()
  }, [ending])

  const onNextRef = useRef(onNext)
  onNextRef.current = onNext
  // a list of FTube's own may hold videos that YouTube has no more, which it leaves out of its own ones
  const skips = refusal?.final === true && !held && upNext?.queued() === true
  useEffect(() => {
    if (!skips) return
    const timer = setTimeout(() => onNextRef.current?.(), REFUSED_SECONDS * 1_000)
    return () => clearTimeout(timer)
  }, [skips])

  useEffect(() => {
    if (!videoElement || !activeClip || clipSuspended) return
    clipFloorRef.current = activeClip.start
    const target = clipPlayAction(activeClip, videoElement.currentTime)
    if (target !== undefined) {
      settlingClipStartRef.current = target
      videoElement.currentTime = target
    }
  }, [videoElement, activeClip?.start, activeClip?.end, clipSuspended])

  useEffect(() => {
    if (!videoElement || !activeClip || clipSuspended) return
    const seekClip = (target: number, resume: boolean) => {
      settlingClipStartRef.current = target
      clipFloorRef.current = target
      videoElement.currentTime = target
      if (resume && videoElement.paused) {
        void videoElement.play().catch(() => {})
      }
    }
    const syncClip = () => {
      if (videoElement.currentTime >= activeClip.start) clipFloorRef.current = activeClip.start
      const floorSlack = Math.max(0.25, activeClip.start - clipFloorRef.current)
      const action = clipTickAction(activeClip, videoElement.currentTime, {
        ended: videoElement.ended,
        seeking: videoElement.seeking,
        floorSlack,
      })
      if (action.type === 'loop') {
        seekClip(action.to, videoElement.ended || !videoElement.paused)
      } else if (action.type === 'clamp') {
        seekClip(action.to, false)
      }
    }
    const onSeeked = () => {
      if (settlingClipStartRef.current !== undefined) {
        const landed = videoElement.currentTime
        if (landed < settlingClipStartRef.current) {
          clipFloorRef.current = Math.min(settlingClipStartRef.current, landed) - 0.05
        } else {
          clipFloorRef.current = activeClip.start
        }
        settlingClipStartRef.current = undefined
        return
      }
      syncClip()
    }
    const onPlay = () => {
      if (videoElement.seeking && settlingClipStartRef.current === activeClip.start) return
      const target = clipPlayAction(activeClip, videoElement.currentTime)
      if (target !== undefined) seekClip(target, true)
    }
    const onEnded = () => {
      seekClip(activeClip.start, true)
    }
    videoElement.addEventListener('timeupdate', syncClip)
    videoElement.addEventListener('seeked', onSeeked)
    videoElement.addEventListener('play', onPlay)
    videoElement.addEventListener('ended', onEnded)
    return () => {
      videoElement.removeEventListener('timeupdate', syncClip)
      videoElement.removeEventListener('seeked', onSeeked)
      videoElement.removeEventListener('play', onPlay)
      videoElement.removeEventListener('ended', onEnded)
    }
  }, [videoElement, activeClip?.start, activeClip?.end, clipSuspended])

  useEffect(() => {
    if (!videoElement) return
    const checkPreempt = () => {
      if (videoElement.paused || videoElement.seeking || videoElement.ended) return
      if (latest.current.activeClip && !latest.current.clipSuspended) return
      if (latest.current.sleepEndsAtVideoEnd) return
      const embedEnd = latest.current.embedEndAt
      if (embedEnd !== undefined && embedEnd > latest.current.loopStart && embedEnd < videoElement.duration) return
      const target = latest.current.repeatRestart
      if (target !== undefined && target > 0 && shouldPreemptCustomRepeatEnd(videoElement.currentTime, videoElement.duration, target)) {
        videoElement.currentTime = target
        if (videoElement.paused) void videoElement.play().catch(() => {})
      }
    }
    const onEnded = () => {
      if (latest.current.activeClip && !latest.current.clipSuspended) return
      if (!latest.current.sleepEndsAtVideoEnd && latest.current.repeatRestart !== undefined) {
        videoElement.currentTime = latest.current.repeatRestart
        void videoElement.play().catch(() => {})
        return
      }
      latest.current.onEndReached?.()
    }
    videoElement.addEventListener('timeupdate', checkPreempt)
    videoElement.addEventListener('seeked', checkPreempt)
    videoElement.addEventListener('ended', onEnded)
    return () => {
      videoElement.removeEventListener('timeupdate', checkPreempt)
      videoElement.removeEventListener('seeked', checkPreempt)
      videoElement.removeEventListener('ended', onEnded)
    }
  }, [videoElement])

  useEffect(() => {
    if (!videoElement) return
    const syncHeight = () => {
      setPlayerPlayingHeight(videoElement.videoHeight > 0 ? videoElement.videoHeight : undefined)
    }
    syncHeight()
    videoElement.addEventListener('loadedmetadata', syncHeight)
    videoElement.addEventListener('resize', syncHeight)
    return () => {
      videoElement.removeEventListener('loadedmetadata', syncHeight)
      videoElement.removeEventListener('resize', syncHeight)
      setPlayerPlayingHeight(undefined)
    }
  }, [videoElement])

  useEffect(() => {
    endReachedRef.current = false
    if (!videoElement || embedEndAt === undefined || !(embedEndAt > loopStart)) return
    const checkEnd = () => {
      if (videoElement.currentTime < embedEndAt - 0.1) endReachedRef.current = false
      if (videoElement.seeking || videoElement.currentTime < embedEndAt) return
      if (!latest.current.sleepEndsAtVideoEnd && latest.current.repeatRestart !== undefined) {
        const target = latest.current.repeatRestart
        videoElement.currentTime = target < embedEndAt ? target : loopStart
        if (videoElement.paused) void videoElement.play().catch(() => {})
        return
      }
      if (endReachedRef.current) return
      endReachedRef.current = true
      videoElement.pause()
      latest.current.onEndReached?.()
    }
    videoElement.addEventListener('timeupdate', checkEnd)
    videoElement.addEventListener('seeked', checkEnd)
    return () => {
      videoElement.removeEventListener('timeupdate', checkEnd)
      videoElement.removeEventListener('seeked', checkEnd)
    }
  }, [videoElement, embedEndAt, loopStart])

  useEffect(() => {
    if (state.ended && getSettings().sleepTimerEnabled && getSleepTimer() === 'end') endSleepTimer()
  }, [state.ended])

  useEffect(() => () => clearTimeout(sampleTimer.current), [])

  // the edges follow the player's base caption size, so the look is drawn again when the picture changes size
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const update = () => {
      const base = captionBase(video)
      setCaptionBaseSize(base)
      setCueStyle(captionDeclarations(getSettings(), base))
    }
    update()
    // Returning from PiP can mount the ambient canvas during this resize.
    // Defer the caption render so its observers start outside the delivery loop.
    let view = video.ownerDocument.defaultView ?? window
    let frame = 0
    const observer = new ResizeObserver(() => {
      view.cancelAnimationFrame(frame)
      view = video.ownerDocument.defaultView ?? window
      frame = view.requestAnimationFrame(update)
    })
    observer.observe(video)
    video.addEventListener('resize', update)
    const unsubscribe = subscribeSettings(update)
    return () => {
      observer.disconnect()
      view.cancelAnimationFrame(frame)
      video.removeEventListener('resize', update)
      unsubscribe()
    }
  }, [attempt, videoElement])

  useEffect(() => {
    if (!videoElement) {
      setNativeView(false)
      return
    }
    const sync = () => setNativeView(drawsOwnCaptions(videoElement))
    sync()
    return subscribeVideoPip(videoElement, sync)
  }, [videoElement])

  const savedRules = useSetting('sponsorRules')
  const sponsorRules = isEmbed ? {} : savedRules
  const sponsors = useRef(segments)
  sponsors.current = segments
  // the parts the viewer's last seek landed in, kept across restarts, which seek too
  const excused = useRef(new Set<SkipSegment>())
  const undone = useRef<readonly SkipSegment[]>([])
  const landing = useRef(Number.NaN)
  const [skipped, setSkipped] = useState<{ from: number, to: number, parts: readonly SkipSegment[] } | undefined>(undefined)

  const skip = (video: HTMLVideoElement, to: number) => {
    const from = video.currentTime
    const at = Math.min(to, video.duration || to)
    landing.current = at
    setSkipped({ from, to: at, parts: sponsors.current.filter(part => part.start < at && part.end > from) })
    video.currentTime = at
  }

  // Undo excuses every part the skip jumped, so a chain of parts plays through rather than skipping from its second part
  const undo = () => {
    const video = videoRef.current
    if (!video || !skipped) return
    undone.current = skipped.parts
    setSkipped(undefined)
    video.currentTime = skipped.from
    void video.play().catch(() => {})
  }

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    // the start position, Shaka's jump over a gap at the start and a restart's resume all seek before the first `playing`, and only a viewer's seek plays a part
    let started = false
    const onPlaying = () => {
      started = true
    }
    const onSeeking = () => {
      const time = video.currentTime
      const own = Math.abs(time - landing.current) < CLOCK_SLACK
      landing.current = Number.NaN
      if (!started) return
      // the skip's own seek keeps its Undo and excuses nothing, and any other seek leaves the Undo behind
      const sought = own ? [] : sponsors.current.filter(part =>
        part.start <= time && time < part.end && segmentAction(latest.current.sponsorRules, part.category ?? 'sponsor') === 'auto')
      excused.current = new Set([...sought, ...undone.current])
      undone.current = []
      if (!own) setSkipped(undefined)
    }
    const onTimeUpdate = () => {
      if (latest.current.activeClip && !latest.current.clipSuspended) return
      // the host of a party skips for everybody
      const to = video.seeking || party.follow.player(videoId) ? undefined : skipTarget(sponsors.current, video.currentTime, excused.current, latest.current.sponsorRules)
      if (to !== undefined) skip(video, to)
    }
    video.addEventListener('playing', onPlaying)
    video.addEventListener('seeking', onSeeking)
    video.addEventListener('timeupdate', onTimeUpdate)
    return () => {
      video.removeEventListener('playing', onPlaying)
      video.removeEventListener('seeking', onSeeking)
      video.removeEventListener('timeupdate', onTimeUpdate)
    }
  }, [attempt])

  // before the video starts, which takes its speed from there
  useChannelSpeed(!isEmbed, channelId)

  const applyQualityCbRef = useRef<(value: 'auto' | number) => void>(() => {})
  const applyCaptionCbRef = useRef<(next: CaptionPick | undefined) => void>(() => {})

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    // applied BEFORE playback starts, or autoplay is attempted at volume 1 and the browser's block-then-mute fallback loses the stored volume
    const em = embedRef.current
    const liveInit = em?.liveControlRef?.current
    const audio = em?.isolateSettings ? undefined : getSettings()
    const effectiveRate = liveInit?.playbackRate ?? em?.playbackRate ?? (audio ? getEffectivePlaybackRate(audio) : 1)
    video.volume = liveInit?.volume ?? em?.volume ?? audio?.volume ?? 1
    video.muted = liveInit?.muted ?? em?.muted ?? audio?.muted ?? false
    // loading a source puts the rate back to defaultPlaybackRate, and so does Shaka as it starts
    video.defaultPlaybackRate = effectiveRate
    video.playbackRate = effectiveRate
    const abort = new AbortController()
    let controller: Awaited<ReturnType<typeof startShakaPlayback>> | undefined
    let ownedSession: { api: PlaybackApi, promise: Promise<PlaybackSession> } | undefined
    let sessionId: string | undefined
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let settled = false
    let restarting = false
    // from the copy on this device to the stream or back, with the video left as it was
    let turns = false
    const before = reopening.current
    reopening.current = undefined
    let startupTimer: ReturnType<typeof setTimeout> | undefined
    let stopKeeping: (() => void) | undefined
    let browserMutes = false
    let stopWatching: (() => number) | undefined
    const clearStartupTimer = () => {
      clearTimeout(startupTimer)
      startupTimer = undefined
    }
    const onVisibility = () => {
      if (settled || restarting || abort.signal.aborted) {
        clearStartupTimer()
        return
      }
      if (document.visibilityState === 'visible') {
        if (startupTimer === undefined) {
          startupTimer = setTimeout(() => {
            startupTimer = undefined
            if (fknBrings(sessionId)) return onVisibility()
            if (!settled && !restarting && !abort.signal.aborted && document.visibilityState === 'visible') {
              void restart(new Error('youtube: playback startup timed out'))
            }
          }, startedSlowly() ? 4 * STARTUP_TIMEOUT_MS : STARTUP_TIMEOUT_MS)
        }
      } else {
        clearStartupTimer()
      }
    }
    const closeOwnedSession = () => {
      const pending = ownedSession
      ownedSession = undefined
      if (pending) void pending.promise.then((session) => pending.api.closePlayback(session.id)).catch(() => {})
    }
    const holdPlace = () => {
      // the position a live stream had at its edge is behind the edge once it reopens
      resumeAt.current = controller?.player.isLive()
        ? liveResumeTime(controller.player.seekRange(), video.currentTime)
        : video.currentTime || resumeAt.current
    }
    const giveUp = (refused?: PlaybackRefusal, words = fknIsSilent() ? FKN_SILENT : UNPLAYABLE) => {
      setLoading(false)
      setRefusal(refused)
      setStatus(refused ? '' : words)
    }
    const restart = async (error: unknown) => {
      if (abort.signal.aborted || restarting || retryTimer !== undefined) return
      restarting = true
      clearStartupTimer()
      document.removeEventListener('visibilitychange', onVisibility)
      holdPlace()
      const refused = playbackRefusal(error)
      const hopeless = cannotStart(error)
      const lineGone = !fromDevice && !refused && !hopeless && !isStreamRefusal(error) && await lineIsToBlame()
      if (abort.signal.aborted) return
      // the browser cleared the files, or the stream lost its connection
      if (fromDevice || (keptRef.current && lineGone && restarts.spend())) {
        turns = true
        setFromDevice(!fromDevice)
        return
      }
      if (isStreamRefusal(error)) {
        // this try ends now, loaded or not, and nothing it still reports starts another
        abort.abort()
        // one refused before it played was not cut off
        const early = endsEarly() && !controller?.isLive && (resumeAt.current ?? 0) > 0
        const wait = early ? undefined : restarts.refused()
        if (wait === undefined) {
          giveUp(undefined, early ? ENDS_EARLY : YOUTUBE_REFUSES)
          embedRef.current?.onFatalError?.(EMBED_ERROR_CODE.NOT_EMBEDDABLE)
          logPlayerFailure(error)
          return
        }
        setLoading(false)
        setStatus(`${YOUTUBE_REFUSES}. Trying again`)
        retryTimer = setTimeout(() => setAttempt((value) => value + 1), wait)
        return
      }
      const waits = isComing(refused)
      // a try over a line that is gone tells nothing, so it takes none away and leaves the engine as it is
      if (waits || refused?.final === true || hopeless || (!lineGone && !restarts.spend())) {
        abort.abort()
        closeOwnedSession()
        void controller?.destroy()
        giveUp(refused, hopeless)
        if (!waits && refused?.final !== true) logPlayerFailure(error)
        // a player without anything to read leaves it to its host what to show until a stream begins
        if (!waits || isChromeless) embedRef.current?.onFatalError?.(classifyEmbedError(error, refused))
        return
      }
      const engineFailure = !lineGone && resetsEngine(error)
      retryTimer = setTimeout(() => {
        if (!abort.signal.aborted) {
          if (engineFailure) resetEngine()
          setAttempt((value) => value + 1)
        }
      }, restarts.used === 1 && !engineFailure && !lineGone ? 100 : 1_000)
    }
    const played = () => restarts.progress(video.currentTime)
    video.addEventListener('timeupdate', played)
    document.addEventListener('visibilitychange', onVisibility)
    onVisibility()
    setLoading(true)
    setHasFrame(false)
    setStatus('')
    setAutoMuted(false)
    setStartsOnPress(false)
    setCanEndEarly(false)
    const shakaModule = warmShaka()
    void shakaModule.catch(() => {})
    void (async () => {
      const device = fromDevice ? await import('../offline/playback').then(({ openKept }) => openKept(videoId)) : undefined
      const api: PlaybackApi = device?.api ?? await startEngine({ warmAgent: true })
      if (abort.signal.aborted || restarting) return
      setKeptThumbnail(device?.thumbnail)
      const currentEmbed = embedRef.current
      const live = currentEmbed?.liveControlRef?.current
      const settings = currentEmbed?.isolateSettings ? undefined : getSettings()
      const startTime = live?.pendingSeek ?? resumeAt.current
      if (live && live.pendingSeek !== undefined) live.pendingSeek = undefined
      const storedQuality = live?.quality ?? currentEmbed?.quality ?? (settings ? getEffectiveQuality(settings) : 'auto')
      const fallbackCap = storedQuality !== 'auto'
        && fallbackMaxHeightRef.current !== undefined
        && fallbackMaxHeightRef.current < storedQuality
        ? fallbackMaxHeightRef.current
        : undefined
      const pinned = !soundOnly && storedQuality !== 'auto' && fallbackCap === undefined
      const activeQuality = fallbackCap !== undefined ? 'auto' : storedQuality
      qualityRef.current = activeQuality
      setQuality(activeQuality)
      const measuredHeight = Math.ceil(video.getBoundingClientRect().height)
      const cssHeight = !dockedRef.current && !claimedRef.current && measuredHeight < 360
        ? estimatedWatchHeight(window.innerWidth, window.innerHeight, theater)
        : measuredHeight
      const elementHeight = Math.max(360, Math.ceil(cssHeight * devicePixelRatio))
      // In auto mode at t = 0, snap mid-tier desktop viewports to 720p so segment 0 matches the 720p prewarm format
      // and steps up to 1080p/1440p cleanly after loadeddata.
      const maxHeight = fallbackCap !== undefined
        ? fallbackCap
        : storedQuality !== 'auto'
        ? storedQuality
        : openingAutoMaxHeight(elementHeight, cssHeight, startTime)
      const startTimeMs = Number.isFinite(startTime) && startTime > 0 ? Math.round(startTime * 1_000) : undefined
      const audioTrackId = before?.audioTrackId
      const openOptions = soundOnly || pinned || startTimeMs !== undefined || audioTrackId !== undefined || !settings
        ? {
            ...(soundOnly ? { soundOnly } : {}),
            ...(pinned ? { pinnedHeight: storedQuality } : {}),
            ...(startTimeMs !== undefined ? { startTimeMs } : {}),
            ...(audioTrackId !== undefined ? { audioTrackId } : {}),
            // or the frame takes the voice picked on FTube's own pages
            ...(settings ? {} : { audioLanguage: ORIGINAL_VOICE }),
          }
        : undefined
      const stableVol = settings ? settings.stableVolume : false
      const sessionPromise = openOptions
        ? api.openPlayback(videoId, maxHeight, playerParams, stableVol, openOptions)
        : api.openPlayback(videoId, maxHeight, playerParams, stableVol)
      void sessionPromise.then(({ id }) => { sessionId = id }, () => {})
      ownedSession = { api, promise: sessionPromise }
      const { startShakaPlayback } = await shakaModule
      if (abort.signal.aborted || restarting) {
        closeOwnedSession()
        return
      }
      ownedSession = undefined
      const prePlayEmbed = embedRef.current
      const prePlayLive = prePlayEmbed?.liveControlRef?.current
      const initialAutoPlay = prePlayLive?.desiredPlaying ?? (before?.paused ? false : prePlayEmbed?.autoPlay ?? true)
      controller = await startShakaPlayback({
        api,
        video,
        videoId,
        playerParams,
        stableVolume: stableVol,
        startTime,
        autoPlay: initialAutoPlay,
        maxHeight,
        pinVideoFormat: pinned,
        abrMaxHeight: fallbackCap,
        openOptions,
        sessionPromise,
        signal: abort.signal,
        onError: restart,
        onEndScreen: setEndScreen,
        onAudioLayouts: setAudioLayout,
        onDevice: () => fromDevice || Boolean(keptRef.current),
        onAutoplayMuted: () => {
          browserMutes = true
          if (!abort.signal.aborted) setAutoMuted(true)
        },
        onAutoplayRefused: () => setStartsOnPress(true),
        onQualityFallback: (nextHeight) => {
          if (abort.signal.aborted) return
          fallbackMaxHeightRef.current = nextHeight
          qualityRef.current = 'auto'
          setQuality('auto')
        },
      })
      if (abort.signal.aborted || restarting) {
        void controller.destroy()
        return
      }
      settled = true
      clearStartupTimer()
      document.removeEventListener('visibilitychange', onVisibility)
      const latestEmbed = embedRef.current
      const latestLive = latestEmbed?.liveControlRef?.current
      if (latestLive) {
        if (latestLive.volume !== undefined && Math.abs(video.volume - latestLive.volume) > 0.001) {
          video.volume = latestLive.volume
        }
        // with sound again, a video that the browser starts without it alone would stop
        if (latestLive.muted !== undefined && !browserMutes && video.muted !== latestLive.muted) {
          video.muted = latestLive.muted
        }
        if (latestLive.playbackRate !== undefined && (video.playbackRate !== latestLive.playbackRate || video.defaultPlaybackRate !== latestLive.playbackRate)) {
          video.defaultPlaybackRate = latestLive.playbackRate
          video.playbackRate = latestLive.playbackRate
        }
        if (latestLive.pendingSeek !== undefined) {
          const seekTarget = latestLive.pendingSeek
          latestLive.pendingSeek = undefined
          video.currentTime = seekTarget
        }
        if (latestLive.desiredPlaying === false && !video.paused) {
          video.pause()
        } else if (latestLive.desiredPlaying === true && video.paused) {
          void video.play().catch(() => {})
        }
        if (latestLive.quality !== undefined && latestLive.quality !== storedQuality && latestLive.quality !== qualityRef.current) {
          fallbackMaxHeightRef.current = undefined
          qualityRef.current = latestLive.quality
          setQuality(latestLive.quality)
          void controller.selectQuality(latestLive.quality).catch(() => {})
        }
      }
      setLoading(false)
      setStatus('')
      setRefusal(undefined)
      if (!isEmbed) {
        registerSeek(
          videoId,
          (seconds, play) => {
            video.currentTime = seconds
            if (play) void video.play().catch(() => {})
          },
          () => video.currentTime,
        )
      }
      if (!isEmbed && !isShort && !controller.isLive) {
        stopKeeping = keepPlace(video, videoId, () => Boolean(latest.current.activeClip || latest.current.clipSuspended), party.isLeader)
        stopWatching = watchToEnd(video, seen.current, () => {
          const { title, channelName } = latest.current
          void postFinished({ videoId, title, channelName }).catch(() => {})
        })
      }
      setPlayer(controller.player)
      setHeights(controller.heights)
      setQualityOptions(controller.qualityOptions)
      setHdrTrackIds(controller.hdrTrackIds)
      setStoryboards(controller.storyboards)
      setLengthSeconds(controller.lengthSeconds)
      setCanEndEarly(!fromDevice && !controller.isLive && video.duration > 60)
      if (!isEmbed && getPlayerSession().videoId === videoId) setPlayerStoryboards(controller.storyboards)
      setIsLive(controller.isLive)
      selectQualityRef.current = controller.selectQuality
      setAudioTracks(controller.audioTracks)
      setAudioTrackId(controller.audioTrackId)
      audioTrackIdRef.current = controller.audioTrackId
      hasDrcRef.current = controller.hasDrc
      setHasDrc(controller.hasDrc(controller.audioTrackId))
      selectAudioRef.current = controller.selectAudio
      setCaptionTracks(controller.captionTracks)
      setTranslationLanguages(controller.translationLanguages)
      selectCaptionRef.current = controller.selectCaption
      manualCaptionRef.current = false
      let wanted: CaptionPick | undefined
      if (latestEmbed?.ccLoadPolicy === 0) {
        wanted = undefined
      } else if (latestEmbed?.ccLoadPolicy === 1) {
        const preferred = latestEmbed.ccLangPref ?? latestEmbed.hl ?? navigator.language
        const track = defaultTrack(controller.captionTracks, preferred) ?? controller.captionTracks[0]
        wanted = track ? { trackId: track.id } : undefined
      } else if (latestEmbed?.chromeless || latestEmbed?.isolateSettings) {
        wanted = undefined
      } else {
        const current = getSettings()
        const videoLanguage = detectVideoLanguage(controller.audioTracks, controller.captionTracks, current.audioLanguage)
        wanted = startingCaption(controller.captionTracks, controller.translationLanguages, current, navigator.language, videoLanguage)
      }
      captionRef.current = wanted
      setCaption(wanted)
      if (wanted) {
        const selectCaption = controller.selectCaption
        void selectCaption(wanted.trackId, wanted.translateTo).catch(() => {
          if (!wanted.translateTo) {
            setCaption((current) => (current?.trackId === wanted.trackId && !current.translateTo ? undefined : current))
            return
          }
          // if a remembered Auto-translate is refused, open on its source track instead of leaving captions off
          const fallback: CaptionPick = { trackId: wanted.trackId }
          setCaption((current) => (
            current?.trackId === wanted.trackId && current.translateTo === wanted.translateTo ? fallback : current
          ))
          void selectCaption(fallback.trackId).catch(() => {
            setCaption((current) => (current?.trackId === fallback.trackId && !current.translateTo ? undefined : current))
          })
        })
      }
      latestEmbed?.onControllerReady?.({
        player: controller.player,
        heights: controller.heights,
        captionTracks: controller.captionTracks,
        selectQuality: (value) => applyQualityCbRef.current(value),
        selectCaption: (choice) => applyCaptionCbRef.current(choice),
      })
    })().catch((error) => {
      if (!abort.signal.aborted && !restarting) void restart(error)
    })
    return () => {
      // a failure held the place as it came, and what it left behind stands still
      const failed = restarting && !turns
      const plays = settled && !failed
      if (plays) holdPlace()
      reopening.current = { paused: plays ? video.paused : !failed && before?.paused === true, audioTrackId: audioTrackIdRef.current ?? before?.audioTrackId }
      abort.abort()
      clearStartupTimer()
      document.removeEventListener('visibilitychange', onVisibility)
      video.removeEventListener('timeupdate', played)
      clearTimeout(retryTimer)
      stopKeeping?.()
      if (stopWatching) seen.current = stopWatching()
      if (!isEmbed) clearSeek(videoId)
      embedRef.current?.onControllerReady?.(undefined)
      setPlayer(undefined)
      setHeights([])
      setQualityOptions([])
      setHdrTrackIds(new Set())
      setStoryboards([])
      if (!isEmbed && getPlayerSession().videoId === videoId) setPlayerStoryboards(undefined)
      setEndScreen([])
      setIsLive(false)
      setAudioTracks([])
      setAudioTrackId(undefined)
      setAudioLayout(undefined)
      audioTrackIdRef.current = undefined
      hasDrcRef.current = undefined
      setHasDrc(false)
      selectAudioRef.current = undefined
      setCaption(undefined)
      setCaptionTracks([])
      setTranslationLanguages([])
      selectCaptionRef.current = undefined
      manualCaptionRef.current = false
      captionRef.current = undefined
      setAutoMuted(false)
      closeOwnedSession()
      const detached = controller?.destroy()
      if (plays && detached && videoPool && !video.isConnected) void detached.then(() => videoPool.retire(video))
    }
  }, [attempt, videoId, playerParams, isEmbed, soundOnly, fromDevice])

  const applyQuality = useCallback((value: 'auto' | number) => {
    setFromDevice(false)
    fallbackMaxHeightRef.current = undefined
    qualityRef.current = value
    setQuality(value)
    if (embedRef.current?.liveControlRef?.current) embedRef.current.liveControlRef.current.quality = value
    if (!embedRef.current?.isolateSettings) updateTabPlayback({ quality: value })
    void selectQualityRef.current?.(value).catch(() => {})
  }, [])
  applyQualityCbRef.current = applyQuality

  useEffect(() => {
    if (isolateSettings) return
    const applyQualityValue = (effectiveQuality: 'auto' | number, hadFallback: boolean) => {
      if (effectiveQuality === qualityRef.current && !hadFallback) return
      qualityRef.current = effectiveQuality
      setQuality(effectiveQuality)
      void selectQualityRef.current?.(effectiveQuality).catch(() => {})
    }
    const unsubSettings = subscribeSettings((next) => {
      const prev = lastSettingsRef.current
      lastSettingsRef.current = next
      if (next.quality !== prev.quality) {
        const hadFallback = fallbackMaxHeightRef.current !== undefined
        fallbackMaxHeightRef.current = undefined
        applyQualityValue(getEffectiveQuality(next), hadFallback)
      }
      if (next.stableVolume !== stableVolumeRef.current) {
        stableVolumeRef.current = next.stableVolume
        setStableVolume(next.stableVolume)
        void selectAudioRef.current?.(audioTrackIdRef.current, next.stableVolume).catch(() => {})
      }
      const videoLanguage = detectVideoLanguage(audioTracksRef.current, captionTracksRef.current, next.audioLanguage)
      const sync = planPlayerSettingsSync(prev, next, {
        hasCaption: Boolean(captionRef.current),
        selfWrite: selfCaptionWriteRef.current,
        manualOverride: manualCaptionRef.current,
        videoLanguage,
        audioTracks: audioTracksRef.current,
      })
      if (sync.audioTrackId) playAudioTrack(sync.audioTrackId)
      const el = videoRef.current
      if (el) {
        if (sync.playbackRate !== undefined) {
          const effectiveRate = getEffectivePlaybackRate(next)
          if (el.playbackRate !== effectiveRate || el.defaultPlaybackRate !== effectiveRate) {
            el.defaultPlaybackRate = effectiveRate
            el.playbackRate = effectiveRate
          }
        }
        if (sync.volume !== undefined && Math.abs(el.volume - sync.volume) > 0.001) el.volume = sync.volume
        if (sync.muted !== undefined && el.muted !== sync.muted) el.muted = sync.muted
        if (sync.clearAutoMuted) setAutoMuted(false)
      }
      if (sync.captionAction === 'disable') {
        captionRef.current = undefined
        setCaption(undefined)
        void selectCaptionRef.current?.(undefined).catch(() => {})
      } else if (sync.captionAction === 'enable-default' || sync.captionAction === 'refresh') {
        const videoLanguage = detectVideoLanguage(audioTracksRef.current, captionTracksRef.current, next.audioLanguage)
        const wanted = startingCaption(captionTracksRef.current, translationLanguagesRef.current, next, navigator.language, videoLanguage)
        if (wanted) {
          captionRef.current = wanted
          setCaption(wanted)
          void selectCaptionRef.current?.(wanted.trackId, wanted.translateTo).catch(() => {})
        } else if (sync.captionAction === 'refresh' && captionRef.current) {
          captionRef.current = undefined
          setCaption(undefined)
          void selectCaptionRef.current?.(undefined).catch(() => {})
        }
      }
    })
    const unsubTab = subscribeTabPlayback((next, prev) => {
      const settings = getSettings()
      if (next.quality !== prev.quality) {
        const hadFallback = fallbackMaxHeightRef.current !== undefined
        fallbackMaxHeightRef.current = undefined
        setSoundPicked(next.quality === 'sound')
        applyQualityValue(getEffectiveQuality(settings), hadFallback)
      }
      const effectiveRate = getEffectivePlaybackRate(settings)
      const el = videoRef.current
      if (el && (el.playbackRate !== effectiveRate || el.defaultPlaybackRate !== effectiveRate)) {
        el.defaultPlaybackRate = effectiveRate
        el.playbackRate = effectiveRate
      }
    })
    return () => {
      unsubSettings()
      unsubTab()
    }
  }, [isolateSettings])

  // after the listeners above, so a closing video no longer hears what the tab takes over as it closes
  useEffect(() => isolateSettings ? undefined : holdVideoSettings(), [isolateSettings])

  const playAudioTrack = useCallback((trackId: string) => {
    setAudioTrackId(trackId)
    audioTrackIdRef.current = trackId
    setHasDrc(hasDrcRef.current?.(trackId) ?? false)
    void selectAudioRef.current?.(trackId, stableVolumeRef.current).catch(() => {})
  }, [])

  const applyAudioTrack = useCallback((trackId: string) => {
    // first, since a changed setting plays the first voice in its language, and that need not be the one picked
    if (!embedRef.current?.isolateSettings) keepVoice(audioTracksRef.current, trackId)
    playAudioTrack(trackId)
  }, [])

  const applyAudioChannels = useCallback((channels: number) => {
    void selectAudioRef.current?.(audioTrackIdRef.current, stableVolumeRef.current, channels).catch(() => {})
  }, [])

  const applyStableVolume = useCallback((value: boolean) => {
    if (embedRef.current?.isolateSettings) {
      stableVolumeRef.current = value
      setStableVolume(value)
      void selectAudioRef.current?.(audioTrackIdRef.current, value).catch(() => {})
      return
    }
    updateSettings({ stableVolume: value })
  }, [])

  // stores the LANGUAGE rather than the track id, since ids are per video and the next video would not recognize one. Only a
  // language picked in the menu is stored: the button turns on what the video has, and the next one may have the viewer's own
  const applyCaption = useCallback((next: CaptionPick | undefined, fromMenu = true) => {
    manualCaptionRef.current = true
    const updateCaptionSettings = (patch: Partial<Pick<ReturnType<typeof getSettings>, 'captionsEnabled' | 'captionsLanguage'>>) => {
      if (embedRef.current?.isolateSettings) return
      selfCaptionWriteRef.current = true
      try {
        updateSettings(patch)
      } finally {
        selfCaptionWriteRef.current = false
      }
    }
    const keepOn = (captionsLanguage: string) =>
      updateCaptionSettings({ captionsEnabled: true, ...(fromMenu ? { captionsLanguage } : {}) })
    if (!next) {
      captionRef.current = undefined
      setCaption(undefined)
      updateCaptionSettings({ captionsEnabled: false })
      void selectCaptionRef.current?.(undefined).catch(() => {})
      return
    }
    if (next.translateTo) {
      void selectCaptionRef.current?.(next.trackId, next.translateTo).then(
        () => {
          captionRef.current = next
          setCaption(next)
          keepOn(next.translateTo!)
        },
        () => {
          showToast('Auto-translate is not available right now')
        },
      )
      return
    }
    captionRef.current = next
    setCaption(next)
    const track = captionTracks.find((candidate) => candidate.id === next.trackId)
    if (track) keepOn(track.languageCode)
    void selectCaptionRef.current?.(next.trackId).catch(() => {
      setCaption((current) => (current?.trackId === next.trackId && !current.translateTo ? undefined : current))
      showToast('Subtitles are not available for this video right now')
    })
  }, [captionTracks])
  applyCaptionCbRef.current = applyCaption

  // remembering the last pick is what makes c and the CC button a toggle rather than a reset
  const lastCaption = useRef<CaptionPick | undefined>(undefined)
  if (caption) lastCaption.current = caption
  const toggleCaption = () => {
    if (caption) return applyCaption(undefined)
    const next = captionToTurnOn(captionTracks, translationLanguages, lastCaption.current, getSettings().captionsLanguage, navigator.language)
    if (next) applyCaption(next, false)
  }

  const wake = useCallback(() => {
    setActive(true)
    clearTimeout(idleTimer.current)
    idleTimer.current = setTimeout(() => {
      // somebody looks at the picture over the seek bar. A finger leaves the bar hovered once it is gone
      if (!touchGestureRef.current && surfaceRef.current?.querySelector('.scrubber:hover')) wake()
      else setActive(false)
    }, IDLE_MS)
  }, [])

  const hideControls = useCallback(() => {
    clearTimeout(idleTimer.current)
    setActive(false)
  }, [])

  const plays = !loading && !state.paused
  useEffect(() => {
    if (plays) wake()
    return () => clearTimeout(idleTimer.current)
  }, [videoId, plays, wake])

  useEffect(() => {
    if (inDocumentPip) wake()
  }, [inDocumentPip, wake])

  // the menu is drawn on the fullscreen element or the body, so a switch between the two or into Document PiP would strand it
  useEffect(() => subscribeFullscreen(closeMenu, videoElement), [closeMenu, videoElement])
  useEffect(() => videoElement && !isEmbed && !docked ? followTurns(videoElement) : undefined, [videoElement, isEmbed, docked])
  useEffect(() => {
    closeMenu()
  }, [inDocumentPip, closeMenu])

  const onContextMenu = (event: MouseEvent) => {
    if (longPress.suppressesContextMenu()) {
      event.preventDefault()
      return
    }
    const targetElement = event.target instanceof Element
      ? event.target
      : event.target instanceof Node
        ? event.target.parentElement
        : null
    if (targetElement?.closest('a[href]')) {
      menuAtPress.current = false
      closeMenu()
      return
    }
    // a second right-click gets the browser's own menu, as on youtube.com
    const second = menuAtPress.current && !songAtPress.current
    menuAtPress.current = false
    if (second) return
    event.preventDefault()
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
    setMenu({ x: event.clientX - box.left, y: event.clientY - box.top })
  }

  // at a limit youtube.com changes nothing and shows no sample; otherwise the size changes, captions on or off, and a
  // sample of it shows unless a cue on screen already does
  const resizeCaptions = (direction: 1 | -1) => {
    const video = videoRef.current
    if (embedRef.current?.isolateSettings) return
    const current = getSettings().captionSize
    const size = stepCaptionSize(current, direction)
    if (!video || size === current) return
    updateSettings({ captionSize: size })
    const cueShown = [...video.textTracks].some(track => track.mode === 'showing' && (track.activeCues?.length ?? 0) > 0)
    setSample(cueShown ? undefined : captionBase(video) * size / 100)
    clearTimeout(sampleTimer.current)
    sampleTimer.current = setTimeout(() => setSample(undefined), CAPTION_SAMPLE_MS)
  }

  const partyState = useParty()
  const inParty = !isEmbed && partyState.status === 'active'

  // read at key time, so the listener is bound once rather than on every rendered frame
  const longPress = useLongPressSpeed({
    videoRef,
    videoElement,
    resetKey: videoId,
    enabled: !isChromeless && !docked && !inDocumentPip && !inParty && !status && !refusal && !menu && !settingsOpen && !songOpen && !grid,
    isLive,
    getBehindLiveEdgeSec: () => {
      const currentVideo = videoRef.current
      if (!currentVideo || !latest.current.isLive) return undefined
      const effectiveClip = latest.current.clipSuspended ? undefined : latest.current.activeClip
      const range = seekWindow(currentVideo, latest.current.player, effectiveClip)
      return Number.isFinite(range.end) && Number.isFinite(currentVideo.currentTime)
        ? range.end - currentVideo.currentTime
        : undefined
    },
    isEligibleTarget: (target) => target === videoRef.current,
  })
  const longPressRef = useRef(longPress)
  longPressRef.current = longPress

  const latest = useRef({
    sponsorRules,
    docked, inDocumentPip, grid, isLive, repeatRestart, sleepEndsAtVideoEnd, loopStart, embedEndAt, activeClip, clipSuspended, onStepShort, onTheater, onNext, onPrevious, onMiniplayer,
    toggleCaption, resizeCaptions, player, shortcuts, timesUp, chapterList, isEmbed, title, channelName,
    allowFullscreen: embed?.allowFullscreen ?? true,
    onEndReached: embed?.onEndReached,
  })
  latest.current = {
    sponsorRules,
    docked, inDocumentPip, grid, isLive, repeatRestart, sleepEndsAtVideoEnd, loopStart, embedEndAt, activeClip, clipSuspended, onStepShort, onTheater, onNext, onPrevious, onMiniplayer,
    toggleCaption, resizeCaptions, player, shortcuts, timesUp, chapterList, isEmbed, title, channelName,
    allowFullscreen: embed?.allowFullscreen ?? true,
    onEndReached: embed?.onEndReached,
  }

  useEffect(() => {
    const surface = surfaceRef.current
    if (!surface || (!docked && !inDocumentPip) || !isShort || compact || !onStepShort) return
    return bindShortsMiniplayerWheel(surface, {
      onStep: (delta) => latest.current.onStepShort?.(delta),
      shouldIgnore: (event) =>
        event.target instanceof Element && Boolean(event.target.closest('.mini-volume, .scrubber, .shorts-scrubber, [data-shorts-progress]')),
    })
  }, [docked, inDocumentPip, isShort, compact, Boolean(onStepShort)])

  const syncEmbedLiveAudio = useCallback((next: { volume: number, muted: boolean }) => {
    const live = embedRef.current?.liveControlRef?.current
    if (!live) return
    live.volume = next.volume
    live.muted = next.muted
  }, [])

  const syncEmbedLiveRate = useCallback((rate: number) => {
    const live = embedRef.current?.liveControlRef?.current
    if (live) live.playbackRate = rate
  }, [])

  const handleWheelVolume = useCallback((next: { volume: number, muted: boolean }) => {
    wake()
    if (videoRef.current) flash(next.muted ? 'mute' : 'volume', volumeText(videoRef.current))
  }, [wake, flash])

  // Re-run on videoElement or Document PiP transitions so MediaSession ownership is restored cleanly.
  useEffect(() => {
    if (isChromeless) return
    updateMediaSessionMetadata({ videoId, title, artist: channelName })
  }, [videoElement, inDocumentPip, videoId, title, channelName, isChromeless])

  useEffect(() => {
    if (!videoElement || isEmbed) return
    const unregister = registerPrimaryPlayer({ id: videoId, video: videoElement, docked: latest.current.docked })
    const onAudioChange = () => notifyPrimaryAudible(videoElement)
    videoElement.addEventListener('play', onAudioChange)
    videoElement.addEventListener('playing', onAudioChange)
    videoElement.addEventListener('volumechange', onAudioChange)
    return () => {
      videoElement.removeEventListener('play', onAudioChange)
      videoElement.removeEventListener('playing', onAudioChange)
      videoElement.removeEventListener('volumechange', onAudioChange)
      unregister()
    }
  }, [videoElement, videoId, isEmbed])

  useEffect(() => videoElement ? () => endLouder(videoElement) : undefined, [videoElement])

  useEffect(() => {
    if (!videoElement || isEmbed) return
    setPrimaryDocked(videoElement, docked)
  }, [videoElement, docked, isEmbed])

  useEffect(() => {
    if (!videoElement) return
    const controller = bindNativeTransitionResume({ video: videoElement, doc: document })
    nativeTransitionRef.current = controller
    return () => {
      if (nativeTransitionRef.current === controller) nativeTransitionRef.current = null
      controller.destroy()
    }
  }, [videoElement])

  const hasNext = Boolean(onNext)
  const hasPrevious = Boolean(onPrevious)
  useEffect(() => {
    if (!videoElement || isChromeless) return
    const target = {
      get paused () {
        return videoElement.paused
      },
      get currentTime () {
        return videoElement.currentTime
      },
      set currentTime (value: number) {
        videoElement.currentTime = value
      },
      get duration () {
        return videoElement.duration
      },
      get playbackRate () {
        return videoElement.playbackRate
      },
      get isLive () {
        return latest.current.isLive
      },
      play: () => videoElement.play(),
      pause: () => videoElement.pause(),
      fastSeek: typeof videoElement.fastSeek === 'function' ? (time: number) => videoElement.fastSeek(time) : undefined,
      seekRange: () => seekWindow(videoElement, latest.current.player),
    }
    const unbind = bindMediaSession(target, { onUserPress })
    const sync = () => syncMediaSessionState(target)
    const events = ['play', 'playing', 'pause', 'ratechange', 'seeked', 'durationchange', 'loadedmetadata'] as const
    for (const event of events) videoElement.addEventListener(event, sync)
    return () => {
      for (const event of events) videoElement.removeEventListener(event, sync)
      unbind()
    }
  }, [videoElement, inDocumentPip, onUserPress, isChromeless])

  // Must remain declared after bindMediaSession: Preact runs cleanups before effects in declaration order,
  // so track handlers update cleanly without tearing down metadata or playbackState when hasNext/hasPrevious flip.
  useEffect(() => {
    if (!videoElement || isChromeless) return
    setMediaSessionTrackHandlers({
      onPrevious: hasPrevious ? () => latest.current.onPrevious?.() : undefined,
      onNext: hasNext ? () => latest.current.onNext?.() : undefined,
    })
  }, [videoElement, inDocumentPip, hasNext, hasPrevious, isChromeless])

  useEffect(() => {
    if (!videoElement || isEmbed || isChromeless) {
      setLiveActivity(INACTIVE_LIVE_ACTIVITY_STATE)
      return
    }
    const handle = watchLiveActivity.bindVideo(videoElement, {
      videoId,
      title,
      channelName,
      channelId,
      channelAvatar,
      poster,
      isShort,
      isLive: isLive || Boolean(isLiveHint),
    }, { onStateChange: setLiveActivity })
    liveActivityHandleRef.current = handle
    return () => {
      if (liveActivityHandleRef.current === handle) liveActivityHandleRef.current = null
      handle.unbind()
      setLiveActivity(INACTIVE_LIVE_ACTIVITY_STATE)
    }
  }, [videoElement, isEmbed, isChromeless])

  useEffect(() => {
    if (!videoElement || isEmbed || isChromeless) return
    liveActivityHandleRef.current?.update({
      videoId,
      title,
      channelName,
      channelId,
      channelAvatar,
      poster,
      isShort,
      isLive: isLive || Boolean(isLiveHint),
    })
  }, [videoElement, isEmbed, isChromeless, videoId, title, channelName, channelId, channelAvatar, poster, isShort, isLive, isLiveHint])

  const disableKeyboard = Boolean(embed?.disableKeyboard)
  useEffect(() => {
    if (disableKeyboard) return
    const onKeyDown = (event: KeyboardEvent) => {
      const video = videoRef.current
      if (!video || event.defaultPrevented || isTypingTarget(event.target) || isEasterEggHeaderActive()) return
      // a modal sheet over the player, the docked Short's Share among them, keeps its keys
      if (
        (event.target as Element | null)?.closest?.('[role="dialog"][aria-modal="true"], [data-player-settings-sheet="true"], [data-player-repeat-sheet="true"]')
        || document.querySelector('[data-player-settings-sheet="true"], [data-player-repeat-sheet="true"]')
      ) return
      const actions = latest.current
      if (actions.shortcuts || actions.timesUp) return
      const key = event.key
      const handled = () => {
        event.preventDefault()
        wake()
      }
      // a live stream's keys seek through its DVR window, and Clip mode constrains seeks within `[start, end]`
      const effectiveClip = actions.clipSuspended ? undefined : actions.activeClip
      const range = seekWindow(video, actions.player, effectiveClip)
      if (event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && (key === 'ArrowLeft' || key === 'ArrowRight')) {
        const to = chapterStep(actions.chapterList, video.currentTime, key === 'ArrowRight' ? 1 : -1)
        if (to === undefined) return
        handled()
        video.currentTime = effectiveClip ? clampToWindow(range, to) : to
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return
      const seekBy = (delta: number) => {
        video.currentTime = clampToWindow(range, video.currentTime + delta)
        flash(delta < 0 ? 'back' : 'forward', String(Math.abs(delta)))
      }
      const stepVolume = (steps: number) => {
        const next = stepVideoVolume(video, steps)
        syncEmbedLiveAudio(next)
        if (!embedRef.current?.isolateSettings) updateSettings(next)
        flash(next.muted ? 'mute' : 'volume', volumeText(video))
      }
      const stepFrame = (direction: 1 | -1) => {
        const fps = actions.player?.getVariantTracks().find(track => track.active)?.frameRate || FALLBACK_FPS
        const raw = video.currentTime + direction / fps
        video.currentTime = effectiveClip
          ? clampToWindow(range, raw)
          : Math.max(0, Math.min(video.duration || 0, raw))
      }
      switch (key) {
        case ' ':
          if (isSpaceTarget(event.target)) return
          // falls through
        case 'k':
          handled()
          onUserPress(video.paused)
          if (video.paused) {
            void video.play().catch(() => {})
            flash('play')
          } else {
            video.pause()
            flash('pause')
          }
          return
        case 'ArrowLeft': handled(); seekBy(-SEEK_STEP); return
        case 'ArrowRight': handled(); seekBy(SEEK_STEP); return
        case 'j': handled(); seekBy(-JUMP_STEP); return
        case 'l': handled(); seekBy(JUMP_STEP); return
        case 'ArrowUp': handled(); stepVolume(1); return
        case 'ArrowDown': handled(); stepVolume(-1); return
        case 'm': {
          handled()
          const next = toggleVideoMute(video)
          syncEmbedLiveAudio(next)
          if (!embedRef.current?.isolateSettings) updateSettings(next)
          flash(next.muted ? 'mute' : 'volume')
          return
        }
        case 'c':
          handled()
          actions.toggleCaption()
          return
        case '+':
        case '=':
        case '-':
        case '_':
          // the numpad's + and - zoom a 360 video on youtube.com rather than size the captions
          if (event.code.startsWith('Numpad')) return
          handled()
          actions.resizeCaptions(key === '+' || key === '=' ? 1 : -1)
          return
        case '<':
        case '>': {
          handled()
          longPressRef.current.cancel({ restore: true })
          const maxRate = embedRef.current?.isolateSettings ? MAX_RATE : getSettings().maxPlaybackRate
          const rate = stepRate(video.playbackRate, key === '>' ? 1 : -1, maxRate)
          video.defaultPlaybackRate = rate
          video.playbackRate = rate
          syncEmbedLiveRate(rate)
          if (!embedRef.current?.isolateSettings) updateTabPlayback({ playbackRate: rate })
          flash('speed', `${rate}x`)
          return
        }
        case ',':
        case '.':
          if (!video.paused) return
          handled()
          stepFrame(key === '.' ? 1 : -1)
          return
        // youtube.com's miniplayer has no full screen or theater, and Escape closes it
        case 'f':
          if (actions.docked || actions.inDocumentPip || !actions.allowFullscreen) return
          handled()
          requestPlayerFullscreen(video)
          return
        case 't':
          if (actions.docked || actions.inDocumentPip || actions.isEmbed) return
          handled()
          actions.onTheater?.()
          return
        case 'Escape':
          if (!actions.docked || actions.inDocumentPip) return
          handled()
          closePlayer()
          return
        case 'i':
          if (actions.isEmbed || !actions.onMiniplayer) return
          handled()
          actions.onMiniplayer()
          return
        case '?':
          handled()
          setShortcuts(true)
          return
        case 'N':
          if (!event.shiftKey || !actions.onNext) return
          handled()
          actions.onNext()
          return
        case 'P':
          if (!event.shiftKey || !actions.onPrevious) return
          handled()
          actions.onPrevious()
          return
        case 'Home': handled(); video.currentTime = range.start; return
        case 'End': handled(); video.currentTime = range.end; return
        default:
          if (/^[0-9]$/.test(key) && range.end > range.start) {
            handled()
            video.currentTime = timeAtShare(range, Number(key) / 10)
          }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [disableKeyboard, wake, flash, onUserPress, syncEmbedLiveAudio, syncEmbedLiveRate])

  const video = videoElement
  const showSpinner = !status && !refusal && (loading || (Boolean(player) && (state.buffering || state.seeking)))
  const lineGone = useLineGone(showSpinner && (loading ? !startedSlowly() : !state.paused))
  const hasPicture = hasFrame && !soundOnly && !startsOnPress
  const posterUrl = !hasPicture && !status && (!refusal || coming) && (keptThumbnail || posterTier !== 'none')
    ? keptThumbnail ?? poster ?? `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/${posterTier === 'maxres' ? 'maxresdefault' : 'hqdefault'}.jpg`
    : undefined
  const { fullPageBackdrop, seamlessSurface } = useWatchAmbientSurface({
    ambientMode: ambientMode !== false,
    docked,
    inDocumentPip,
    fullscreen: frame?.fullscreen ?? false,
    hasFrame: hasPicture,
    blocked: Boolean(status || refusal),
  })
  const time = state.currentTime
  const compactBar = compactDock && liveBarState({ ...state, isLive })
  const progress = compactBar?.pinnedFull ? 100
    : compactBar && compactBar.duration > 0 ? 100 * compactBar.position / compactBar.duration : undefined
  const undoable = skipped !== undefined && skipped.parts.some(part => segments.includes(part))
    && time > skipped.to - CLOCK_SLACK && time < skipped.to + SPONSOR_NOTICE
  // Undo can overlap a short prompt immediately following an automatic skip.
  const upcoming = offeredSegment(segments, time, excused.current, sponsorRules, undoable ? 0 : SPONSOR_NOTICE)
  const skipLabel = upcoming && `Skip ${SEGMENT_CATEGORIES[upcoming.category ?? 'sponsor'].name.toLowerCase()}`

  const playerClasses = [
    !active && !state.paused && !menu && !grid ? 'idle' : undefined,
    !nativeView ? 'custom-captions' : undefined,
  ].filter(Boolean).join(' ') || undefined

  const linkElsewhere = () => linkHere(videoId, isShort, { list, clip: activeClip, t: videoRef.current?.currentTime || resumeAt.current })

  const runTogglePlay = (showBezel: boolean) => {
    const current = videoRef.current
    if (!current) return
    onUserPress(current.paused)
    if (current.paused) {
      void current.play().catch(() => {})
      if (showBezel) flash('play')
    } else {
      current.pause()
      if (showBezel) flash('pause')
    }
  }
  const togglePlay = () => runTogglePlay(true)
  const compactToggleRef = useRef<() => void>(() => {})
  compactToggleRef.current = () => runTogglePlay(false)
  useEffect(() => {
    if (!togglePlayRef) return
    const trigger = () => compactToggleRef.current()
    togglePlayRef.current = trigger
    return () => {
      if (togglePlayRef.current === trigger) togglePlayRef.current = undefined
    }
  }, [togglePlayRef])
  const captionToggleRef = useRef<() => void>(() => {})
  captionToggleRef.current = toggleCaption
  useEffect(() => {
    if (!toggleCaptionRef) return
    const trigger = () => captionToggleRef.current()
    toggleCaptionRef.current = trigger
    return () => {
      if (toggleCaptionRef.current === trigger) toggleCaptionRef.current = undefined
    }
  }, [toggleCaptionRef])
  const seekWindowByRef = useRef<(delta: number, shown?: number) => void>(() => {})
  seekWindowByRef.current = (delta: number, shown = Math.abs(delta)) => {
    const current = videoRef.current
    if (!current) return
    const effectiveClip = latest.current.clipSuspended ? undefined : latest.current.activeClip
    const range = seekWindow(current, latest.current.player, effectiveClip)
    current.currentTime = clampToWindow(range, current.currentTime + delta)
    flash(delta < 0 ? 'back' : 'forward', String(shown))
  }
  useEffect(() => {
    if (!seekByRef) return
    const trigger = (delta: number) => seekWindowByRef.current(delta)
    seekByRef.current = trigger
    return () => {
      if (seekByRef.current === trigger) seekByRef.current = undefined
    }
  }, [seekByRef])
  const latestTouchAt = () => Math.max(lastTouchAtRef.current, lastTouchEndAtRef.current)
  const onSurfaceClick = (event: MouseEvent) => {
    const eventPointerType = 'pointerType' in event && typeof event.pointerType === 'string' ? event.pointerType : ''
    const pointerType = resolveSurfacePointerType({
      touchGesture: touchGestureRef.current,
      lastTouchTimestampMs: latestTouchAt(),
      eventPointerType,
      lastPointerType: lastPointerTypeRef.current,
    })
    touchGestureRef.current = false
    lastPointerTypeRef.current = ''
    if (longPress.consumeSuppressedClick()) return
    if (docked && !compact && isTouchPointer(pointerType)) {
      if (menuAtPress.current) return
      if (!touchMiniAtPressRef.current) revealTouchMiniControls()
      else hideTouchMiniControls()
      return
    }
    if (isTouchPointer(pointerType) && !docked && !compact) {
      // youtube.com's double tap: the first tap shows or hides the controls as any tap does, the second on the
      // same half seeks 10 s that way, and every further tap adds 10 s, shown as the run's total
      const box = surfaceRef.current?.getBoundingClientRect()
      const { run, seek } = menuAtPress.current
        ? { run: undefined, seek: undefined }
        : nextTap(doubleTapRef.current, {
          at: Date.now(),
          side: tapSide(event.clientX - (box?.left ?? 0), box?.width ?? 0),
          active: activeAtPressRef.current,
        })
      doubleTapRef.current = run
      if (run && seek) {
        seekWindowByRef.current(seek.delta, seek.total)
        // the controls go back to how they were before the first tap, and stay while paused or in settings
        if (run.activeBefore || videoRef.current?.paused || settingsOpen) wake()
        else hideControls()
        return
      }
    }
    // a click that closes a menu only closes it, as on youtube.com, and so does a double click, which opens full screen
    closedByClick.current = menuAtPress.current || (event.detail > 1 && closedByClick.current)
    const action = decideSurfaceClick({
      pointerType,
      activeAtPress: activeAtPressRef.current,
      paused: Boolean(videoRef.current?.paused),
      settingsOpen,
      menuAtPress: closedByClick.current,
    })
    if (action === 'ignore') return
    if (action === 'show-controls') {
      wake()
      return
    }
    if (action === 'hide-controls') {
      hideControls()
      return
    }
    togglePlay()
  }
  const onSurfaceDoubleClick = docked || isChromeless || embed?.allowFullscreen === false ? undefined : () => {
    if (isRecentTouch(latestTouchAt(), Date.now())) return
    requestPlayerFullscreen(videoRef.current)
  }

  return (
    <div
      ref={surfaceRef}
      css={[playerStyle, nativeCueStyle(cueStyle)]}
      data-player-surface
      data-ambient-seamless={seamlessSurface ? 'true' : undefined}
      data-embed-bg={embed?.background}
      data-embed-fit={embed?.fit}
      data-embed-color={embed?.accentColor}
      data-embed-chromeless={isChromeless ? 'true' : undefined}
      className={playerClasses}
      onTouchStart={isChromeless
        ? undefined
        : (event: TouchEvent) => {
          noteOpenAtPress()
          touchGestureRef.current = true
          lastPointerTypeRef.current = 'touch'
          lastTouchAtRef.current = Date.now()
          activeAtPressRef.current = active
          touchMiniAtPressRef.current = touchMiniControls
          if (docked && !compact && event.target instanceof Element && event.target.closest('[data-miniplayer-controls], [data-miniplayer-corners], [data-shorts-progress]')) {
            revealTouchMiniControls()
          }
        }}
      onTouchEnd={isChromeless
        ? undefined
        : () => {
          lastTouchEndAtRef.current = Date.now()
        }}
      onTouchCancel={isChromeless
        ? undefined
        : () => {
          lastTouchEndAtRef.current = Date.now()
          touchGestureRef.current = false
        }}
      onPointerMove={isChromeless
        ? undefined
        : (event: PointerEvent) => {
          if (shouldIgnoreHoverPointer(event.pointerType)) return
          if (!isExplicitNonTouchPointer(event.pointerType) && (touchGestureRef.current || isRecentTouch(latestTouchAt(), Date.now()))) return
          touchGestureRef.current = false
          hideTouchMiniControls()
          wake()
        }}
      onPointerLeave={isChromeless
        ? undefined
        : (event: PointerEvent) => {
          if (shouldIgnoreHoverPointer(event.pointerType)) return
          if (!isExplicitNonTouchPointer(event.pointerType) && (touchGestureRef.current || isRecentTouch(latestTouchAt(), Date.now()))) return
          hideTouchMiniControls()
          setActive(false)
        }}
      onPointerUp={isChromeless
        ? undefined
        : (event: PointerEvent) => {
          if (isTouchPointer(event.pointerType)) lastTouchEndAtRef.current = Date.now()
        }}
      onPointerCancel={isChromeless
        ? undefined
        : (event: PointerEvent) => {
          if (touchGestureRef.current || isTouchPointer(event.pointerType)) {
            lastTouchEndAtRef.current = Date.now()
          }
          touchGestureRef.current = false
          lastPointerTypeRef.current = ''
        }}
      onPointerDown={isChromeless
        ? undefined
        : (event: PointerEvent) => {
          longPress.onPointerDown(event)
          const now = Date.now()
          const touchPointer = isTouchPointer(event.pointerType)
            || (!isExplicitNonTouchPointer(event.pointerType) && isRecentTouch(latestTouchAt(), now))
          if (!touchPointer) {
            touchGestureRef.current = false
            if (isExplicitNonTouchPointer(event.pointerType)) {
              lastTouchAtRef.current = 0
              lastTouchEndAtRef.current = 0
            }
            noteOpenAtPress()
            lastPointerTypeRef.current = event.pointerType
            activeAtPressRef.current = active
            touchMiniAtPressRef.current = touchMiniControls
            return
          }
          if (!touchGestureRef.current) {
            noteOpenAtPress()
            activeAtPressRef.current = active
            touchMiniAtPressRef.current = touchMiniControls
          }
          touchGestureRef.current = true
          lastPointerTypeRef.current = 'touch'
          lastTouchAtRef.current = now
          if (docked && !compact && event.target instanceof Element && event.target.closest('[data-miniplayer-controls], [data-miniplayer-corners], [data-shorts-progress]')) {
            revealTouchMiniControls()
          } else if (
            active
            && !(event.target instanceof HTMLVideoElement)
            && !(event.target instanceof Element && event.target.closest('[data-caption-window]'))
          ) {
            wake()
          }
        }}
      onFocusCapture={isChromeless ? undefined : wake}
      onKeyDownCapture={isChromeless ? undefined : wake}
      onContextMenu={isChromeless ? undefined : onContextMenu}
    >
      {!isChromeless
        ? (
          <AmbientBars
            video={video}
            enabled={ambientMode !== false}
            fullscreen={frame?.fullscreen ?? false}
            docked={docked || inDocumentPip}
            hasFrame={hasPicture}
            blocked={Boolean(status || refusal)}
            fullPage={fullPageBackdrop}
          />
        )
        : undefined}
      <PlaybackVideo key={attempt} videos={videoPool}>
        <video
          ref={bindVideo}
          poster={hasFrame ? undefined : CLEAR_POSTER}
          playsInline={embed?.playsInline ?? true}
          preload='auto'
          loop={useNativeLoop}
          disablePictureInPicture={isChromeless || embed?.allowPip === false}
          disableRemotePlayback={isChromeless || embed?.allowPip === false}
          onLoadedMetadata={(event: TargetedEvent<HTMLVideoElement>) => showFirstFrame(event.currentTarget)}
          onLoadedData={() => setHasFrame(true)}
          onPlaying={() => {
            setHasFrame(true)
            setStartsOnPress(false)
          }}
          onClick={isChromeless ? undefined : onSurfaceClick}
          onDblClick={onSurfaceDoubleClick}
        />
      </PlaybackVideo>
      {!isChromeless && posterUrl
        ? (
          <img
            className='poster'
            src={posterUrl}
            alt=''
            aria-hidden='true'
            referrerpolicy='no-referrer'
            onLoad={(event: TargetedEvent<HTMLImageElement>) => {
              // youtube serves a 120x90 gray placeholder when maxresdefault does not exist
              if (posterTier === 'maxres' && event.currentTarget.naturalWidth <= 120) setPosterTier('hq')
            }}
            onError={() => setPosterTier(tier => tier === 'maxres' ? 'hq' : 'none')}
          />
        )
        : undefined}
      {/* native picture in picture shows the video alone, and a document one moves the player to another window */}
      {!isChromeless && video
        ? (
          <FrameGenOverlay
            video={video}
            videoKey={`${videoId}:${attempt}`}
            enabled={frameGeneration && !nativeView && !inDocumentPip && !status && !refusal}
            fps={state.videoFps}
            playbackRate={state.playbackRate}
            controlsVisible={(active || state.paused || settingsOpen) && !grid && !docked && !compact}
          />
        )
        : undefined}
      {!isChromeless && showSpinner ? <div className='spinner' /> : undefined}
      {isChromeless ? undefined : <NoConnection gone={lineGone} />}
      {video && !nativeView && !status && !refusal && (!isChromeless || caption !== undefined)
        ? (
          <CaptionOverlay
            video={video}
            cueStyle={cueStyle}
            baseSize={captionBaseSize}
            controlsVisible={isChromeless ? false : (active || state.paused || settingsOpen) && !grid}
            docked={docked || inDocumentPip}
            draggable={!isChromeless}
            persist={!isolateSettings}
            sample={isChromeless ? undefined : sample}
            onDragStart={isChromeless ? undefined : wake}
            onClick={isChromeless ? undefined : onSurfaceClick}
            onDblClick={onSurfaceDoubleClick}
          />
        )
        : undefined}
      {!isChromeless && video && !nativeView && !status && !refusal
        ? (
          <TimedCommentsOverlay
            video={video}
            videoId={videoId}
            duration={state.duration}
            enabled={timedComments}
            isLive={isLive}
            docked={docked || inDocumentPip}
            commentsHidden={commentsHidden}
          />
        )
        : undefined}
      {!isChromeless && longPress.boosted ? <SpeedBoostPill /> : undefined}
      {!isChromeless && bezel && !compact ? <Bezel key={bezel.id} cue={bezel} /> : undefined}
      {compactDock && progress !== undefined && !status && !refusal
        ? createPortal(
          <div className='compact-progress' role='progressbar' aria-label='Playback progress' aria-valuenow={Math.round(progress)}>
            <span style={{ width: `${progress}%` }} />
          </div>,
          compactDock,
        )
        : undefined}
      {!isChromeless && status && compact
        ? <div className='playback-status'><AlertCircle size={20} role='img' aria-label={status} /></div>
        : undefined}
      {!isChromeless && status && !compact
        ? (
          <div className='playback-status'>
            {status}
            {status === ENDS_EARLY
              ? <Elsewhere link={linkElsewhere} className='playback-retry' />
              : (
                <button
                  type='button'
                  className='playback-retry'
                  title='Retry'
                  onClick={() => {
                    restarts.reset()
                    setFromDevice(Boolean(kept))
                    setAttempt((value) => value + 1)
                  }}
                >
                  Retry
                </button>
              )}
          </div>
        )
        : undefined}
      {!isChromeless && refusal
        ? (
          <RefusalScreen
            refusal={refusal}
            videoId={videoId}
            offer={offer}
            onSignIn={isEmbed ? undefined : signIn}
            extension={isEmbed ? undefined : <GetExtension className='refusal-action extension' onInstalled={() => setAttempt((value) => value + 1)} />}
          />
        )
        : undefined}
      {!isChromeless && canEndEarly && !docked && !inDocumentPip && !status && !refusal
        ? <EndsEarly link={linkElsewhere} className={autoMuted ? 'below' : undefined} />
        : undefined}
      {!isChromeless && video && autoMuted && !docked && !inDocumentPip && !status && !refusal
        ? <AudioPermissionPrompt video={video} onDismiss={dismissAutoMuted} persist={!isolateSettings} />
        : undefined}
      {!isChromeless && startsOnPress && state.paused && !compact && !status && !refusal
        ? (
          <button type='button' className='first-play' aria-label='Play' onClick={togglePlay}>
            <Play size={26} fill='currentColor' strokeWidth={0} aria-hidden='true' />
          </button>
        )
        : undefined}
      {!isChromeless && video && player && !status && !refusal && annotationsEnabled && endScreen.length > 0
        ? (
          <EndScreenElements
            elements={endScreen}
            video={video}
            time={time}
            ended={state.ended}
            docked={docked || inDocumentPip}
            underCards={teasers.length > 0 || hasSongNote}
            onOpen={upNext?.onOpen}
          />
        )
        : undefined}
      {!isChromeless && video && player && !status && !refusal && !docked && !inDocumentPip && annotationsEnabled && teasers.length > 0
        ? (
          <InfoCards
            teasers={teasers}
            avatar={cardsAvatar}
            time={time}
            shown={(active || state.paused) && !grid}
            ended={state.ended}
            onOpen={openCards}
          />
        )
        : undefined}
      {hasSongNote && video && player && !status && !refusal && !docked && !inDocumentPip
        ? <SongNote key={videoId} video={video} placement='video' shown={(active || state.paused) && !grid && !state.ended} onOpenChange={setSongOpen} />
        : undefined}
      {!isChromeless && upNext && ending === 'countdown' && upNext.pick
        ? <UpNextCountdown target={upNext.pick} onOpen={upNext.onOpen} onCancel={() => setCancelled(true)} />
        : !isChromeless && upNext && ending === 'suggestions' && upNext.suggestions.length > 0
          ? <EndScreen videos={upNext.suggestions} onOpen={upNext.onOpen} />
          : undefined}
      {!isChromeless && isShort && ((docked && !compact) || inDocumentPip)
        ? (
          <MiniplayerControls
            video={video && !status && !refusal ? video : undefined}
            videoId={videoId}
            state={state}
            isLive={isLive}
            lengthSeconds={lengthSeconds}
            revealed={touchMiniControls}
            isShort
            shortsAutoplay={upNext?.autoplay}
            onShortsAutoplay={upNext?.onAutoplay}
            hasPreviousShort={Boolean(upNext?.onPrevious)}
            hasNextShort={Boolean(upNext?.onNext)}
            onPreviousShort={upNext?.onPrevious}
            onNextShort={upNext?.onNext}
            hasCaptions={captionTracks.length > 0}
            captionEnabled={Boolean(caption)}
            onToggleCaption={toggleCaption}
            canDocumentPip={canDocumentPip}
            inDocumentPip={inDocumentPip}
            onToggleDocumentPip={onToggleDocumentPip}
            onExpand={onMiniplayer}
            onUserPause={markExplicitPause}
            onVolumeChange={handleWheelVolume}
          />
        )
        : !isChromeless && !isShort && ((docked && !compact) || inDocumentPip)
          ? (
            <MiniplayerCorners
              visible={(active || state.paused || settingsOpen || touchMiniControls) && !grid}
              revealed={touchMiniControls}
              onExpand={onMiniplayer}
            />
          )
          : undefined}
      {!isChromeless && video && !status && !refusal
        ? (
          <>
            {!isEmbed
              ? <PartyPlayback video={video} videoId={videoId} isLive={isLive} startsOnPress={startsOnPress} onUserPause={markExplicitPause} />
              : undefined}
            {(isShort && ((docked && !compact) || inDocumentPip)) || (embed && !embed.showControls)
              ? undefined
              : (
                <PlayerControls
                  video={video}
                  player={player}
                  state={state}
                  heights={heights}
                  qualityOptions={qualityOptions}
                  playingHdr={state.videoTrackId ? hdrTrackIds.has(state.videoTrackId) : undefined}
                  storyboards={storyboards}
                  lengthSeconds={lengthSeconds}
                  quality={quality}
                  onQuality={applyQuality}
                  soundOnly={soundOnly}
                  onSoundOnly={isolateSettings ? undefined : () => updateTabPlayback({ quality: 'sound' })}
                  kept={kept && { quality: kept.quality, plays: fromDevice }}
                  onKept={() => {
                    if (isSoundOnly()) clearTabPlaybackFields({ quality: true })
                    setFromDevice(true)
                  }}
                  audioTracks={audioTracks}
                  audioTrackId={audioTrackId}
                  onAudioTrack={applyAudioTrack}
                  audioLayouts={audioLayout?.layouts}
                  audioChannelCount={audioLayout?.channels}
                  onAudioChannelCount={applyAudioChannels}
                  hasDrc={hasDrc}
                  stableVolume={stableVolume}
                  onStableVolume={applyStableVolume}
                  ambientMode={ambientMode}
                  onAmbientMode={onAmbientMode}
                  annotations={annotationsEnabled}
                  onAnnotations={onAnnotations}
                  timedComments={timedComments}
                  onTimedComments={onTimedComments}
                  captionTracks={captionTracks}
                  translationLanguages={translationLanguages}
                  caption={caption}
                  onCaption={applyCaption}
                  onToggleCaption={toggleCaption}
                  theater={theater}
                  onTheater={() => onTheater?.()}
                  onPrevious={(isEmbed || (docked && !compact) || inDocumentPip) ? onPrevious : undefined}
                  onNext={onNext}
                  autoplay={isEmbed ? undefined : upNext?.autoplay}
                  onAutoplay={isEmbed ? undefined : upNext?.onAutoplay}
                  isLive={isLive}
                  chapters={chapters}
                  heatmap={heatmap}
                  onChapters={() => setPanel('chapters')}
                  segments={segments}
                  repeat={isLive || clipActive ? undefined : repeat}
                  onRepeat={isLive || clipActive ? undefined : applyRepeat}
                  sleepTimer={sleepTimerEnabled ? sleepTimer : undefined}
                  sleepMenu={sleepMenu}
                  docked={docked}
                  miniplayer={docked && !compact && !inDocumentPip}
                  inDocumentPip={inDocumentPip}
                  canDocumentPip={canDocumentPip}
                  onToggleDocumentPip={onToggleDocumentPip}
                  allowFullscreen={embed?.allowFullscreen}
                  allowPip={embed?.allowPip}
                  allowTheater={!isEmbed}
                  onMiniplayer={isEmbed || docked || inDocumentPip || getFullscreenElement() ? undefined : onMiniplayer}
                  persist={!isolateSettings}
                  watchHref={embed?.watchHref}
                  clip={clipSuspended ? undefined : activeClip}
                  onFilmstripChange={setFilmstripOpen}
                  visible={(active || state.paused || touchMiniControls) && !grid}
                  onMenu={setSettingsOpen}
                  onUserPress={onUserPress}
                  onWheelVolumeChange={handleWheelVolume}
                  onVolumeChange={syncEmbedLiveAudio}
                  onPlaybackRateChange={syncEmbedLiveRate}
                  liveActivity={isEmbed ? undefined : liveActivity}
                />
              )}
          </>
        )
        : undefined}
      {!isChromeless && video && !status && !refusal && !docked && !inDocumentPip && !grid && !filmstripOpen && displayClip
        ? (
          <div
            className={(active || state.paused || settingsOpen) ? 'clip-bar raised' : 'clip-bar'}
            data-clip-bar='true'
            role='region'
            aria-label='Clip playback'
            onPointerDown={(event: PointerEvent) => event.stopPropagation()}
            onClick={(event: MouseEvent) => event.stopPropagation()}
          >
            <ClipLabel clip={displayClip} />
            <button
              type='button'
              className='clip-exit'
              title='Watch full video'
              onClick={() => onExitClip?.()}
            >
              Watch full video
            </button>
          </div>
        )
        : undefined}
      {!isChromeless && video && player && !status && !refusal && !activeClip && (undoable || upcoming) && (
        <div className='segment-actions'>
          {undoable && <button type='button' className='sponsor-skip' title='Undo skip' onClick={undo}>Undo</button>}
          {upcoming && (
            <button
              type='button'
              className='sponsor-skip'
              title={skipLabel}
              onClick={() => skip(video, skipTarget(segments, upcoming.end, excused.current, sponsorRules) ?? upcoming.end)}
            >
              {skipLabel}
            </button>
          )}
        </div>
      )}
      {!isChromeless && frame?.fullscreen && frame.view
        ? <frame.view.FullscreenView shown={active || state.paused || settingsOpen} settings={settingsOpen} />
        : !isChromeless && !docked && !inDocumentPip && frame?.fullscreenTheater && frame.view
          ? <frame.view.FullscreenActions shown={active || state.paused || settingsOpen} settings={settingsOpen} />
          : undefined}
      {!isChromeless && video && statsOpen
        ? (
          <StatsForNerds
            video={video}
            videoId={videoId}
            shakaPlayer={player}
            isLive={isLive}
            onClose={() => setStatsOpen(false)}
          />
        )
        : undefined}
      {!isChromeless && video && menu
        ? (
          <PlayerMenu
            at={() => {
              const box = video.closest('[data-player-root]')!.getBoundingClientRect()
              return { x: box.left + menu.x, y: box.top + menu.y }
            }}
            onClose={closeMenu}
            video={video}
            videoId={videoId}
            list={list}
            title={title}
            loop={repeatActive}
            onLoop={() => applyRepeat(repeatActive ? { mode: 'off' } : { mode: 'simple' })}
            onMiniplayer={isEmbed || docked || inDocumentPip || getFullscreenElement() ? undefined : onMiniplayer}
            onStats={() => setStatsOpen(open => !open)}
            onCopied={flash}
          />
        )
        : undefined}
      {!isChromeless && shortcuts ? <ShortcutsDialog onClose={closeShortcuts} /> : undefined}
      {!isChromeless && sleepTimerEnabled && timesUp
        ? (
          <Dialog title={'Time\'s up'} onClose={closeTimesUp} onEscape={escapeTimesUp} closeButton={false}>
            <div css={timesUpStyle}>
              <button type='button' className='add-time' title='Add time' onClick={addTime}>Add time</button>
              <button type='button' className='done' title='Close' onClick={closeTimesUp}>Close</button>
            </div>
          </Dialog>
        )
        : undefined}
    </div>
  )
}

export default VideoPlayer
