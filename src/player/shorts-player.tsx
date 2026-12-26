import type { TargetedEvent, TargetedMouseEvent, TargetedPointerEvent } from 'preact'

import type { LiveActivityBindingHandle, LiveActivityBroadcastState } from '../social/live-activity'
import type { AudioTrack, CaptionPick, CaptionTrack, TranslationLanguage } from '../frame/protocol'
import type { ShortsMediaState, ShortsMenuActions } from './shorts-menu'
// must stay type-only: a value import puts the on-demand shaka chunk back in the entry
import type { startShakaPlayback } from './shaka'

import { borrowPress, setMuted as setMediaMuted } from '@banou/ponyfill/media-element'
import { css } from '@emotion/react'
import { Captions, CaptionsOff, Maximize, Minimize, MoreVertical, Pause, PictureInPicture2, Play, Radio, Volume1, Volume2, VolumeX } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'

import { clearOfCamera } from '../components/ui/clear-of-camera'
import { showToast } from '../components/ui/toast'
import { startEngine } from '../engine/client'
import { fknIsSilent, lineIsToBlame } from '../engine/line'
import { startedSlowly } from '../engine/slow-start'
import { captionControlCopy, captionToTurnOn, detectVideoLanguage, startingCaption } from '../frame/captions'
import { cannotStart, FKN_SILENT, NOT_IN_FTUBE, playbackRefusal, UNPLAYABLE, YOUTUBE_REFUSES } from '../frame/protocol'
import { getSettings, holdVideoSettings, subscribeSettings, updateSettings, useSetting } from '../settings'
import { useChannelSpeed } from './channel-speed'
import { getEffectivePlaybackRate, subscribeTabPlayback, updateTabPlayback } from './tab-playback'
import { AmbientBars } from './ambient-glow'
import { AudioPermissionPrompt } from './audio-prompt'
import { captionBase, CaptionOverlay, drawsOwnCaptions, nativeCueStyle } from './caption-overlay'
import { captionDeclarations } from './caption-style'
import { CLEAR_POSTER, showFirstFrame } from './clear-poster'
import { Elsewhere, ENDS_EARLY, EndsEarly, endsEarly, linkHere } from './ends-early'
import { isTypingTarget } from './controls'
import { getFullscreenElement, isVideoFullscreen, subscribeFullscreen, togglePlayerFullscreen } from './fullscreen'
import { GetExtension } from './get-extension'
import { bindMediaSession, setMediaSessionTrackHandlers, syncMediaSessionState, updateMediaSessionMetadata } from './media-session'
import { NoConnection, useLineGone } from './no-connection'
import { isPipSupported, isVideoInPip, subscribeVideoPip, toggleVideoPip } from './pip'
import { warmShaka } from './prefetch'
import { toRate } from './rates'
import { createRestartBudget, isStreamRefusal } from './restart'
import { ShortsScrubber } from './shorts-scrubber'
import { keepVoice, planPlayerSettingsSync } from './settings-sync'
import { ShortsOptionsMenu } from './shorts-menu'
import { canListen } from './song'
import { SongNote } from './song-note'
import { SpeedBoostPill, useLongPressSpeed } from './speed-boost'
import { bindSmoothPlaybackLoop } from './smooth-progress'
import { bindWheelVolume } from './volume'
import { INACTIVE_LIVE_ACTIVITY_STATE, liveActivityBroadcastLabel, watchLiveActivity } from '../social/live-activity'

const sliderBelow = `
  .volume-slider {
    position: absolute;
    top: 100%;
    left: 0;
    border-radius: 2rem;
    background: rgba(0, 0, 0, 0.78);
    pointer-events: none;
  }

  .volume-pill:is(:hover, :focus-within) .volume-slider {
    width: 10.8rem;
    margin: 0;
    padding-inline: 1.4rem;
    pointer-events: auto;
  }
`

const playerStyle = css`
  container: short-player / size;
  position: relative;
  width: 100%;
  height: 100%;
  border-radius: 12px;
  overflow: hidden;
  background: #000;
  color-scheme: dark;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;

  &:fullscreen {
    ${clearOfCamera}
    border-radius: 0;

    .scrubber {
      background: linear-gradient(to top, rgba(0, 0, 0, 0.45), transparent);
    }

    .caption-layer { bottom: 2.4rem; }
  }

  video,
  .poster {
    position: relative;
    display: block;
    width: 100%;
    height: 100%;
    /* The box is 9:16 and so is a well-formed short, so this is a no-op for the
       common case. It matters for the shorts that are not: plenty are uploaded
       1:1 or 16:9, and covering would crop their edges away rather than
       letting them letterbox. */
    object-fit: contain;
    /* The box is seldom a whole number of pixels wide, and its black showed as a line beside the picture on a light page. */
    scale: 1.01;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }

  /* over the names and the seek bar at the foot */
  .caption-layer { bottom: var(--caption-lift, 13.6rem); }

  .poster {
    position: absolute;
    inset: 0;
  }

  .spinner {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 3.6rem;
    height: 3.6rem;
    margin: -1.8rem 0 0 -1.8rem;
    border: 0.3rem solid rgba(255, 255, 255, 0.25);
    border-top-color: #ffffff;
    border-radius: 50%;
    animation: shorts-spin 0.8s linear infinite;
    pointer-events: none;
  }

  @keyframes shorts-spin {
    to {
      transform: rotate(360deg);
    }
  }

  /* In the middle like the spinner, since the title overlay owns the bottom edge, and on a phone the buttons the right one. */
  .status {
    position: absolute;
    inset: 50% min(6rem, 20%) auto;
    transform: translateY(-50%);
    display: grid;
    justify-items: center;
    gap: 1.2rem;
    color: var(--text-on-media);
    font: 500 1.3rem/1.4 system-ui, sans-serif;
    text-shadow: 0 1px 4px #000;
    text-align: center;
    text-wrap: balance;
  }

  .retry {
    display: flex;
    align-items: center;
    height: 3.6rem;
    padding: 0 1.6rem;
    border: none;
    border-radius: 1.8rem;
    background: #ffffff;
    color: #0f0f0f;
    font: inherit;
    text-decoration: none;
    text-shadow: none;
    cursor: pointer;
  }

  .retry.extension {
    background: rgba(255, 255, 255, 0.15);
    color: #ffffff;
  }

  .retry:focus-visible {
    outline: 2px solid #ffffff;
    outline-offset: 2px;
  }

  .paused-glyph {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    pointer-events: none;
  }

  .paused-glyph .badge {
    display: grid;
    place-items: center;
    width: 6.4rem;
    height: 6.4rem;
    border-radius: 50%;
    background: rgba(0, 0, 0, 0.55);
    color: #fff;
  }

  /* The portrait stage narrows with window height even on wide displays. */
  .top-bar {
    --button: clamp(3.6rem, 10.3cqw, 4.8rem);
    --gap: clamp(0.4rem, 1.5cqw, 0.8rem);
    position: absolute;
    inset: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--gap);
    padding: clamp(0.6rem, 2.5cqw, 1.2rem);
    background: linear-gradient(rgba(0, 0, 0, 0.48), transparent);
    pointer-events: none;
    z-index: 2;
  }

  .top-group {
    display: flex;
    align-items: center;
    gap: var(--gap);
    pointer-events: auto;
  }

  .top-group:first-of-type, .volume-pill, .volume-slider { min-width: 0; }
  .top-group:last-of-type { flex: none; }

  .control-btn {
    display: grid;
    place-items: center;
    flex: none;
    width: var(--button);
    height: var(--button);
    padding: 0;
    border: none;
    border-radius: 50%;
    background: rgba(0, 0, 0, 0.55);
    color: var(--text-on-media, #fff);
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .control-btn:hover {
    background: rgba(0, 0, 0, 0.78);
  }

  .control-btn.live-activity-broadcasting {
    cursor: default;
  }

  .control-btn.live-activity-broadcasting:hover {
    background: rgba(0, 0, 0, 0.55);
  }

  .control-btn.captions-on {
    background: rgba(255, 255, 255, 0.92);
    color: #0f0f0f;
  }

  .control-btn.captions-on:hover {
    background: #fff;
  }

  .volume-pill {
    position: relative;
    display: flex;
    align-items: center;
    height: var(--button);
    border-radius: 2.4rem;
    background: rgba(0, 0, 0, 0.55);
    transition: background 0.15s ease;
  }

  .volume-pill:hover,
  .volume-pill:focus-within {
    background: rgba(0, 0, 0, 0.78);
  }

  .volume-pill .control-btn {
    background: transparent;
  }

  .volume-pill .control-btn:hover {
    background: transparent;
  }

  .volume-slider {
    width: 0;
    height: var(--button);
    margin: 0;
    padding: 0;
    opacity: 0;
    appearance: none;
    background: transparent;
    cursor: pointer;
    transition: width 0.18s cubic-bezier(0, 0, 0.2, 1), opacity 0.15s ease, margin-right 0.18s cubic-bezier(0, 0, 0.2, 1);
  }

  .volume-pill:hover .volume-slider,
  .volume-pill:focus-within .volume-slider {
    width: min(17cqw, 7.2rem);
    opacity: 1;
    margin-right: min(3cqw, 1.4rem);
  }

  @container short-player (max-width: 34rem) {
    .top-bar { --button: clamp(3rem, 13cqw, 4rem); }
    .top-bar:has([data-song-note]) { --button: clamp(2.6rem, 11cqw, 4rem); }
    .control-btn svg { max-width: 56%; height: auto; }
  }

  /* If the buttons fit but the range would be too short, open it directly below its trigger. */
  @container short-player (23rem < width <= 34rem) { ${sliderBelow} }
  @container short-player (34rem < width <= 38rem) { .top-bar:has([data-song-note]) { ${sliderBelow} } }

  @container short-player (max-width: 23rem) {
    .top-bar { display: grid; grid-template-columns: minmax(0, 1fr); }
    .top-group:last-of-type { justify-content: flex-end; flex-wrap: wrap; }
    .volume-pill:is(:hover, :focus-within) .volume-slider { width: min(7.2rem, 34cqw); }
  }

  .volume-slider::-webkit-slider-runnable-track {
    height: 0.2rem;
    border-radius: 0.1rem;
    background: linear-gradient(to right, #ffffff var(--fill), rgba(255, 255, 255, 0.25) var(--fill));
  }

  .volume-slider::-webkit-slider-thumb {
    appearance: none;
    width: 1.2rem;
    height: 1.2rem;
    margin-top: -0.5rem;
    border: none;
    border-radius: 50%;
    background: #fff;
  }

  .volume-slider::-moz-range-track {
    height: 0.2rem;
    border: none;
    border-radius: 0.1rem;
    background: rgba(255, 255, 255, 0.25);
  }

  .volume-slider::-moz-range-progress {
    height: 0.2rem;
    border-radius: 0.1rem;
    background: #fff;
  }

  .volume-slider::-moz-range-thumb {
    width: 1.2rem;
    height: 1.2rem;
    border: none;
    border-radius: 50%;
    background: #fff;
  }

  .volume-slider:focus-visible {
    outline: none;
  }

  .volume-slider:focus-visible::-webkit-slider-thumb {
    box-shadow: 0 0 0 0.2rem rgba(255, 255, 255, 0.45);
  }

  .volume-slider:focus-visible::-moz-range-thumb {
    box-shadow: 0 0 0 0.2rem rgba(255, 255, 255, 0.45);
  }

  @media (prefers-reduced-motion: reduce) {
    .control-btn, .volume-slider, .volume-pill { transition: none; }
  }
`

const VolumeIcon = ({ muted, volume }: { muted: boolean, volume: number }) => {
  if (muted || volume === 0) return <VolumeX size={22} strokeWidth={1.75} />
  if (volume < 0.5) return <Volume1 size={22} strokeWidth={1.75} />
  return <Volume2 size={22} strokeWidth={1.75} />
}

const ACTIVE_BUFFER_GOAL = 30
const PRELOAD_BUFFER_GOAL = 4

/**
 * The Shorts player.
 *
 * A separate component from `VideoPlayer` rather than a mode of it: the two
 * share only the Shaka startup call. This one loops, uses Shorts' top-bar
 * play/volume/fullscreen controls and full-bleed scrubber, and is mounted and
 * torn down as slides scroll rather than living for a route.
 *
 * `active` and `preload` bound the open SABR sessions (at most the active slide
 * plus the immediate next slide), because each session pins a per-session media
 * cache in the frame. Transitioning a slide from `preload` to `active` keeps
 * the same `<video>`, Shaka instance, and SABR session alive so playback starts
 * without reopening or re-fetching.
 *
 * `onReady` reports when the player has a decoded frame ready (and clears on
 * teardown). `onRefused`, when given, takes a terminal refusal once the slide
 * is active in place of showing it.
 */
export type ShortsPlaybackSnapshot = {
  videoId: string
  currentTime: number
  playing: boolean
}

export type ShortsResumeSignal = {
  videoId: string
  startAt: number
  playing: boolean
  seq: number
}

const ShortsPlayer = (
  {
    videoId, poster, title, channelName, channelId, channelAvatar, active, preload = false, initialTime, commentsOpen, shortcutsDisabled, menuActions,
    canDocumentPip = false, inDocumentPip = false, onRequestDocumentPip, onExitDocumentPip, onNext, onPrevious, resumeSignal,
    onMediaState, onVideoElement, onPlaybackChange, onMenuOpenChange, onReady, onRefused,
  }: {
    videoId: string
    poster?: string
    title?: string
    channelName?: string
    channelId?: string
    channelAvatar?: string
    active: boolean
    preload?: boolean
    initialTime?: number
    commentsOpen?: boolean
    shortcutsDisabled?: boolean
    menuActions?: ShortsMenuActions
    canDocumentPip?: boolean
    inDocumentPip?: boolean
    onRequestDocumentPip?: (info: { videoId: string, currentTime: number }) => void
    onExitDocumentPip?: () => void
    onNext?: () => void
    onPrevious?: () => void
    resumeSignal?: ShortsResumeSignal
    onMediaState?: (state: ShortsMediaState) => void
    onVideoElement?: (video: HTMLVideoElement | null) => void
    onPlaybackChange?: (snapshot: ShortsPlaybackSnapshot) => void
    onMenuOpenChange?: (open: boolean) => void
    onReady?: (ready: boolean) => void
    onRefused?: () => void
  },
) => {
  const rootRef = useRef<HTMLDivElement>(null)
  const volumePillRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null)
  const controllerRef = useRef<Awaited<ReturnType<typeof startShakaPlayback>> | undefined>(undefined)
  const liveActivityHandleRef = useRef<LiveActivityBindingHandle | null>(null)
  const [liveActivity, setLiveActivity] = useState<LiveActivityBroadcastState>(INACTIVE_LIVE_ACTIVITY_STATE)
  const activeRef = useRef(active)
  activeRef.current = active
  const inDocumentPipRef = useRef(inDocumentPip)
  inDocumentPipRef.current = inDocumentPip
  const onNextRef = useRef(onNext)
  onNextRef.current = onNext
  const onPreviousRef = useRef(onPrevious)
  onPreviousRef.current = onPrevious
  const onReadyRef = useRef(onReady)
  onReadyRef.current = onReady
  const onRefusedRef = useRef(onRefused)
  onRefusedRef.current = onRefused
  const onVideoElementRef = useRef(onVideoElement)
  onVideoElementRef.current = onVideoElement
  const onMediaStateRef = useRef(onMediaState)
  onMediaStateRef.current = onMediaState
  const onPlaybackChangeRef = useRef(onPlaybackChange)
  onPlaybackChangeRef.current = onPlaybackChange
  const prevVideoIdRef = useRef(videoId)
  const initialTimeRef = useRef(initialTime)
  const preserveInitialTimeRef = useRef(Boolean(initialTime && initialTime > 0))
  const tornDownRef = useRef(false)
  if (prevVideoIdRef.current !== videoId) {
    prevVideoIdRef.current = videoId
    initialTimeRef.current = initialTime
    preserveInitialTimeRef.current = Boolean(initialTime && initialTime > 0)
  }
  const [nativePip, setNativePip] = useState(false)
  const [nativePipSupported, setNativePipSupported] = useState(false)

  const bindVideo = useCallback((el: HTMLVideoElement | null) => {
    if (el) setMediaMuted(el, getSettings().muted)
    videoRef.current = el
    setVideoEl(el)
    onVideoElementRef.current?.(el)
  }, [])

  useLayoutEffect(() => videoEl ? borrowPress(videoEl) : undefined, [videoEl])

  const shouldLoad = active || preload
  const [ready, setReady] = useState(false)
  const [hasFrame, setHasFrame] = useState(false)
  const [status, setStatus] = useState('')
  const [refusal, setRefusal] = useState<string | undefined>(undefined)
  const [autoMuted, setAutoMuted] = useState(false)
  const dismissAutoMuted = useCallback(() => setAutoMuted(false), [])
  const [canEndEarly, setCanEndEarly] = useState(false)
  const [paused, setPaused] = useState(false)
  // it plays and has nothing more to show
  const [starved, setStarved] = useState(false)
  const autoAdvance = useSetting('shortsAutoAdvance')
  const playingToEnd = useRef(false)
  const ambientMode = useSetting('ambientMode')
  const maxPlaybackRate = useSetting('maxPlaybackRate')
  // before the Short starts, which takes its speed from there
  useChannelSpeed(active, channelId)
  const [playbackRate, setPlaybackRate] = useState(() => getEffectivePlaybackRate())
  const playbackRateRef = useRef(playbackRate)
  playbackRateRef.current = playbackRate
  const lastSettingsRef = useRef(getSettings())
  const selfCaptionWriteRef = useRef(false)
  const manualCaptionRef = useRef(false)
  const [muted, setMuted] = useState(() => getSettings().muted)
  const [volume, setVolume] = useState(() => getSettings().volume)
  const [fullscreen, setFullscreen] = useState(false)
  const [progress, setProgress] = useState(0)
  const [scrubbing, setScrubbing] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [songOpen, setSongOpen] = useState(false)
  const topRightRef = useRef<HTMLDivElement>(null)
  // whether a menu was open as the pointer went down, since the press closes it before the click comes
  const openAtPress = useRef(false)
  const [attempt, setAttempt] = useState(0)
  const restarts = useMemo(() => createRestartBudget(2), [videoId])
  const [captionTracks, setCaptionTracks] = useState<CaptionTrack[]>([])
  const captionTracksRef = useRef<CaptionTrack[]>([])
  captionTracksRef.current = captionTracks
  const [translationLanguages, setTranslationLanguages] = useState<TranslationLanguage[]>([])
  const translationLanguagesRef = useRef<TranslationLanguage[]>([])
  translationLanguagesRef.current = translationLanguages
  const [caption, setCaption] = useState<CaptionPick | undefined>(undefined)
  const captionRef = useRef<CaptionPick | undefined>(undefined)
  captionRef.current = caption
  const lastCaption = useRef<CaptionPick | undefined>(undefined)
  if (caption) lastCaption.current = caption
  const [audioTracks, setAudioTracks] = useState<AudioTrack[]>([])
  const audioTracksRef = useRef<AudioTrack[]>([])
  audioTracksRef.current = audioTracks
  const [audioTrackId, setAudioTrackId] = useState<string | undefined>(undefined)
  const selectAudioRef = useRef<((trackId: string | undefined, drc: boolean) => Promise<void>) | undefined>(undefined)
  const [cueStyle, setCueStyle] = useState('')
  const [captionBaseSize, setCaptionBaseSize] = useState(0)

  useEffect(() => {
    if (!shouldLoad) restarts.reset()
  }, [shouldLoad])

  // one that failed while it was loaded ahead is asked for anew once it is seen
  useEffect(() => {
    if (!active || !status) return
    restarts.reset()
    setAttempt((value) => value + 1)
  }, [active])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !active) return
    const update = () => {
      const base = captionBase(video)
      setCaptionBaseSize(base)
      setCueStyle(captionDeclarations(getSettings(), base))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(video)
    video.addEventListener('resize', update)
    const unsubscribe = subscribeSettings(update)
    return () => {
      observer.disconnect()
      video.removeEventListener('resize', update)
      unsubscribe()
    }
  }, [active, attempt])

  useEffect(() => {
    const onFullscreen = () => {
      const element = getFullscreenElement()
      setFullscreen(element !== null ? element === rootRef.current : isVideoFullscreen(videoRef.current))
    }
    onFullscreen()
    return subscribeFullscreen(onFullscreen, videoRef.current)
  }, [attempt])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !shouldLoad) {
      setAutoMuted(false)
      return
    }
    const settings = getSettings()
    const effectiveRate = getEffectivePlaybackRate(settings)
    video.volume = settings.volume
    video.muted = settings.muted
    video.playbackRate = effectiveRate
    setVolume(settings.volume)
    setMuted(settings.muted)
    setPlaybackRate(effectiveRate)
    const abort = new AbortController()
    tornDownRef.current = false
    let controller: Awaited<ReturnType<typeof startShakaPlayback>> | undefined
    let ownedSession: { api: Awaited<ReturnType<typeof startEngine>>, promise: ReturnType<Awaited<ReturnType<typeof startEngine>>['openPlayback']> } | undefined
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    setReady(false)
    setHasFrame(false)
    setStatus('')
    setRefusal(undefined)
    setAutoMuted(false)
    setCanEndEarly(false)
    setCaptionTracks([])
    setTranslationLanguages([])
    setCaption(undefined)
    setAudioTracks([])
    setAudioTrackId(undefined)
    selectAudioRef.current = undefined
    lastCaption.current = undefined
    const onFrame = () => {
      if (!abort.signal.aborted && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        setHasFrame(true)
      }
    }
    video.addEventListener('loadeddata', onFrame)
    video.addEventListener('canplay', onFrame)
    video.addEventListener('playing', onFrame)
    let failing = false
    const fail = async (error: unknown) => {
      if (abort.signal.aborted || failing) return
      const refused = playbackRefusal(error)
      if (refused?.final === true) {
        setRefusal(refused.title)
        return
      }
      failing = true
      const tryAgain = (wait: number) => { retryTimer = setTimeout(() => setAttempt((value) => value + 1), wait) }
      if (isStreamRefusal(error)) {
        // one refused before it played was not cut off
        const early = endsEarly() && video.currentTime > 0
        const wait = early ? undefined : restarts.refused()
        setStatus(early ? ENDS_EARLY : wait === undefined ? YOUTUBE_REFUSES : `${YOUTUBE_REFUSES}. Trying again`)
        if (wait !== undefined) tryAgain(wait)
        return
      }
      const hopeless = cannotStart(error)
      // a try over a line that is gone tells nothing
      const lineGone = !hopeless && await lineIsToBlame()
      if (abort.signal.aborted) return
      if (hopeless || (!lineGone && !restarts.spend())) {
        setStatus(hopeless ?? (fknIsSilent() ? FKN_SILENT : UNPLAYABLE))
        return
      }
      tryAgain(400)
    }
    const shakaModule = warmShaka()
    void shakaModule.catch(() => {})
    void (async () => {
      const api = await startEngine({ warmAgent: true })
      if (abort.signal.aborted) return
      // Pick the smallest format covering the rendered box BEFORE load so prewarmStart() and Shaka open directly on
      // the final Short tier without downloading a low-res segment only to clear buffers and re-fetch.
      const rect = video.getBoundingClientRect()
      const cover = rect.width > 0 && rect.height > 0
        ? { width: Math.ceil(rect.width * devicePixelRatio), height: Math.ceil(rect.height * devicePixelRatio) }
        : undefined
      const maxHeight = cover ? Math.max(360, cover.height) : 1_080
      const startTime = preserveInitialTimeRef.current && initialTimeRef.current ? initialTimeRef.current : 0
      const startTimeMs = Number.isFinite(startTime) && startTime > 0 ? Math.round(startTime * 1_000) : undefined
      const openOptions = cover
        ? (startTimeMs !== undefined ? { cover, startTimeMs } : { cover })
        : (startTimeMs !== undefined ? { startTimeMs } : undefined)
      const sessionPromise = openOptions
        ? api.openPlayback(videoId, maxHeight, undefined, settings.stableVolume, openOptions)
        : api.openPlayback(videoId, maxHeight, undefined, settings.stableVolume)
      void sessionPromise.catch(() => {})
      ownedSession = { api, promise: sessionPromise }
      const { startShakaPlayback } = await shakaModule
      if (abort.signal.aborted) return
      ownedSession = undefined
      controller = await startShakaPlayback({
        api,
        video,
        videoId,
        stableVolume: settings.stableVolume,
        startTime,
        autoPlay: false,
        bufferingGoal: activeRef.current ? ACTIVE_BUFFER_GOAL : PRELOAD_BUFFER_GOAL,
        maxHeight,
        pinVideoFormat: true,
        openOptions,
        sessionPromise,
        signal: abort.signal,
        onError: fail,
        onAutoplayMuted: () => {
          if (!abort.signal.aborted && activeRef.current) setAutoMuted(true)
        },
      })
      if (abort.signal.aborted) return
      controllerRef.current = controller
      setCaptionTracks(controller.captionTracks)
      setTranslationLanguages(controller.translationLanguages)
      setAudioTracks(controller.audioTracks)
      setAudioTrackId(controller.audioTrackId)
      selectAudioRef.current = controller.selectAudio
      setCanEndEarly(video.duration > 60)
      setReady(true)
      onFrame()
    })().catch(fail)
    return () => {
      tornDownRef.current = true
      if (activeRef.current) {
        onPlaybackChangeRef.current?.({
          videoId,
          currentTime: Number.isFinite(video.currentTime) ? video.currentTime : 0,
          playing: !video.paused && !video.ended,
        })
      }
      abort.abort()
      clearTimeout(retryTimer)
      video.removeEventListener('loadeddata', onFrame)
      video.removeEventListener('canplay', onFrame)
      video.removeEventListener('playing', onFrame)
      controllerRef.current = undefined
      setReady(false)
      setHasFrame(false)
      setRefusal(undefined)
      setAutoMuted(false)
      setCaptionTracks([])
      setTranslationLanguages([])
      setCaption(undefined)
      setAudioTracks([])
      setAudioTrackId(undefined)
      selectAudioRef.current = undefined
      lastCaption.current = undefined
      onReadyRef.current?.(false)
      if (ownedSession) {
        const { api, promise } = ownedSession
        void promise.then((session) => api.closePlayback(session.id)).catch(() => {})
      }
      void controller?.destroy()
    }
  }, [videoId, shouldLoad, attempt])

  useEffect(() => {
    const video = videoRef.current
    const controller = controllerRef.current
    if (!video || !controller || !ready) return
    if (!active) {
      video.pause()
      setPaused(false)
      if (video.currentTime > 0) video.currentTime = 0
      setProgress(0)
      setAutoMuted(false)
      setCaption(undefined)
      void controller.selectCaption(undefined).catch(() => {})
      controller.player.configure({ streaming: { bufferingGoal: PRELOAD_BUFFER_GOAL } })
      return
    }
    let cancelled = false
    const settings = getSettings()
    const effectiveRate = getEffectivePlaybackRate(settings)
    video.volume = settings.volume
    video.muted = settings.muted
    video.playbackRate = effectiveRate
    setVolume(settings.volume)
    setMuted(settings.muted)
    setPlaybackRate(effectiveRate)
    setAutoMuted(false)
    setPaused(false)
    controller.player.configure({ streaming: { bufferingGoal: ACTIVE_BUFFER_GOAL } })
    manualCaptionRef.current = false
    const videoLanguage = detectVideoLanguage(controller.audioTracks, controller.captionTracks, settings.audioLanguage)
    const wanted = startingCaption(controller.captionTracks, controller.translationLanguages, settings, navigator.language, videoLanguage)
    captionRef.current = wanted
    setCaption(wanted)
    if (wanted) {
      const selectCaption = controller.selectCaption
      void selectCaption(wanted.trackId, wanted.translateTo).catch(() => {
        if (cancelled) return
        if (!wanted.translateTo) {
          setCaption((current) => (current?.trackId === wanted.trackId && !current.translateTo ? undefined : current))
          return
        }
        const fallback: CaptionPick = { trackId: wanted.trackId }
        setCaption((current) => (
          current?.trackId === wanted.trackId && current.translateTo === wanted.translateTo ? fallback : current
        ))
        void selectCaption(fallback.trackId).catch(() => {
          if (cancelled) return
          setCaption((current) => (current?.trackId === fallback.trackId && !current.translateTo ? undefined : current))
        })
      })
    } else {
      void controller.selectCaption(undefined).catch(() => {})
    }
    const resumeAt = preserveInitialTimeRef.current ? initialTimeRef.current : undefined
    preserveInitialTimeRef.current = false
    if (resumeAt !== undefined && resumeAt > 0) {
      if (Math.abs(video.currentTime - resumeAt) > 0.25) video.currentTime = resumeAt
      const duration = video.duration
      setProgress(Number.isFinite(duration) && duration > 0 ? Math.min(1, video.currentTime / duration) : 0)
    } else if (video.currentTime > 0) {
      video.currentTime = 0
      setProgress(0)
    }
    if (inDocumentPipRef.current) {
      video.pause()
      setPaused(true)
    } else {
      void controller.play().finally(() => {
        if (cancelled) video.pause()
        else setPaused(video.paused)
      })
    }
    return () => {
      cancelled = true
    }
  }, [active, ready])

  useEffect(() => {
    if (!inDocumentPip || !active || !videoEl) return
    videoEl.pause()
  }, [inDocumentPip, active, videoEl])

  const lastResumeSeqRef = useRef<number>(0)
  useEffect(() => {
    if (!resumeSignal || resumeSignal.videoId !== videoId || resumeSignal.seq === lastResumeSeqRef.current) return
    lastResumeSeqRef.current = resumeSignal.seq
    if (!active || !ready || !videoEl) {
      initialTimeRef.current = resumeSignal.startAt
      preserveInitialTimeRef.current = resumeSignal.startAt > 0
      return
    }
    if (resumeSignal.startAt > 0 && Math.abs(videoEl.currentTime - resumeSignal.startAt) > 0.25) {
      videoEl.currentTime = resumeSignal.startAt
    }
    if (resumeSignal.playing) void videoEl.play().catch(() => {})
    else videoEl.pause()
  }, [resumeSignal, videoId, active, ready, videoEl])

  useEffect(() => {
    if (!videoEl) {
      setNativePip(false)
      setNativePipSupported(false)
      return
    }
    const sync = () => {
      setNativePip(isVideoInPip(videoEl))
      setNativePipSupported(isPipSupported(videoEl))
    }
    sync()
    return subscribeVideoPip(videoEl, sync)
  }, [videoEl])

  useEffect(() => {
    if (!active || !videoEl || inDocumentPip) return
    updateMediaSessionMetadata({ videoId, title, artist: channelName })
  }, [active, videoEl, inDocumentPip, videoId, title, channelName])

  useEffect(() => {
    if (!active || !videoEl || inDocumentPip) return
    const target = {
      get paused () {
        return videoEl.paused
      },
      get currentTime () {
        return videoEl.currentTime
      },
      set currentTime (value: number) {
        videoEl.currentTime = value
      },
      get duration () {
        return videoEl.duration
      },
      get playbackRate () {
        return videoEl.playbackRate
      },
      isLive: false,
      play: () => videoEl.play(),
      pause: () => videoEl.pause(),
    }
    const unbind = bindMediaSession(target)
    const sync = () => syncMediaSessionState(target)
    const events = ['play', 'playing', 'pause', 'ratechange', 'seeked', 'durationchange', 'loadedmetadata'] as const
    for (const event of events) videoEl.addEventListener(event, sync)
    return () => {
      for (const event of events) videoEl.removeEventListener(event, sync)
      unbind()
    }
  }, [active, videoEl, inDocumentPip])

  const hasNextTrack = Boolean(onNext)
  const hasPreviousTrack = Boolean(onPrevious)
  useEffect(() => {
    if (!active || !videoEl || inDocumentPip) return
    setMediaSessionTrackHandlers({
      onPrevious: hasPreviousTrack ? () => onPreviousRef.current?.() : undefined,
      onNext: hasNextTrack ? () => onNextRef.current?.() : undefined,
    })
  }, [active, videoEl, inDocumentPip, hasNextTrack, hasPreviousTrack])

  useEffect(() => {
    if (!active || !videoEl || inDocumentPip) {
      setLiveActivity(INACTIVE_LIVE_ACTIVITY_STATE)
      return
    }
    const handle = watchLiveActivity.bindVideo(videoEl, {
      videoId,
      title,
      channelName,
      channelId,
      channelAvatar,
      poster,
      isShort: true,
      isLive: false,
    }, { onStateChange: setLiveActivity })
    liveActivityHandleRef.current = handle
    return () => {
      if (liveActivityHandleRef.current === handle) liveActivityHandleRef.current = null
      handle.unbind()
      setLiveActivity(INACTIVE_LIVE_ACTIVITY_STATE)
    }
  }, [active, videoEl, inDocumentPip])

  useEffect(() => {
    if (!active || !videoEl || inDocumentPip) return
    liveActivityHandleRef.current?.update({
      videoId,
      title,
      channelName,
      channelId,
      channelAvatar,
      poster,
      isShort: true,
      isLive: false,
    })
  }, [active, videoEl, inDocumentPip, videoId, title, channelName, channelId, channelAvatar, poster])

  useEffect(() => {
    if (ready && hasFrame) onReadyRef.current?.(true)
  }, [ready, hasFrame])

  useEffect(() => {
    if (!active || refusal === undefined) return
    if (onRefusedRef.current) onRefusedRef.current()
    else setStatus(refusal)
  }, [active, refusal])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const reportPlayback = () => {
      if (tornDownRef.current || !activeRef.current) return
      onPlaybackChangeRef.current?.({
        videoId,
        currentTime: Number.isFinite(video.currentTime) ? video.currentTime : 0,
        playing: !video.paused && !video.ended,
      })
    }
    const sync = () => {
      setPaused(activeRef.current ? video.paused : false)
      setMuted(video.muted)
      setVolume(video.volume)
      reportPlayback()
    }
    const tick = () => {
      if (scrubbing) return
      const duration = video.duration
      setProgress(Number.isFinite(duration) && duration > 0 ? video.currentTime / duration : 0)
    }
    video.addEventListener('play', sync)
    video.addEventListener('playing', sync)
    video.addEventListener('pause', sync)
    video.addEventListener('ended', reportPlayback)
    video.addEventListener('timeupdate', reportPlayback)
    video.addEventListener('seeked', reportPlayback)
    video.addEventListener('volumechange', sync)
    const flow = ({ type }: Event) => setStarved(type === 'waiting')
    for (const type of ['waiting', 'playing', 'pause']) video.addEventListener(type, flow)
    reportPlayback()
    const unbindProgress = bindSmoothPlaybackLoop(video, tick, () => active && !scrubbing)
    const unsubscribe = subscribeSettings((next) => {
      const prev = lastSettingsRef.current
      lastSettingsRef.current = next
      const detectedVideoLanguage = detectVideoLanguage(audioTracksRef.current, captionTracksRef.current, next.audioLanguage)
      const sync = planPlayerSettingsSync(prev, next, {
        hasCaption: Boolean(captionRef.current),
        selfWrite: selfCaptionWriteRef.current,
        manualOverride: manualCaptionRef.current,
        videoLanguage: detectedVideoLanguage,
        audioTracks: audioTracksRef.current,
      })
      // also in the next Short, which has opened ahead
      if (sync.audioTrackId) playAudioTrack(sync.audioTrackId)
      const el = videoRef.current
      if (sync.playbackRate !== undefined) {
        const effectiveRate = getEffectivePlaybackRate(next)
        if (el) el.playbackRate = effectiveRate
        setPlaybackRate(effectiveRate)
      }
      if (el) {
        if (sync.volume !== undefined && Math.abs(el.volume - sync.volume) > 0.001) {
          el.volume = sync.volume
          setVolume(sync.volume)
        }
        if (sync.muted !== undefined && el.muted !== sync.muted) {
          el.muted = sync.muted
          setMuted(sync.muted)
        }
      }
      const controller = controllerRef.current
      if (sync.captionAction === 'disable') {
        captionRef.current = undefined
        setCaption(undefined)
        void controller?.selectCaption(undefined).catch(() => {})
      } else if (sync.captionAction === 'enable-default' || sync.captionAction === 'refresh') {
        const videoLanguage = detectVideoLanguage(audioTracksRef.current, captionTracksRef.current, next.audioLanguage)
        const wanted = startingCaption(captionTracksRef.current, translationLanguagesRef.current, next, navigator.language, videoLanguage)
        if (wanted) {
          captionRef.current = wanted
          setCaption(wanted)
          void controller?.selectCaption(wanted.trackId, wanted.translateTo).catch(() => {})
        } else if (sync.captionAction === 'refresh' && captionRef.current) {
          captionRef.current = undefined
          setCaption(undefined)
          void controller?.selectCaption(undefined).catch(() => {})
        }
      }
    })
    const unsubscribeTab = subscribeTabPlayback(() => {
      const effectiveRate = getEffectivePlaybackRate()
      const el = videoRef.current
      if (el && el.playbackRate !== effectiveRate) el.playbackRate = effectiveRate
      setPlaybackRate(effectiveRate)
    })
    return () => {
      video.removeEventListener('play', sync)
      video.removeEventListener('playing', sync)
      video.removeEventListener('pause', sync)
      video.removeEventListener('ended', reportPlayback)
      video.removeEventListener('timeupdate', reportPlayback)
      video.removeEventListener('seeked', reportPlayback)
      video.removeEventListener('volumechange', sync)
      for (const type of ['waiting', 'playing', 'pause']) video.removeEventListener(type, flow)
      setStarved(false)
      unbindProgress()
      unsubscribe()
      unsubscribeTab()
    }
  }, [active, scrubbing, attempt, videoId])

  // after the listeners above, so a closing Short no longer hears what the tab takes over as it closes
  useEffect(holdVideoSettings, [])

  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video || !activeRef.current) return
    if (video.paused) void video.play().catch(() => {})
    else video.pause()
  }, [])

  const toggleMute = useCallback(() => {
    const video = videoRef.current
    const currentlyMuted = video ? video.muted || video.volume === 0 : muted || volume === 0
    const nextMuted = !currentlyMuted
    const nextVolume = !nextMuted && (video?.volume ?? volume) === 0 ? 1 : (video?.volume ?? volume)
    if (video) {
      video.volume = nextVolume
      video.muted = nextMuted
    }
    setMuted(nextMuted)
    setVolume(nextVolume)
    updateSettings({ muted: nextMuted, volume: nextVolume })
  }, [muted, volume])

  const onVolumeInput = (event: TargetedEvent<HTMLInputElement>) => {
    const nextVolume = Number(event.currentTarget.value)
    if (!Number.isFinite(nextVolume)) return
    const nextMuted = nextVolume === 0
    const video = videoRef.current
    if (video) {
      video.volume = nextVolume
      video.muted = nextMuted
    }
    setVolume(nextVolume)
    setMuted(nextMuted)
    updateSettings({ volume: nextVolume, muted: nextMuted })
  }

  const toggleFullscreen = useCallback(() => {
    void togglePlayerFullscreen(rootRef.current, videoRef.current).catch(() => {})
  }, [])

  // only a language picked in the menu is kept, as in the watch page's player
  const applyCaption = useCallback((next: CaptionPick | undefined, fromMenu = true) => {
    manualCaptionRef.current = true
    const controller = controllerRef.current
    const updateCaptionSettings = (patch: Partial<Pick<ReturnType<typeof getSettings>, 'captionsEnabled' | 'captionsLanguage'>>) => {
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
      void controller?.selectCaption(undefined).catch(() => {})
      return
    }
    if (next.translateTo) {
      void controller?.selectCaption(next.trackId, next.translateTo).then(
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
    void controller?.selectCaption(next.trackId).catch(() => {
      setCaption((current) => (current?.trackId === next.trackId && !current.translateTo ? undefined : current))
      showToast('Subtitles are not available for this video right now')
    })
  }, [captionTracks])

  const toggleCaption = useCallback(() => {
    if (captionTracks.length === 0) return
    if (captionRef.current) {
      applyCaption(undefined)
      return
    }
    const next = captionToTurnOn(captionTracks, translationLanguages, lastCaption.current, getSettings().captionsLanguage, navigator.language)
    if (next) applyCaption(next, false)
  }, [applyCaption, captionTracks, translationLanguages])

  const shortcutActionsRef = useRef({
    hasCaptions: false,
    togglePlay,
    toggleMute,
    toggleCaption,
    toggleFullscreen,
  })
  shortcutActionsRef.current = {
    hasCaptions: captionTracks.length > 0,
    togglePlay,
    toggleMute,
    toggleCaption,
    toggleFullscreen,
  }

  useEffect(() => {
    if (!active || shortcutsDisabled) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
      if (isTypingTarget(event.target)) return
      const actions = shortcutActionsRef.current
      const key = event.key.toLowerCase()
      if (key === 'k' || (event.key === ' ' && !(event.target instanceof HTMLElement && event.target.closest('button, a, input, select')))) {
        event.preventDefault()
        actions.togglePlay()
      } else if (key === 'm') {
        event.preventDefault()
        actions.toggleMute()
      } else if (key === 'c' && actions.hasCaptions) {
        event.preventDefault()
        actions.toggleCaption()
      } else if (key === 'f') {
        event.preventDefault()
        actions.toggleFullscreen()
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const video = videoRef.current
        if (!video || !Number.isFinite(video.duration)) return
        event.preventDefault()
        const delta = event.key === 'ArrowRight' ? 5 : -5
        video.currentTime = Math.min(video.duration, Math.max(0, video.currentTime + delta))
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [active, shortcutsDisabled])

  const playAudioTrack = useCallback((trackId: string) => {
    setAudioTrackId(trackId)
    void selectAudioRef.current?.(trackId, getSettings().stableVolume).catch(() => {})
  }, [])

  const applyAudioTrack = useCallback((trackId: string) => {
    // first, since a changed setting plays the first voice in its language, and that need not be the one picked
    keepVoice(audioTracksRef.current, trackId)
    playAudioTrack(trackId)
  }, [])

  const applyPlaybackRate = useCallback((rate: number) => {
    longPressRef.current.cancel({ restore: false })
    const maxRate = getSettings().maxPlaybackRate
    const clamped = toRate(rate, maxRate)
    const video = videoRef.current
    if (video) video.playbackRate = clamped
    setPlaybackRate(clamped)
    updateTabPlayback({ playbackRate: clamped }, maxRate)
  }, [])

  const toggleAmbientMode = useCallback(() => {
    updateSettings({ ambientMode: !getSettings().ambientMode })
  }, [])

  const toggleAutoAdvance = useCallback(() => {
    updateSettings({ shortsAutoAdvance: !getSettings().shortsAutoAdvance })
  }, [])

  const handleMenuOpenChange = useCallback((open: boolean) => {
    setMenuOpen(open)
    onMenuOpenChange?.(open)
  }, [onMenuOpenChange])

  const effectiveVolume = muted ? 0 : volume
  const visibleStatus = active ? status : ''
  const lineGone = useLineGone(active && !visibleStatus && (hasFrame ? starved : !startedSlowly()))
  const captionCopy = captionControlCopy(Boolean(caption))

  const longPress = useLongPressSpeed({
    videoRef,
    videoElement: videoEl,
    resetKey: videoId,
    enabled: active && ready && !visibleStatus && !scrubbing && !menuOpen && !songOpen && !shortcutsDisabled && !inDocumentPip,
    isEligibleTarget: (target) => target === videoRef.current || target === rootRef.current,
  })
  const longPressRef = useRef(longPress)
  longPressRef.current = longPress

  useEffect(() => {
    const pill = volumePillRef.current
    if (!active || !pill || !videoEl || visibleStatus) return
    return bindWheelVolume(pill, videoEl, {
      stopPropagation: true,
      onVolumeChange: (next) => {
        setVolume(next.volume)
        setMuted(next.muted)
      },
      onPersist: next => updateSettings(next),
    })
  }, [active, videoEl, visibleStatus])

  const mediaState = useMemo<ShortsMediaState>(() => ({
    captionTracks,
    translationLanguages,
    caption,
    onCaption: applyCaption,
    audioTracks,
    audioTrackId,
    onAudioTrack: applyAudioTrack,
    playbackRate,
    maxPlaybackRate,
    onPlaybackRate: applyPlaybackRate,
    autoAdvance,
    onAutoAdvance: toggleAutoAdvance,
    ambientMode,
    onAmbientMode: toggleAmbientMode,
    fullscreen,
    onFullscreen: toggleFullscreen,
  }), [
    captionTracks,
    translationLanguages,
    caption,
    applyCaption,
    audioTracks,
    audioTrackId,
    applyAudioTrack,
    playbackRate,
    maxPlaybackRate,
    applyPlaybackRate,
    autoAdvance,
    toggleAutoAdvance,
    ambientMode,
    toggleAmbientMode,
    fullscreen,
    toggleFullscreen,
  ])

  useEffect(() => {
    onMediaStateRef.current?.(mediaState)
  }, [mediaState])

  // Native looping avoids re-entering the SABR seek path on each replay.
  const canAdvance = autoAdvance && active && ready && Boolean(onNext) && !visibleStatus
    && !commentsOpen && !shortcutsDisabled && !menuOpen && !songOpen && !scrubbing && !inDocumentPip && !nativePip

  return (
    <div
      ref={rootRef}
      css={[playerStyle, nativeCueStyle(cueStyle)]}
      className={drawsOwnCaptions(videoEl) ? undefined : 'custom-captions'}
      data-shorts-player-root=''
      onPointerDown={(event: TargetedPointerEvent<HTMLDivElement>) => {
        openAtPress.current = menuOpen || songOpen
        longPress.onPointerDown(event)
      }}
      onContextMenu={(event: TargetedMouseEvent<HTMLDivElement>) => {
        if (longPress.suppressesContextMenu()) event.preventDefault()
      }}
      onClick={(event: TargetedMouseEvent<HTMLDivElement>) => {
        // a press that closes a menu only closes it
        if (longPress.consumeSuppressedClick() || openAtPress.current) return
        // a menu opens inside the player in full screen, and the row pressed may be gone from it by now
        if (event.composedPath().some(node => node instanceof Element && node.matches('[role="menu"], [role="dialog"]'))) return
        togglePlay()
      }}
    >
      <AmbientBars
        video={videoEl}
        enabled={ambientMode && active}
        fullscreen={fullscreen}
        docked={false}
        hasFrame={hasFrame}
        blocked={Boolean(visibleStatus)}
        allowFullscreen
      />
      {poster && !hasFrame && !visibleStatus ? <img className='poster' src={poster} alt='' /> : undefined}
      <video
        key={attempt}
        ref={bindVideo}
        poster={hasFrame ? undefined : CLEAR_POSTER}
        playsInline
        preload='auto'
        loop={!canAdvance}
        onLoadedMetadata={(event: TargetedEvent<HTMLVideoElement>) => showFirstFrame(event.currentTarget)}
        onPlay={() => { playingToEnd.current = true }}
        onPause={(event: TargetedEvent<HTMLVideoElement>) => {
          // Natural completion sends pause before ended. A deliberate pause cancels advancement.
          if (!event.currentTarget.ended) playingToEnd.current = false
        }}
        onEnded={(event: TargetedEvent<HTMLVideoElement>) => {
          const video = event.currentTarget
          if (!playingToEnd.current || !video.ended || video !== videoRef.current) return
          playingToEnd.current = false
          if (canAdvance && !video.error) onNext?.()
        }}
      />
      {videoEl && active && !visibleStatus && !drawsOwnCaptions(videoEl)
        ? <CaptionOverlay video={videoEl} cueStyle={cueStyle} baseSize={captionBaseSize} controlsVisible={false} docked={false} draggable={false} persist={false} />
        : undefined}
      {active && !visibleStatus && (!hasFrame || lineGone) ? <div className='spinner' /> : undefined}
      {active ? <NoConnection gone={lineGone} /> : undefined}
      {active && longPress.boosted ? <SpeedBoostPill placement='shorts' /> : undefined}
      {visibleStatus
        ? (
          <div className='status'>
            {visibleStatus}
            {visibleStatus === ENDS_EARLY ? <Elsewhere link={() => linkHere(videoId, true)} className='retry' /> : undefined}
            {refusal === undefined && visibleStatus !== ENDS_EARLY
              ? (
                <button
                  type='button'
                  className='retry'
                  onClick={(event: TargetedMouseEvent<HTMLButtonElement>) => {
                    event.stopPropagation()
                    restarts.reset()
                    setAttempt((value) => value + 1)
                  }}
                >
                  Retry
                </button>
              )
              : undefined}
            {visibleStatus === NOT_IN_FTUBE
              ? (
                <>
                  <a className='retry' href={`https://www.youtube.com/shorts/${encodeURIComponent(videoId)}`} target='_blank' rel='noopener noreferrer'>
                    Watch on YouTube
                  </a>
                  <GetExtension className='retry extension' onInstalled={() => setAttempt((value) => value + 1)} />
                </>
              )
              : undefined}
          </div>
        )
        : undefined}
      {active && ready && paused
        ? (
          <div className='paused-glyph'>
            <span className='badge'>
              <Play size={30} fill='currentColor' strokeWidth={1.5} />
            </span>
          </div>
        )
        : undefined}
      {active && !visibleStatus
        ? (
          <div className='top-bar'>
            <div className='top-group' onClick={(event: TargetedMouseEvent<HTMLDivElement>) => event.stopPropagation()}>
              <button
                type='button'
                className='control-btn'
                aria-label={paused ? 'Play' : 'Pause'}
                title={paused ? 'Play (k)' : 'Pause (k)'}
                onClick={togglePlay}
              >
                {paused
                  ? <Play size={22} fill='currentColor' strokeWidth={1.5} />
                  : <Pause size={22} fill='currentColor' strokeWidth={1.5} />}
              </button>
              <div ref={volumePillRef} className='volume-pill'>
                <button
                  type='button'
                  className='control-btn mute'
                  aria-label={effectiveVolume === 0 ? 'Unmute' : 'Mute'}
                  title={effectiveVolume === 0 ? 'Unmute (m)' : 'Mute (m)'}
                  onClick={toggleMute}
                >
                  <VolumeIcon muted={muted} volume={volume} />
                </button>
                <input
                  type='range'
                  className='volume-slider'
                  min={0}
                  max={1}
                  step={0.01}
                  value={effectiveVolume}
                  aria-label='Volume'
                  aria-valuetext={`${Math.round(effectiveVolume * 100)}%`}
                  style={{ '--fill': `calc(0.6rem + ${effectiveVolume} * (100% - 1.2rem))` }}
                  onInput={onVolumeInput}
                />
              </div>
            </div>
            <div ref={topRightRef} className='top-group' onClick={(event: TargetedMouseEvent<HTMLDivElement>) => event.stopPropagation()}>
              {liveActivity.active
                ? (
                  <span
                    className='control-btn live-activity-broadcasting'
                    role='status'
                    data-live-activity-broadcasting='true'
                    data-live-activity-party={liveActivity.watchTogether ? 'true' : 'false'}
                    data-live-activity-paused={liveActivity.paused ? 'true' : 'false'}
                    aria-label={liveActivityBroadcastLabel(liveActivity)}
                    title={liveActivityBroadcastLabel(liveActivity)}
                  >
                    <Radio size={20} strokeWidth={2} aria-hidden='true' />
                  </span>
                )
                : undefined}
              {videoEl && canListen()
                ? <SongNote key={videoId} video={videoEl} placement='shorts' anchor={topRightRef} onOpenChange={setSongOpen} />
                : undefined}
              {captionTracks.length > 0
                ? (
                  <button
                    type='button'
                    className={caption ? 'control-btn captions-on' : 'control-btn'}
                    aria-label={captionCopy.label}
                    aria-pressed={Boolean(caption)}
                    aria-keyshortcuts={captionCopy.shortcut}
                    title={captionCopy.title}
                    onClick={toggleCaption}
                  >
                    {caption ? <Captions size={22} strokeWidth={1.75} /> : <CaptionsOff size={22} strokeWidth={1.75} />}
                  </button>
                )
                : undefined}
              <ShortsOptionsMenu
                label='More options'
                active={active}
                align='end'
                side='below'
                media={mediaState}
                actions={menuActions}
                onOpenChange={handleMenuOpenChange}
                trigger={(
                  <button
                    type='button'
                    className='control-btn'
                    aria-label='More options'
                    title='More options'
                  >
                    <MoreVertical size={20} strokeWidth={1.75} />
                  </button>
                )}
              />
              {canDocumentPip || (videoEl && nativePipSupported)
                ? (
                  <button
                    type='button'
                    className={(canDocumentPip ? inDocumentPip : nativePip) ? 'control-btn captions-on' : 'control-btn'}
                    aria-label={(canDocumentPip ? inDocumentPip : nativePip) ? 'Exit picture in picture' : 'Picture in picture'}
                    aria-pressed={canDocumentPip ? inDocumentPip : nativePip}
                    title={(canDocumentPip ? inDocumentPip : nativePip) ? 'Exit picture in picture' : 'Picture in picture'}
                    onClick={() => {
                      if (canDocumentPip) {
                        if (inDocumentPip) {
                          onExitDocumentPip?.()
                          return
                        }
                        if (onRequestDocumentPip && videoEl) {
                          const currentTime = Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0
                          videoEl.pause()
                          onRequestDocumentPip({ videoId, currentTime })
                        }
                        return
                      }
                      if (videoEl && nativePipSupported) void toggleVideoPip(videoEl)
                    }}
                  >
                    <PictureInPicture2 size={20} strokeWidth={1.75} />
                  </button>
                )
                : undefined}
              <button
                type='button'
                className='control-btn'
                aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}
                title={fullscreen ? 'Exit full screen (f)' : 'Full screen (f)'}
                onClick={toggleFullscreen}
              >
                {fullscreen ? <Minimize size={20} strokeWidth={1.75} /> : <Maximize size={20} strokeWidth={1.75} />}
              </button>
            </div>
          </div>
        )
        : undefined}
      {active && canEndEarly && !visibleStatus
        ? <EndsEarly link={() => linkHere(videoId, true)} className={autoMuted ? 'shorts below' : 'shorts'} />
        : undefined}
      {active && autoMuted && !visibleStatus && videoRef.current
        ? <AudioPermissionPrompt video={videoRef.current} placement='shorts' onDismiss={dismissAutoMuted} />
        : undefined}
      {active && ready && videoEl && !visibleStatus && (
        <ShortsScrubber key={videoId} video={videoEl} boards={controllerRef.current?.storyboards ?? []}
          progress={progress} scrubbing={scrubbing} onProgress={setProgress} onScrub={setScrubbing} />
      )}
    </div>
  )
}

export default ShortsPlayer
