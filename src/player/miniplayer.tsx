import type { TargetedKeyboardEvent, TargetedMouseEvent, TargetedPointerEvent } from 'preact'
import type { PlayerState } from './use-player-state'

import { css } from '@emotion/react'
import { Captions, CaptionsOff, ChevronDown, ChevronUp, Pause, PictureInPicture2, Play, X } from 'lucide-react'
import { createPortal } from 'preact/compat'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'

import { RateGlyph, useRateVideo } from '../components/rate-video'
import { Check, Share } from '../components/symbols'
import { useQuickShare } from '../components/use-quick-share'
import { formatClockSeconds } from '../downloads/trim'
import { captionControlCopy } from '../frame/captions'
import { FTUBE_ORIGIN } from '../origins'
import { useSetting } from '../settings'
import { shortsLink } from './links'
import { isPipSupported, isVideoInPip, subscribeVideoPip, toggleVideoPip } from './pip'
import { useFrame } from './player-frame'
import { SeekKnob } from './seek-knob'
import { clockLength } from './seek-window'
import { closePlayer } from './session'
import { VolumeControl } from './volume-control'

/* youtube.com's miniplayer, measured signed out 2026-11-10 at 1280 and 1920 px: while the pointer is on the video, a
   50% black wash with Expand and Close in the top corners, a 42 px play button in the middle and the clock at the bottom
   left, with no Previous or Next at 400 px and no control groups. FTube adds a compact volume control at the bottom right. */
const style = css`
  position: absolute;
  inset: 0;
  color: #ffffff;
  opacity: 0;
  transition: opacity 0.2s cubic-bezier(0.4, 0, 0.2, 1) 0.1s;
  /* a click between the buttons reaches the video, which plays and pauses as on youtube.com */
  pointer-events: none;
  /* as in the large player's controls */
  --glide: 0s;

  /* not :focus-within: a click leaves the focus on its button, and youtube.com hides the controls once the pointer
     leaves even then */
  [data-player-root]:hover &,
  &:has(:focus-visible),
  &.adjusting,
  &.revealed {
    opacity: 1;
    --glide: 250ms;
  }

  &.washed {
    background: rgba(0, 0, 0, 0.5);
  }

  .expand,
  .close,
  .play,
  .top-btn,
  .short-nav {
    display: grid;
    place-items: center;
    padding: 0;
    border: none;
    background: transparent;
    color: inherit;
    cursor: pointer;
    pointer-events: auto;
  }

  .expand,
  .close,
  .play {
    position: absolute;
    width: 4rem;
    height: 4rem;
  }

  .expand:focus-visible,
  .close:focus-visible,
  .play:focus-visible,
  .top-btn:focus-visible,
  .short-nav:focus-visible {
    outline: 2px solid var(--accent-focus, #3ea6ff);
    outline-offset: -2px;
    border-radius: 50%;
  }

  .expand {
    top: 0;
    left: 0;
  }

  .close {
    top: 0;
    right: 0;
  }

  .play {
    top: 50%;
    left: 50%;
    width: 4.2rem;
    height: 4.2rem;
    transform: translate(-50%, -50%);
  }

  .top-actions {
    position: absolute;
    top: 0;
    right: 4rem;
    display: flex;
    align-items: center;
    gap: 0.2rem;
    height: 4rem;
    pointer-events: none;
  }

  /* in the top row it needs about 272 px: up to 118 px on the left, and the right-hand group from 154 px short of the edge */
  .short-actions {
    position: absolute;
    top: 0;
    left: 4rem;
    display: flex;
    align-items: center;
    gap: 0.2rem;
    height: 4rem;
    pointer-events: none;
  }

  @container player (max-width: 279px) {
    .short-actions {
      top: 4rem;
      left: 0;
      flex-direction: column;
      height: auto;
    }
  }

  .top-btn {
    width: 3.6rem;
    height: 3.6rem;
    border-radius: 50%;
    transition: background 0.15s ease;
  }

  .top-btn.like {
    width: 4rem;
    height: 4rem;
    border-radius: 1.2rem;
    font-size: 1rem;
    font-weight: 500;
    line-height: 1.2rem;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.85);
  }

  .top-btn:hover {
    background: rgba(255, 255, 255, 0.14);
  }

  .top-btn[aria-pressed='true'] {
    background: rgba(255, 255, 255, 0.22);
  }

  .expand svg,
  .close svg,
  .top-btn svg {
    filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.85));
  }

  .autoplay-switch {
    width: 3.8rem;
    border-radius: 1.8rem;
  }

  .autoplay-track {
    position: relative;
    width: 3rem;
    height: 1.8rem;
    border-radius: 0.9rem;
    background: rgba(255, 255, 255, 0.2);
    transition: background 0.15s ease;
  }

  .autoplay-knob {
    position: absolute;
    top: 0.2rem;
    left: 0.2rem;
    display: grid;
    place-items: center;
    width: 1.4rem;
    height: 1.4rem;
    border-radius: 50%;
    background: #ffffff;
    color: #000000;
    transition: transform 0.15s ease, background 0.15s ease;
  }

  .autoplay-switch[aria-checked='true'] .autoplay-track {
    background: #ffffff;
  }

  .autoplay-switch[aria-checked='true'] .autoplay-knob {
    background: #000000;
    color: #ffffff;
    transform: translateX(1.2rem);
  }

  .shorts-transport {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.8rem;
    pointer-events: none;
  }

  .shorts-transport .play {
    position: static;
    transform: none;
  }

  .short-nav {
    width: 4rem;
    height: 4rem;
    border-radius: 50%;
    background: transparent;
    transition: background 0.15s ease, opacity 0.15s ease;
  }

  .short-nav svg {
    filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.85));
  }

  .short-nav:hover:enabled,
  .short-nav:active:enabled {
    background: rgba(255, 255, 255, 0.16);
  }

  .short-nav:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .time {
    position: absolute;
    left: 1.2rem;
    bottom: 1.7rem;
    color: #eeeeee;
    font-size: 1.2rem;
    line-height: 1.4rem;
    font-variant-numeric: tabular-nums;
  }

  .mini-volume {
    position: absolute;
    right: 0.8rem;
    bottom: 0.8rem;
    display: flex;
    align-items: center;
    gap: 0.4rem;
    height: 3.2rem;
    padding: 0 0.8rem 0 0.2rem;
    border-radius: 1.6rem;
    background: rgba(0, 0, 0, 0.35);
    pointer-events: auto;
  }

  .mini-volume .mute {
    display: grid;
    place-items: center;
    flex: none;
    width: 3.2rem;
    height: 3.2rem;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }

  @container player (max-width: 230px) {
    .mini-volume {
      padding: 0;
    }

    .mini-volume input[type='range'] {
      display: none;
    }
  }

  &.short .time {
    bottom: 2.7rem;
  }

  &.short .mini-volume {
    bottom: 1.8rem;
  }
`

const shortsProgressStyle = css`
  position: absolute;
  inset: auto 0 0 0;
  height: 1.6rem;
  display: flex;
  align-items: flex-end;
  cursor: pointer;
  touch-action: none;
  pointer-events: auto;
  z-index: 3;

  &:focus-visible {
    outline: none;
  }

  &:focus-visible .track {
    outline: 2px solid var(--accent-focus, #3ea6ff);
    outline-offset: 2px;
  }

  .track {
    position: relative;
    width: 100%;
    height: 0.3rem;
    background: rgba(255, 255, 255, 0.3);
    transition: height 0.1s ease;
  }

  &:hover .track,
  &.scrubbing .track,
  &:focus-visible .track {
    height: 0.5rem;
  }

  .fill {
    position: relative;
    height: 100%;
    background: var(--seek-color);
    transition: width var(--glide) linear;
  }

  &.scrubbing .fill {
    transition: none;
  }

  .knob {
    position: absolute;
    top: 50%;
    transform: translate(-50%, -50%) scale(0);
    pointer-events: none;
    transition: left var(--glide) linear, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  &:hover .knob,
  &.scrubbing .knob,
  &:focus-visible .knob {
    transform: translate(-50%, -50%) scale(1);
  }

  &.scrubbing .knob {
    transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .knob[data-seek-handle='emoji'],
  .knob[data-seek-handle='icon'] {
    top: auto;
    bottom: 0.35rem;
    transform: translateX(-50%) scale(1);
    transform-origin: center bottom;
    transition: left var(--glide) linear, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  &:hover .knob[data-seek-handle='emoji'],
  &.scrubbing .knob[data-seek-handle='emoji'],
  &:focus-visible .knob[data-seek-handle='emoji'],
  &:hover .knob[data-seek-handle='icon'],
  &.scrubbing .knob[data-seek-handle='icon'],
  &:focus-visible .knob[data-seek-handle='icon'] {
    transform: translateX(-50%) scale(1.15);
  }

  &.scrubbing .knob[data-seek-handle='emoji'],
  &.scrubbing .knob[data-seek-handle='icon'] {
    transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  @media (prefers-reduced-motion: reduce) {
    .track,
    .fill,
    .knob {
      transition: none;
    }
  }
`

const cornerStyle = css`
  position: absolute;
  inset: 0;
  z-index: 2;
  color: #ffffff;
  opacity: 0;
  transition: opacity 0.2s cubic-bezier(0.4, 0, 0.2, 1) 0.1s;
  pointer-events: none;

  [data-player-root]:hover &,
  &:has(:focus-visible),
  &.visible,
  &.revealed {
    opacity: 1;
  }

  .expand,
  .close {
    position: absolute;
    width: 4rem;
    height: 4rem;
    display: grid;
    place-items: center;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: inherit;
    cursor: pointer;
    pointer-events: auto;
    transition: background 0.15s ease;
  }

  .expand {
    top: 0;
    left: 0;
  }

  .close {
    top: 0;
    right: 0;
  }

  .expand:hover,
  .close:hover {
    background: rgba(0, 0, 0, 0.35);
  }

  .expand:focus-visible,
  .close:focus-visible {
    outline: 2px solid var(--accent-focus, #3ea6ff);
    outline-offset: -2px;
  }

  .expand svg,
  .close svg {
    filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.85));
  }
`

type ShareModule = typeof import('../components/share-dialog')

// the sheet's code is fetched on the first press, so none of it weighs on the entry
let shareCode: Promise<ShareModule> | undefined

/**
 * The Shorts miniplayer's Like and Share, for the video its frame shows. Share's sheet opens in the button's window. A
 * touch on them while the controls are not drawn only reveals the controls, as a tap on the dock's video does.
 */
const ShortActions = ({ inDocumentPip, revealed }: { inDocumentPip: boolean, revealed: boolean }) => {
  const details = useFrame()?.details
  const { rate, rating, presses, burst } = useRateVideo(details?.videoId ?? '', details?.likeStatus)
  const quickShare = useQuickShare(details ? shortsLink(FTUBE_ORIGIN, details.videoId) : '')
  const [sheet, setSheet] = useState<{ Sheet: ShareModule['ShareDialog'], body: HTMLElement }>()
  // set at the button's own pointerdown, which runs before the dock's handler reveals the controls for that touch
  const touchPress = useRef({ hidden: false, at: 0 })

  // the sheet is drawn in the window the button was in, so a move into or out of Document PiP would strand it
  useEffect(() => {
    setSheet(undefined)
  }, [inDocumentPip])

  if (!details) return null
  const liked = details.likeStatus === 'LIKE'

  // keyboard focus or a drag also show the layer while `revealed` is false; hover cannot count, because the finger's own
  // tap already hovers the dock by the time it lands
  const onPointerDown = (event: TargetedPointerEvent<HTMLButtonElement>) => {
    const layer = event.currentTarget.closest('[data-miniplayer-controls]')
    const drawn = revealed || Boolean(layer?.matches(':has(:focus-visible), .adjusting'))
    touchPress.current = { hidden: event.pointerType === 'touch' && !drawn, at: event.timeStamp }
  }
  // only the click of that press counts: a press that never became a click must not swallow a later keyboard or
  // assistive activation (detail 0) or a click long after it
  const unseen = (event: TargetedMouseEvent<HTMLButtonElement>) => {
    const { hidden, at } = touchPress.current
    touchPress.current = { hidden: false, at: 0 }
    return hidden && event.detail !== 0 && event.timeStamp - at < 1_000
  }

  const share = (event: TargetedMouseEvent<HTMLButtonElement>) => {
    const button = event.currentTarget
    // WebKit leaves a clicked button unfocused, and the sheet gives the focus back to what had it
    button.focus()
    shareCode ??= import('../components/share-dialog')
    shareCode.then(
      (module) => {
        if (button.isConnected) setSheet({ Sheet: module.ShareDialog, body: button.ownerDocument.body })
      },
      () => {
        shareCode = undefined
      },
    )
  }

  return (
    <div className='short-actions'>
      <button
        type='button'
        className='top-btn like'
        aria-label='Like'
        aria-pressed={liked}
        title={liked ? 'Unlike' : 'I like this'}
        disabled={rating}
        onPointerDown={onPointerDown}
        onClick={(event: TargetedMouseEvent<HTMLButtonElement>) => {
          if (!unseen(event)) rate('LIKE')
        }}
      >
        <RateGlyph status='LIKE' size={20} on={liked} presses={presses('LIKE')} burst={burst('LIKE')} />
        {details.likeCountText ? <span>{details.likeCountText}</span> : undefined}
      </button>
      <button
        type='button'
        className='top-btn'
        data-quick-share={quickShare.quickShareButton ? 'true' : undefined}
        aria-label='Share'
        aria-haspopup={quickShare.quickShareButton ? undefined : 'dialog'}
        title={quickShare.title}
        onPointerDown={onPointerDown}
        onClick={(event: TargetedMouseEvent<HTMLButtonElement>) => {
          if (!unseen(event)) quickShare.onShareClick(event, () => share(event))
        }}
      >
        {quickShare.copied ? <Check size={20} /> : <Share size={20} />}
      </button>
      {sheet
        ? createPortal(
          <sheet.Sheet videoId={details.videoId} title={details.title} short onClose={() => setSheet(undefined)} />,
          sheet.body,
        )
        : undefined}
    </div>
  )
}

const ExpandIcon = () => (
  <svg width='24' height='24' viewBox='0 0 24 24' aria-hidden='true' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round'>
    <path d='M22 11V5a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h9' />
    <rect x='5' y='7' width='7' height='5' rx='0.5' />
    <path d='M16 19v-5h5M16.5 14.5l5.5 5.5' />
  </svg>
)

/** Top-corner Expand and Close controls for standard-video Miniplayer and Document PiP windows. */
export const MiniplayerCorners = ({
  visible = false,
  revealed = false,
  onExpand,
}: {
  visible?: boolean
  revealed?: boolean
  onExpand?: () => void
}) => {
  const classes = [visible ? 'visible' : undefined, revealed ? 'revealed' : undefined].filter(Boolean).join(' ') || undefined
  return (
    <div css={cornerStyle} className={classes} data-miniplayer-corners='true'>
      <button type='button' className='expand' aria-label='Expand' aria-keyshortcuts='i' title='Expand (i)' onClick={onExpand}>
        <ExpandIcon />
      </button>
      <button type='button' className='close' aria-label='Close miniplayer' title='Close miniplayer' onClick={closePlayer}>
        <X size={24} strokeWidth={2} />
      </button>
    </div>
  )
}

/**
 * The docked player's own controls, drawn over the video in place of the player bar. `video` is left out while the
 * video cannot play, which leaves Expand and Close (and Shorts Like, Share, nav/autoplay/captions/PiP when in Shorts
 * mode); at the end of the video the end screen has the middle of it. Like and Share read the video from `useFrame()`.
 */
export const MiniplayerControls = ({
  video,
  videoId,
  state,
  isLive,
  lengthSeconds,
  revealed = false,
  isShort = false,
  shortsAutoplay = true,
  onShortsAutoplay,
  hasPreviousShort = false,
  hasNextShort = false,
  onPreviousShort,
  onNextShort,
  hasCaptions = false,
  captionEnabled = false,
  onToggleCaption,
  canDocumentPip = false,
  inDocumentPip = false,
  onToggleDocumentPip,
  onExpand,
  onVolumeChange,
  onUserPause,
}: {
  video?: HTMLVideoElement
  videoId?: string
  state: PlayerState
  isLive: boolean
  lengthSeconds?: number
  revealed?: boolean
  isShort?: boolean
  shortsAutoplay?: boolean
  onShortsAutoplay?: (next: boolean) => void
  hasPreviousShort?: boolean
  hasNextShort?: boolean
  onPreviousShort?: () => void
  onNextShort?: () => void
  hasCaptions?: boolean
  captionEnabled?: boolean
  onToggleCaption?: () => void
  canDocumentPip?: boolean
  inDocumentPip?: boolean
  onToggleDocumentPip?: () => void
  onExpand?: () => void
  onVolumeChange?: (next: { volume: number, muted: boolean }) => void
  onUserPause?: () => void
}) => {
  const [adjusting, setAdjusting] = useState(false)
  const [scrubbing, setScrubbing] = useState(false)
  const [scrubTime, setScrubTime] = useState<number | undefined>(undefined)
  const [nativePip, setNativePip] = useState(false)
  const [nativePipSupported, setNativePipSupported] = useState(false)
  const seekHandle = useSetting('seekHandle')
  const scrubberRef = useRef<HTMLDivElement>(null)
  const activePointerIdRef = useRef<number | undefined>(undefined)
  const stopDragRef = useRef<(() => void) | undefined>(undefined)
  const hostWindowRef = useRef<Window>(typeof window === 'undefined' ? (undefined as unknown as Window) : window)
  if (video?.ownerDocument.defaultView) hostWindowRef.current = video.ownerDocument.defaultView

  const resetScrub = useCallback(() => {
    const pointerId = activePointerIdRef.current
    const target = scrubberRef.current
    if (pointerId !== undefined && target?.hasPointerCapture?.(pointerId)) {
      try {
        target.releasePointerCapture(pointerId)
      } catch {
        // Ignore if capture is already released or element detached.
      }
    }
    activePointerIdRef.current = undefined
    setScrubbing(false)
    setScrubTime(undefined)
  }, [])

  useEffect(() => {
    resetScrub()
  }, [video, videoId, resetScrub])

  useEffect(() => {
    if (!video) return
    video.addEventListener('emptied', resetScrub)
    video.addEventListener('loadstart', resetScrub)
    return () => {
      video.removeEventListener('emptied', resetScrub)
      video.removeEventListener('loadstart', resetScrub)
    }
  }, [video, resetScrub])

  useEffect(() => {
    if (!video) {
      setNativePip(false)
      setNativePipSupported(false)
      return
    }
    const sync = () => {
      setNativePip(isVideoInPip(video))
      setNativePipSupported(isPipSupported(video))
    }
    sync()
    return subscribeVideoPip(video, sync)
  }, [video])

  const setAdjustingState = useCallback((next: boolean) => {
    if (!next) {
      stopDragRef.current?.()
      stopDragRef.current = undefined
      setAdjusting(false)
      return
    }
    setAdjusting(true)
    if (stopDragRef.current) return
    const targetWin = video?.ownerDocument.defaultView ?? hostWindowRef.current
    const stop = () => {
      stopDragRef.current?.()
      stopDragRef.current = undefined
      setAdjusting(false)
    }
    targetWin.addEventListener('pointerup', stop)
    targetWin.addEventListener('pointercancel', stop)
    stopDragRef.current = () => {
      targetWin.removeEventListener('pointerup', stop)
      targetWin.removeEventListener('pointercancel', stop)
    }
  }, [video])

  useEffect(() => () => {
    stopDragRef.current?.()
    stopDragRef.current = undefined
  }, [])

  const playing = video !== undefined && !state.ended
  const duration = Number.isFinite(state.duration) && state.duration > 0
    ? state.duration
    : (video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0)
  const currentTime = Math.max(0, Math.min(duration || Number.MAX_SAFE_INTEGER, state.currentTime))
  const displayTime = scrubbing && scrubTime !== undefined ? scrubTime : currentTime
  const progress = duration > 0 ? Math.max(0, Math.min(1, displayTime / duration)) : 0
  const total = formatClockSeconds(clockLength(duration, lengthSeconds))
  const showShortTimeline = isShort && video !== undefined && !isLive
  const classes = [
    playing || isShort ? 'washed' : undefined,
    isShort ? 'short' : undefined,
    adjusting || scrubbing ? 'adjusting' : undefined,
    revealed ? 'revealed' : undefined,
  ].filter(Boolean).join(' ') || undefined

  const seekToTime = (nextTime: number) => {
    if (!video || !(duration > 0)) return
    video.currentTime = Math.max(0, Math.min(duration, nextTime))
  }

  const seekToPointer = (event: TargetedPointerEvent<HTMLDivElement>) => {
    if (!video || !(duration > 0)) return
    const box = event.currentTarget.getBoundingClientRect()
    if (!(box.width > 0)) return
    const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
    const nextTime = ratio * duration
    setScrubTime(nextTime)
    video.currentTime = nextTime
  }

  const finishScrub = (event: TargetedPointerEvent<HTMLDivElement>) => {
    const target = event.currentTarget
    if (target.hasPointerCapture?.(event.pointerId)) {
      try {
        target.releasePointerCapture(event.pointerId)
      } catch {
        // Ignore if capture was already released.
      }
    }
    resetScrub()
  }

  const onShortProgressKeyDown = (event: TargetedKeyboardEvent<HTMLDivElement>) => {
    if (!(duration > 0)) return
    const baseTime = scrubbing && scrubTime !== undefined
      ? scrubTime
      : (video && Number.isFinite(video.currentTime) ? video.currentTime : currentTime)
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      event.stopPropagation()
      seekToTime(baseTime - 5)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      event.stopPropagation()
      seekToTime(baseTime + 5)
    } else if (event.key === 'Home') {
      event.preventDefault()
      event.stopPropagation()
      seekToTime(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      event.stopPropagation()
      seekToTime(duration)
    }
  }

  const pipAvailable = canDocumentPip || (video !== undefined && nativePipSupported)
  const pipActive = canDocumentPip ? inDocumentPip : nativePip
  const togglePip = () => {
    if (canDocumentPip && onToggleDocumentPip) {
      onToggleDocumentPip()
      return
    }
    if (video && nativePipSupported) void toggleVideoPip(video)
  }

  const playButton = playing
    ? (
      <button
        type='button'
        className='play'
        aria-label={state.paused ? 'Play' : 'Pause'}
        aria-keyshortcuts='k'
        title={state.paused ? 'Play (k)' : 'Pause (k)'}
        onClick={() => {
          if (state.paused) {
            void video.play().catch(() => {})
            return
          }
          onUserPause?.()
          video.pause()
        }}
      >
        {state.paused ? <Play size={42} fill='currentColor' strokeWidth={0} /> : <Pause size={42} fill='currentColor' strokeWidth={0} />}
      </button>
    )
    : undefined

  return (
    <>
      <div css={style} className={classes} data-miniplayer-controls>
        <button type='button' className='expand' aria-label='Expand' aria-keyshortcuts='i' title='Expand (i)' onClick={onExpand}>
          <ExpandIcon />
        </button>
        {isShort ? <ShortActions inDocumentPip={inDocumentPip} revealed={revealed} /> : undefined}
        {isShort
          ? (
            <div className='top-actions'>
              <button
                type='button'
                className='top-btn autoplay-switch'
                role='switch'
                aria-label='Autoplay'
                aria-checked={shortsAutoplay}
                title={shortsAutoplay ? 'Autoplay is on' : 'Autoplay is off'}
                onClick={() => onShortsAutoplay?.(!shortsAutoplay)}
              >
                <span className='autoplay-track'>
                  <span className='autoplay-knob'>
                    {shortsAutoplay ? <Play size={9} fill='currentColor' strokeWidth={0} /> : <Pause size={9} fill='currentColor' strokeWidth={0} />}
                  </span>
                </span>
              </button>
              {hasCaptions && onToggleCaption
                ? (() => {
                    const cc = captionControlCopy(captionEnabled)
                    return (
                      <button
                        type='button'
                        className='top-btn caption-toggle'
                        aria-label={cc.label}
                        aria-pressed={captionEnabled}
                        aria-keyshortcuts={cc.shortcut}
                        title={cc.title}
                        onClick={onToggleCaption}
                      >
                        {captionEnabled ? <Captions size={20} strokeWidth={2} /> : <CaptionsOff size={20} strokeWidth={2} />}
                      </button>
                    )
                  })()
                : undefined}
              {pipAvailable
                ? (
                  <button
                    type='button'
                    className='top-btn pip-toggle'
                    aria-label={pipActive ? 'Exit picture in picture' : 'Picture in picture'}
                    aria-pressed={pipActive}
                    title={pipActive ? 'Exit picture in picture' : 'Picture in picture'}
                    onClick={togglePip}
                  >
                    <PictureInPicture2 size={20} strokeWidth={2} />
                  </button>
                )
                : undefined}
            </div>
          )
          : undefined}
        <button type='button' className='close' aria-label='Close miniplayer' title='Close miniplayer' onClick={closePlayer}>
          <X size={24} strokeWidth={2} />
        </button>
        {isShort
          ? (
            <div className='shorts-transport'>
              <button
                type='button'
                className='short-nav short-prev'
                aria-label='Previous short'
                title='Previous short'
                disabled={!hasPreviousShort}
                onClick={onPreviousShort}
              >
                <ChevronUp size={22} strokeWidth={2} />
              </button>
              {playButton}
              <button
                type='button'
                className='short-nav short-next'
                aria-label='Next short'
                title='Next short'
                disabled={!hasNextShort}
                onClick={onNextShort}
              >
                <ChevronDown size={22} strokeWidth={2} />
              </button>
            </div>
          )
          : playButton}
        {playing || showShortTimeline
          ? (
            <>
              {/* a live presentation timeline is the stream's own clock, with no duration to show */}
              {isLive ? undefined : <span className='time'>{formatClockSeconds(displayTime)} / {total}</span>}
              {playing
                ? (
                  <VolumeControl
                    video={video}
                    state={state}
                    variant='mini'
                    onAdjustingChange={setAdjustingState}
                    onWheelVolumeChange={onVolumeChange}
                  />
                )
                : undefined}
            </>
          )
          : undefined}
      </div>
      {showShortTimeline
        ? (
          <div
            ref={scrubberRef}
            css={shortsProgressStyle}
            className={scrubbing ? 'shorts-scrubber scrubbing' : 'shorts-scrubber'}
            data-shorts-progress='true'
            role='slider'
            tabIndex={duration > 0 ? 0 : -1}
            aria-label='Playback progress'
            aria-orientation='horizontal'
            aria-disabled={duration > 0 ? undefined : 'true'}
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(displayTime)}
            aria-valuetext={`${formatClockSeconds(displayTime)} of ${total}`}
            onClick={(event: TargetedMouseEvent<HTMLDivElement>) => event.stopPropagation()}
            onKeyDown={onShortProgressKeyDown}
            onPointerDown={(event: TargetedPointerEvent<HTMLDivElement>) => {
              if (event.button !== 0 || !(duration > 0)) return
              event.preventDefault()
              event.stopPropagation()
              activePointerIdRef.current = event.pointerId
              try {
                event.currentTarget.setPointerCapture(event.pointerId)
              } catch {
                // Synthetic or already-ended pointers may lack an active capture target.
              }
              setScrubbing(true)
              seekToPointer(event)
            }}
            onPointerMove={(event: TargetedPointerEvent<HTMLDivElement>) => {
              if (!scrubbing) return
              event.stopPropagation()
              seekToPointer(event)
            }}
            onPointerUp={finishScrub}
            onPointerCancel={finishScrub}
          >
            <div className='track'>
              <div className='fill' style={{ width: `${progress * 100}%` }} />
              <SeekKnob
                handle={seekHandle}
                style={{
                  left: seekHandle.kind === 'default'
                    ? `clamp(0.6rem, ${progress * 100}%, calc(100% - 0.6rem))`
                    : `clamp(1.4rem, ${progress * 100}%, calc(100% - 1.4rem))`,
                }}
              />
            </div>
          </div>
        )
        : undefined}
    </>
  )
}
