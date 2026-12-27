import type { ComponentChildren, TargetedEvent } from 'preact'
import type { Storyboard } from '../frame/storyboard'

import { css } from '@emotion/react'
import { Minus, Pause, Play, Plus, ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import {
  ensureRangeVisible,
  fullTimelineView,
  isTimelineZoomed,
  minTimelineViewSpanMs,
  panTimelineView,
  presetClipRange,
  timeAtViewportRatio,
  timelineDurationPresets,
  timelineRangePercentages,
  timelineZoomLabel,
  wheelZoomFactor,
  zoomTimelineView,
  zoomToClipRange,
  type TimelineView,
} from '../downloads/clip-timeline'
import { clampTrimRange, formatClipLabel, formatTimestamp, isFullRange, MIN_CLIP_MS, parseTimestamp } from '../downloads/trim'
import { bestStoryboard, storyboardFrame } from '../frame/storyboard'
import { getPlayerSession, playerHost, setClipPlaybackSuspended } from '../player/session'

/** Shared styling for the Tally-style clip range editor, filmstrip, stacked handles, minimap, and preview canvas. */
export const clipEditorStyle = css`
  .crop-box {
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
    min-width: 0;
  }

  .crop-box.collapsible {
    padding: 1.1rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-elevated);
  }

  .crop-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    flex-wrap: wrap;
  }

  .crop-toggle {
    display: inline-flex;
    padding: 0.2rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-input);
    gap: 0.2rem;
  }

  .crop-mode-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    height: 2.8rem;
    padding: 0 1.2rem;
    border: none;
    border-radius: 0.6rem;
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: 1.3rem;
    font-weight: 500;
    cursor: pointer;
  }

  .crop-mode-btn[aria-pressed='true'] {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .crop-summary {
    font-size: 1.25rem;
    font-weight: 500;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .crop-preview-stage {
    position: relative;
    width: 100%;
    height: clamp(9.6rem, 15vh, 14.5rem);
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    border-radius: 0.8rem;
    border: 1px solid var(--border-subtle);
    background: #000;
    padding: 0;
  }

  .crop-preview-stage.interactive {
    cursor: pointer;
  }

  .crop-preview-canvas,
  .crop-preview-poster {
    width: auto;
    height: auto;
    max-width: 100%;
    max-height: 100%;
    display: block;
    object-fit: contain;
  }

  .crop-loop-badge {
    position: absolute;
    right: 0.8rem;
    bottom: 0.8rem;
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.3rem 0.8rem;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.72);
    color: #fff;
    font-size: 1.15rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }

  .range-timeline {
    --strip-h: 5.6rem;
    min-width: 0;
    display: flex;
    flex-direction: column;
    font-variant-numeric: tabular-nums;
  }

  .range-zoom {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    min-height: 2.6rem;
    padding-bottom: 0.4rem;
    font-size: 1.2rem;
    color: var(--text-secondary);
  }

  .range-zoom-window {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
    white-space: nowrap;
  }

  .range-zoom-badge {
    padding: 0.1rem 0.6rem;
    border-radius: 999px;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.1rem;
    font-weight: 500;
  }

  .range-zoom-controls {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
    flex: none;
  }

  .range-zoom-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    min-width: 2.6rem;
    height: 2.6rem;
    padding: 0 0.6rem;
    border: none;
    border-radius: 0.6rem;
    background: transparent;
    color: var(--accent);
    font: inherit;
    font-size: 1.2rem;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
  }

  .range-zoom-btn:hover:not(:disabled) {
    background: var(--accent-hover);
  }

  .range-zoom-btn:disabled {
    color: var(--text-tertiary);
    cursor: default;
  }

  .range-strip {
    display: flex;
    position: relative;
    overflow: hidden;
    height: var(--strip-h);
    border-radius: 0.7rem 0.7rem 0 0;
    background: var(--bg-input);
    user-select: none;
    -webkit-user-select: none;
    touch-action: pan-y;
    cursor: pointer;
  }

  .range-strip.pannable {
    cursor: grab;
    touch-action: none;
  }

  .range-strip.panning {
    cursor: grabbing;
  }

  .range-strip-cell {
    position: relative;
    flex: 1;
    min-width: 0;
    height: 100%;
    overflow: hidden;
    display: grid;
    place-items: center;
    font-size: 1.1rem;
    font-weight: 500;
    color: var(--text-secondary);
    border-right: 1px solid rgba(0, 0, 0, 0.55);
  }

  .range-strip-cell:last-of-type {
    border-right: none;
  }

  .strip-frame {
    position: absolute;
    left: 50%;
    top: 0;
    transform: translateX(-50%);
    height: var(--strip-h);
    overflow: hidden;
    pointer-events: none;
  }

  .strip-frame img {
    position: absolute;
    left: 0;
    top: 0;
    max-width: none;
    max-height: none;
    display: block;
    pointer-events: none;
  }

  .range-scrim {
    position: absolute;
    inset-block: 0;
    background: rgba(7, 7, 10, 0.58);
    pointer-events: none;
  }

  .range-window {
    position: absolute;
    inset-block: 0;
    min-width: 2px;
    border-block: 2px solid var(--accent);
    border-left: 2px solid var(--accent);
    border-right: 2px solid var(--accent);
    box-sizing: border-box;
    pointer-events: none;
  }

  .range-window.open-left {
    border-left-width: 0;
  }

  .range-window.open-right {
    border-right-width: 0;
  }

  .range-playhead {
    position: absolute;
    inset-block: 0;
    width: 0.2rem;
    background: var(--text-on-media);
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45);
    transform: translateX(-50%);
    pointer-events: none;
    z-index: 2;
  }

  .range-handles {
    display: grid;
    margin: -1.1rem -0.7rem 0.2rem;
    position: relative;
    z-index: 3;
  }

  .range-handle-input {
    appearance: none;
    -webkit-appearance: none;
    width: 100%;
    height: 2.2rem;
    margin: 0;
    padding: 0;
    border: 0;
    min-width: 0;
    cursor: ew-resize;
    touch-action: none;
    background: linear-gradient(var(--border-strong), var(--border-strong)) center / calc(100% - 1.4rem) 0.3rem no-repeat;
  }

  .range-handle-input:focus-visible {
    outline: none;
  }

  .range-handle-input::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 1.4rem;
    height: 1.6rem;
    border: 1px solid var(--bg-base);
    border-radius: 0.4rem;
    background: var(--accent);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4);
  }

  .range-handle-input::-moz-range-thumb {
    width: 1.3rem;
    height: 1.5rem;
    border: 1px solid var(--bg-base);
    border-radius: 0.4rem;
    background: var(--accent);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4);
  }

  .range-handle-input:focus-visible::-webkit-slider-thumb {
    outline: 2px solid var(--text-primary);
    outline-offset: 2px;
  }

  .range-handle-input:focus-visible::-moz-range-thumb {
    outline: 2px solid var(--text-primary);
    outline-offset: 2px;
  }

  .range-minimap {
    position: relative;
    height: 1.2rem;
    margin: 0.2rem 0 0.2rem;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg-input);
    cursor: pointer;
    touch-action: none;
    overflow: hidden;
  }

  .range-minimap-clip {
    position: absolute;
    inset-block: 0.2rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--accent) 45%, transparent);
    pointer-events: none;
  }

  .range-minimap-thumb {
    position: absolute;
    inset-block: 0.1rem;
    min-width: 2.8rem;
    border-radius: 999px;
    background: var(--border-strong);
    border: 1px solid var(--text-tertiary);
    box-sizing: border-box;
    cursor: grab;
  }

  .range-minimap-thumb:active {
    cursor: grabbing;
  }

  .crop-fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1.2rem;
  }

  .crop-field {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    min-width: 0;
  }

  .crop-field-label {
    font-size: 1.25rem;
    font-weight: 500;
    color: var(--text-primary);
  }

  .crop-input {
    width: 100%;
    min-width: 0;
    height: 3.6rem;
    padding: 0 0.8rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.45rem;
    font-weight: 500;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }

  .crop-input:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .crop-time-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem;
  }

  .nudge-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 2.8rem;
    height: 2.6rem;
    padding: 0 0.6rem;
    border: 1px solid var(--border);
    border-radius: 0.6rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.2rem;
    font-weight: 500;
    cursor: pointer;
  }

  .nudge-btn:hover:not(:disabled) {
    background: var(--bg-chip-hover);
  }

  .nudge-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .playhead-btn {
    min-width: 0;
    height: 2.6rem;
    padding: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    border: none;
    border-radius: 0.6rem;
    background: transparent;
    color: var(--accent);
    font: inherit;
    font-size: 1.2rem;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
  }

  .playhead-btn:hover:not(:disabled) {
    background: var(--accent-hover);
  }

  .playhead-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .range-presets {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem;
  }

  .preset-btn {
    height: 2.8rem;
    padding: 0 1rem;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--bg-chip);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.2rem;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .preset-btn:hover:not(:disabled) {
    background: var(--bg-chip-hover);
  }

  .preset-btn[aria-pressed='true'],
  .preset-btn[aria-pressed='true']:hover {
    background: var(--bg-inverse);
    color: var(--text-inverse);
    border-color: var(--bg-inverse);
  }

  .crop-actions {
    display: flex;
    align-items: center;
    gap: 0.8rem;
  }

  .preview-btn {
    flex: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.6rem;
    height: 3.6rem;
    padding: 0 1.4rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.35rem;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s ease;
  }

  .preview-btn:hover:not(:disabled) {
    background: var(--bg-chip-hover);
  }

  .preview-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  @media (max-width: 520px) {
    .range-timeline {
      --strip-h: 4.8rem;
    }

    .crop-fields {
      gap: 0.8rem;
    }

    .preset-btn {
      padding: 0 0.8rem;
      font-size: 1.15rem;
    }
  }
`

type SavedWatchState = {
  currentTime: number
  wasPlaying: boolean
}

/**
 * Coordinates live Watch player scrubbing and looping clip preview playback for modal editors,
 * capturing and restoring playhead position, play/pause state, and clip-mode suspension cleanly.
 */
export const useWatchClipPreview = ({
  videoId,
  hasWatchPlayer,
  startMs,
  endMs,
}: {
  videoId: string
  hasWatchPlayer: boolean
  startMs: number
  endMs: number
}) => {
  const [playerTimeMs, setPlayerTimeMs] = useState<number | undefined>(undefined)
  const [previewing, setPreviewing] = useState(false)
  const savedWatchStateRef = useRef<SavedWatchState | undefined>(undefined)
  const previewingRef = useRef(false)
  const previewSeqRef = useRef(0)
  const rangeRef = useRef({ startMs, endMs })
  const prevStartMsRef = useRef(startMs)
  const restoreWatchStateRef = useRef<() => void>(() => {})

  rangeRef.current = { startMs, endMs }

  const captureWatchState = (videoEl: HTMLVideoElement) => {
    if (savedWatchStateRef.current !== undefined) return
    savedWatchStateRef.current = {
      currentTime: Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0,
      wasPlaying: !videoEl.paused && !videoEl.ended,
    }
    setClipPlaybackSuspended(true)
  }

  const restoreWatchState = () => {
    previewSeqRef.current += 1
    previewingRef.current = false
    setPreviewing(false)
    const saved = savedWatchStateRef.current
    savedWatchStateRef.current = undefined
    if (!saved) {
      if (getPlayerSession().videoId === videoId) setClipPlaybackSuspended(false)
      return
    }
    if (getPlayerSession().videoId !== videoId) return
    const videoEl = playerHost().querySelector('video')
    if (videoEl) {
      const targetTime = Number.isFinite(videoEl.duration)
        ? Math.max(0, Math.min(saved.currentTime, videoEl.duration))
        : Math.max(0, saved.currentTime)
      if (saved.wasPlaying) {
        videoEl.currentTime = targetTime
        void videoEl.play().catch(() => {})
      } else {
        videoEl.pause()
        videoEl.currentTime = targetTime
      }
    }
    setClipPlaybackSuspended(false)
  }
  restoreWatchStateRef.current = restoreWatchState

  useEffect(() => {
    if (!hasWatchPlayer) {
      previewSeqRef.current += 1
      savedWatchStateRef.current = undefined
      previewingRef.current = false
      setPlayerTimeMs(undefined)
      setPreviewing(false)
      return
    }
    const videoEl = playerHost().querySelector('video')
    if (!videoEl) return
    const loopToStart = () => {
      const { startMs: curStart, endMs: curEnd } = rangeRef.current
      if (curEnd <= curStart) return
      videoEl.currentTime = curStart / 1000
      if (videoEl.paused) void videoEl.play().catch(() => {})
    }
    const syncTime = () => {
      const currentMs = Math.round(videoEl.currentTime * 1000)
      setPlayerTimeMs(currentMs)
      const { startMs: curStart, endMs: curEnd } = rangeRef.current
      if (
        previewingRef.current
        && !videoEl.seeking
        && curEnd > curStart
        && currentMs >= curEnd - 50
        && Math.abs(currentMs - curStart) > 50
      ) {
        loopToStart()
      }
    }
    const onEnded = () => {
      if (previewingRef.current) loopToStart()
    }
    syncTime()
    videoEl.addEventListener('timeupdate', syncTime)
    videoEl.addEventListener('seeked', syncTime)
    videoEl.addEventListener('ended', onEnded)
    return () => {
      videoEl.removeEventListener('timeupdate', syncTime)
      videoEl.removeEventListener('seeked', syncTime)
      videoEl.removeEventListener('ended', onEnded)
    }
  }, [hasWatchPlayer, previewing])

  // Keep an active preview loop coherent when range handles or typed timestamps change.
  useEffect(() => {
    const startChanged = prevStartMsRef.current !== startMs
    prevStartMsRef.current = startMs
    if (!hasWatchPlayer || !previewingRef.current) return
    const videoEl = playerHost().querySelector('video')
    if (!videoEl || endMs <= startMs) return
    const currentMs = videoEl.currentTime * 1000
    if (startChanged || currentMs >= endMs - 50) {
      videoEl.currentTime = startMs / 1000
      if (videoEl.paused) void videoEl.play().catch(() => {})
    }
  }, [hasWatchPlayer, startMs, endMs])

  useEffect(() => () => {
    restoreWatchStateRef.current()
  }, [videoId])

  const scrubPreview = (targetMs: number) => {
    if (!hasWatchPlayer || previewingRef.current) return
    const videoEl = playerHost().querySelector('video')
    if (!videoEl || !Number.isFinite(videoEl.duration)) return
    captureWatchState(videoEl)
    videoEl.currentTime = Math.max(0, Math.min(videoEl.duration, targetMs / 1000))
  }

  const togglePreview = (previewStartMs = startMs) => {
    const videoEl = playerHost().querySelector('video')
    if (!videoEl) return
    if (previewingRef.current) {
      restoreWatchState()
      return
    }
    captureWatchState(videoEl)
    const seq = ++previewSeqRef.current
    previewingRef.current = true
    prevStartMsRef.current = previewStartMs
    videoEl.currentTime = previewStartMs / 1000
    setPreviewing(true)
    void videoEl.play().catch(() => {
      if (previewSeqRef.current === seq) restoreWatchState()
    })
  }

  return {
    playerTimeMs,
    previewing,
    restoreWatchState,
    restoreWatchStateRef,
    scrubPreview,
    togglePreview,
  }
}

export type ClipRangeEditorProps = {
  videoId: string
  idPrefix: string
  toggleLabel: string
  offLabel: string
  onLabel: string
  onIcon?: ComponentChildren
  enabled: boolean
  onToggleEnabled: (enabled: boolean) => void
  collapsible?: boolean
  durationMs: number
  startMs: number
  endMs: number
  hasWatchPlayer: boolean
  thumbnail?: string | null
  storyboards?: readonly Storyboard[]
  showPreviewStage?: boolean
  showPreviewButton?: boolean
  playerTimeMs?: number
  previewing: boolean
  onChangeRange: (startMs: number, endMs: number, scrubTargetMs?: number) => void
  onTogglePreview: () => void
  onReset?: () => void
}

const initialViewFor = (durationMs: number, startMs: number, endMs: number): TimelineView => {
  if (durationMs > 0 && endMs > startMs && !isFullRange({ startMs, endMs }, durationMs)) {
    return zoomToClipRange(durationMs, { startMs, endMs })
  }
  return fullTimelineView(durationMs)
}

/**
 * Shared range-selection widget for clipping downloads and share links:
 * renders an optional live preview canvas, storyboard filmstrip with scroll-to-zoom and pan minimap,
 * stacked start/end handles, timestamp fields with -/Playhead/+ controls, and duration presets.
 */
export const ClipRangeEditor = ({
  videoId,
  idPrefix,
  toggleLabel,
  offLabel,
  onLabel,
  onIcon,
  enabled,
  onToggleEnabled,
  collapsible = true,
  durationMs,
  startMs,
  endMs,
  hasWatchPlayer,
  thumbnail,
  storyboards,
  showPreviewStage,
  showPreviewButton = true,
  playerTimeMs,
  previewing,
  onChangeRange,
  onTogglePreview,
  onReset,
}: ClipRangeEditorProps) => {
  const [startDraft, setStartDraft] = useState(() => formatTimestamp(startMs))
  const [endDraft, setEndDraft] = useState(() => formatTimestamp(endMs))
  const [hasLiveFrame, setHasLiveFrame] = useState(false)
  const [spriteError, setSpriteError] = useState(false)
  const [panning, setPanning] = useState(false)
  const [view, setView] = useState<TimelineView>(() => initialViewFor(durationMs, startMs, endMs))

  const timelineRef = useRef<HTMLDivElement>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const minimapRef = useRef<HTMLDivElement>(null)
  const previewCanvasRef = useRef<HTMLCanvasElement>(null)
  const viewRef = useRef(view)
  const durationRef = useRef(durationMs)
  const dragPanRef = useRef<{ pointerId: number, startX: number, startView: TimelineView, moved: boolean } | undefined>(undefined)
  const minimapDragRef = useRef<{ pointerId: number, startX: number, startView: TimelineView } | undefined>(undefined)
  const handleDragViewRef = useRef<TimelineView | undefined>(undefined)

  viewRef.current = view
  durationRef.current = durationMs

  const active = collapsible ? enabled : true
  const board = storyboards ? bestStoryboard([...storyboards]) : undefined
  const boardUrl = board?.templateUrl
  const renderPreviewStage = showPreviewStage ?? (hasWatchPlayer || Boolean(thumbnail))

  // A deferred reset after editing one field can erase the next keystroke in the other.
  useLayoutEffect(() => setStartDraft(formatTimestamp(startMs)), [startMs])
  useLayoutEffect(() => setEndDraft(formatTimestamp(endMs)), [endMs])

  useEffect(() => {
    setSpriteError(false)
  }, [boardUrl])

  useEffect(() => {
    setView(initialViewFor(durationMs, startMs, endMs))
    // Reset only when switching videos or resolving a new duration, never on handle drags.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId, durationMs])

  // Native non-passive wheel listener so scroll-to-zoom cancels dialog scrolling only while zooming/zoomed.
  useEffect(() => {
    const node = timelineRef.current
    if (!active || !node) return
    const onWheel = (event: WheelEvent) => {
      const total = durationRef.current
      if (total <= 0) return
      const current = viewRef.current
      const currentSpan = current.endMs - current.startMs
      const minSpan = minTimelineViewSpanMs(total)
      const zoomed = isTimelineZoomed(current, total)

      if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || (event.shiftKey && event.deltaY !== 0)) {
        if (!zoomed) return
        event.preventDefault()
        const stripWidth = Math.max(120, stripRef.current?.getBoundingClientRect().width ?? 360)
        const rawDelta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
        const deltaMs = (rawDelta / stripWidth) * currentSpan
        setView((prev) => panTimelineView(prev, deltaMs, durationRef.current))
        return
      }

      if (event.deltaY === 0) return
      const factor = wheelZoomFactor(event.deltaY, event.deltaMode)
      if (factor === 1) return
      const canZoomIn = factor > 1 && currentSpan > minSpan + 1
      const canZoomOut = factor < 1 && zoomed
      if (!canZoomIn && !canZoomOut) return

      event.preventDefault()
      const rect = stripRef.current?.getBoundingClientRect()
      const anchorRatio = rect && rect.width > 0
        ? Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
        : 0.5
      setView((prev) => zoomTimelineView(prev, durationRef.current, factor, anchorRatio))
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      node.removeEventListener('wheel', onWheel)
    }
  }, [active])

  // Paint the live, paused, or scrubbed Watch player frame inside the editor so the clip remains visible over the backdrop.
  useEffect(() => {
    if (!active || !renderPreviewStage || !hasWatchPlayer) {
      setHasLiveFrame(false)
      return
    }
    const videoEl = playerHost().querySelector('video')
    const canvas = previewCanvasRef.current
    if (!videoEl || !canvas) {
      setHasLiveFrame(false)
      return
    }

    let mounted = true
    let rafId: number | undefined

    const drawFrame = () => {
      if (!mounted) return
      const vw = videoEl.videoWidth
      const vh = videoEl.videoHeight
      if (vw <= 0 || vh <= 0 || videoEl.readyState < 2) return

      const maxSide = 640
      const scale = Math.min(1, maxSide / Math.max(vw, vh))
      const targetWidth = Math.max(1, Math.round(vw * scale))
      const targetHeight = Math.max(1, Math.round(vh * scale))
      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width = targetWidth
        canvas.height = targetHeight
      }

      const ctx = canvas.getContext('2d')
      if (!ctx) return
      try {
        ctx.drawImage(videoEl, 0, 0, targetWidth, targetHeight)
        setHasLiveFrame(true)
      } catch {
        setHasLiveFrame(false)
      }
    }

    const stopRaf = () => {
      if (rafId !== undefined) {
        cancelAnimationFrame(rafId)
        rafId = undefined
      }
    }

    const tick = () => {
      if (!mounted || videoEl.paused || videoEl.ended) {
        rafId = undefined
        return
      }
      drawFrame()
      rafId = requestAnimationFrame(tick)
    }

    const startRaf = () => {
      if (rafId === undefined && !videoEl.paused && !videoEl.ended) {
        rafId = requestAnimationFrame(tick)
      }
    }

    const handlePauseOrEnd = () => {
      stopRaf()
      drawFrame()
    }

    drawFrame()
    startRaf()

    videoEl.addEventListener('play', startRaf)
    videoEl.addEventListener('playing', startRaf)
    videoEl.addEventListener('pause', handlePauseOrEnd)
    videoEl.addEventListener('ended', handlePauseOrEnd)
    videoEl.addEventListener('seeked', drawFrame)
    videoEl.addEventListener('timeupdate', drawFrame)
    videoEl.addEventListener('loadeddata', drawFrame)
    videoEl.addEventListener('loadedmetadata', drawFrame)
    videoEl.addEventListener('resize', drawFrame)

    return () => {
      mounted = false
      stopRaf()
      videoEl.removeEventListener('play', startRaf)
      videoEl.removeEventListener('playing', startRaf)
      videoEl.removeEventListener('pause', handlePauseOrEnd)
      videoEl.removeEventListener('ended', handlePauseOrEnd)
      videoEl.removeEventListener('seeked', drawFrame)
      videoEl.removeEventListener('timeupdate', drawFrame)
      videoEl.removeEventListener('loadeddata', drawFrame)
      videoEl.removeEventListener('loadedmetadata', drawFrame)
      videoEl.removeEventListener('resize', drawFrame)
    }
  }, [active, renderPreviewStage, hasWatchPlayer, videoId])

  const applyRange = (nextStart: number, nextEnd: number, scrubTargetMs?: number, reveal = false) => {
    if (durationMs <= 0) return
    const clamped = clampTrimRange(nextStart, nextEnd, durationMs, MIN_CLIP_MS)
    setStartDraft(formatTimestamp(clamped.startMs))
    setEndDraft(formatTimestamp(clamped.endMs))
    onChangeRange(clamped.startMs, clamped.endMs, scrubTargetMs)
    if (reveal) {
      setView((prev) => ensureRangeVisible(prev, durationMs, clamped))
    }
  }

  const commitStartDraft = (raw = startDraft) => {
    const parsed = parseTimestamp(raw, durationMs)
    if (parsed === undefined) {
      setStartDraft(formatTimestamp(startMs))
      return
    }
    const minSpan = Math.min(durationMs, MIN_CLIP_MS)
    const maxStart = Math.max(0, durationMs - minSpan)
    const nextStart = Math.min(parsed, maxStart)
    const nextEnd = nextStart > endMs - minSpan ? Math.min(durationMs, nextStart + minSpan) : endMs
    applyRange(nextStart, nextEnd, nextStart, true)
  }

  const commitEndDraft = (raw = endDraft) => {
    const parsed = parseTimestamp(raw, durationMs)
    if (parsed === undefined) {
      setEndDraft(formatTimestamp(endMs))
      return
    }
    const minEnd = Math.min(durationMs, MIN_CLIP_MS)
    const nextEnd = Math.max(parsed, minEnd)
    const nextStart = nextEnd < startMs + minEnd ? Math.max(0, nextEnd - minEnd) : startMs
    applyRange(nextStart, nextEnd, nextEnd, true)
  }

  const adjustHandle = (side: 'start' | 'end', rawValue: number, reveal = false) => {
    if (!Number.isFinite(rawValue) || durationMs <= 0) return
    const snapped = rawValue >= durationMs - 1 ? durationMs : Math.round(rawValue / 1000) * 1000
    const clipSpan = Math.max(MIN_CLIP_MS, endMs - startMs)
    if (side === 'start') {
      if (endMs < view.startMs) {
        const nextStart = Math.max(0, Math.min(durationMs - MIN_CLIP_MS, snapped))
        const nextEnd = Math.min(durationMs, nextStart + clipSpan)
        applyRange(nextStart, nextEnd, nextStart, reveal)
        return
      }
      const nextStart = Math.max(0, Math.min(snapped, Math.max(0, endMs - MIN_CLIP_MS)))
      applyRange(nextStart, endMs, nextStart, reveal)
      return
    }
    if (startMs > view.endMs) {
      const nextEnd = Math.max(MIN_CLIP_MS, Math.min(durationMs, snapped))
      const nextStart = Math.max(0, nextEnd - clipSpan)
      applyRange(nextStart, nextEnd, nextEnd, reveal)
      return
    }
    const nextEnd = Math.max(Math.min(durationMs, startMs + MIN_CLIP_MS), Math.min(durationMs, snapped))
    applyRange(startMs, nextEnd, nextEnd, reveal)
  }

  const onHandleKeyDown = (side: 'start' | 'end', event: KeyboardEvent) => {
    if (durationMs <= 0) return
    const step = event.shiftKey ? 10_000 : 1_000
    const current = side === 'start' ? startMs : endMs
    let next: number | undefined
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = current - step
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = current + step
    else if (event.key === 'PageDown') next = current - 10_000
    else if (event.key === 'PageUp') next = current + 10_000
    else if (event.key === 'Home') next = view.startMs
    else if (event.key === 'End') next = view.endMs
    if (next === undefined) return
    event.preventDefault()
    adjustHandle(side, Math.max(0, Math.min(durationMs, next)), true)
  }

  const onStripPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || durationMs <= 0) return
    const strip = stripRef.current
    if (!strip) return
    try {
      strip.setPointerCapture(event.pointerId)
    } catch {}
    dragPanRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startView: viewRef.current,
      moved: false,
    }
  }

  const onStripPointerMove = (event: PointerEvent) => {
    const drag = dragPanRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const dx = event.clientX - drag.startX
    if (!isTimelineZoomed(drag.startView, durationMs)) return
    if (!drag.moved && Math.abs(dx) < 5) return
    if (!drag.moved) {
      drag.moved = true
      setPanning(true)
    }
    const stripWidth = Math.max(1, stripRef.current?.getBoundingClientRect().width ?? 1)
    const deltaMs = -(dx / stripWidth) * (drag.startView.endMs - drag.startView.startMs)
    setView(panTimelineView(drag.startView, deltaMs, durationMs))
  }

  const onStripPointerUp = (event: PointerEvent) => {
    const drag = dragPanRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragPanRef.current = undefined
    setPanning(false)
    if (drag.moved) return
    const strip = stripRef.current
    if (!strip || durationMs <= 0) return
    const rect = strip.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
    const clickMs = timeAtViewportRatio(viewRef.current, ratio, durationMs)
    if (Math.abs(clickMs - startMs) <= Math.abs(clickMs - endMs)) {
      adjustHandle('start', clickMs)
    } else {
      adjustHandle('end', clickMs)
    }
  }

  const onMinimapPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || durationMs <= 0) return
    const minimap = minimapRef.current
    if (!minimap) return
    const rect = minimap.getBoundingClientRect()
    if (rect.width <= 0) return
    try {
      minimap.setPointerCapture(event.pointerId)
    } catch {}
    const current = viewRef.current
    const span = current.endMs - current.startMs
    const clickRatio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
    const targetStart = clickRatio * durationMs - span / 2
    const centered = panTimelineView(current, targetStart - current.startMs, durationMs)
    const clickedThumb = (event.target as HTMLElement | null)?.dataset.minimapThumb === 'true'
    const baseView = clickedThumb ? current : centered
    if (!clickedThumb) setView(centered)
    minimapDragRef.current = { pointerId: event.pointerId, startX: event.clientX, startView: baseView }
  }

  const onMinimapPointerMove = (event: PointerEvent) => {
    const drag = minimapDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const minimap = minimapRef.current
    if (!minimap || durationMs <= 0) return
    const rect = minimap.getBoundingClientRect()
    if (rect.width <= 0) return
    const dx = event.clientX - drag.startX
    const deltaMs = (dx / rect.width) * durationMs
    setView(panTimelineView(drag.startView, deltaMs, durationMs))
  }

  const onMinimapPointerUp = (event: PointerEvent) => {
    if (minimapDragRef.current?.pointerId === event.pointerId) {
      minimapDragRef.current = undefined
    }
  }

  const zoomed = isTimelineZoomed(view, durationMs)
  const viewSpan = Math.max(1, view.endMs - view.startMs)
  const minSpan = minTimelineViewSpanMs(durationMs)
  const canZoomIn = durationMs > 0 && viewSpan > minSpan + 1
  const canZoomOut = zoomed
  const handleView = handleDragViewRef.current ?? view
  const rangeOverlay = timelineRangePercentages(view, { startMs, endMs })
  const isFull = isFullRange({ startMs, endMs }, durationMs)
  const aspect = board ? board.thumbnailWidth / board.thumbnailHeight : 16 / 9
  const showFrames = Boolean(board && !spriteError)
  const cellCount = showFrames ? (aspect < 1 ? 9 : 7) : 4
  const presets = timelineDurationPresets(durationMs)
  const clipDurationMs = Math.max(0, endMs - startMs)
  const playheadPct = playerTimeMs !== undefined && playerTimeMs >= view.startMs && playerTimeMs <= view.endMs
    ? ((playerTimeMs - view.startMs) / viewSpan) * 100
    : undefined

  const minimapClipLeftPct = durationMs > 0 ? Math.max(0, Math.min(100, (startMs / durationMs) * 100)) : 0
  const minimapClipWidthPct = durationMs > 0 ? Math.max(0.5, Math.min(100 - minimapClipLeftPct, (clipDurationMs / durationMs) * 100)) : 100
  const minimapThumbLeftPct = durationMs > 0 ? Math.max(0, Math.min(100, (view.startMs / durationMs) * 100)) : 0
  const minimapThumbWidthPct = durationMs > 0 ? Math.max(1, Math.min(100 - minimapThumbLeftPct, (viewSpan / durationMs) * 100)) : 100

  const startHandleValue = Math.max(handleView.startMs, Math.min(handleView.endMs, startMs))
  const endHandleValue = Math.max(handleView.startMs, Math.min(handleView.endMs, endMs))

  const zoomAnchorMs = (startMs + endMs) / 2
  const zoomAnchorRatio = zoomAnchorMs >= view.startMs && zoomAnchorMs <= view.endMs
    ? (zoomAnchorMs - view.startMs) / viewSpan
    : 0.5

  const resetAll = () => {
    setView(fullTimelineView(durationMs))
    if (onReset) onReset()
    else applyRange(0, durationMs, 0)
  }

  return (
    <div className={collapsible ? 'crop-box collapsible' : 'crop-box'}>
      {collapsible
        ? (
          <div className='crop-head'>
            <div className='crop-toggle' role='group' aria-label={toggleLabel}>
              <button
                type='button'
                className='crop-mode-btn'
                aria-pressed={!enabled}
                onClick={() => onToggleEnabled(false)}
              >
                {offLabel}
              </button>
              <button
                type='button'
                className='crop-mode-btn'
                aria-pressed={enabled}
                onClick={() => onToggleEnabled(true)}
              >
                {onIcon}
                {onLabel}
              </button>
            </div>
            {active
              ? (
                <span className='crop-summary'>
                  Clip: {formatClipLabel({ startMs, endMs })} ({formatTimestamp(clipDurationMs)})
                </span>
              )
              : undefined}
          </div>
        )
        : undefined}

      {active
        ? (
          <>
            {renderPreviewStage && (hasWatchPlayer || thumbnail)
              ? (
                <div
                  className={hasWatchPlayer ? 'crop-preview-stage interactive' : 'crop-preview-stage'}
                  data-crop-preview='true'
                  role={hasWatchPlayer ? 'button' : undefined}
                  tabIndex={hasWatchPlayer ? 0 : undefined}
                  aria-label={hasWatchPlayer ? (previewing ? 'Pause video preview' : 'Play video preview') : undefined}
                  aria-hidden={hasWatchPlayer ? undefined : 'true'}
                  onClick={hasWatchPlayer ? onTogglePreview : undefined}
                  onKeyDown={hasWatchPlayer
                    ? (event: KeyboardEvent) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          onTogglePreview()
                        }
                      }
                    : undefined}
                >
                  {hasWatchPlayer
                    ? (
                      <canvas
                        ref={previewCanvasRef}
                        className='crop-preview-canvas'
                        data-crop-preview-canvas='true'
                        data-has-frame={hasLiveFrame ? 'true' : 'false'}
                        style={hasLiveFrame ? undefined : { display: 'none' }}
                      />
                    )
                    : undefined}
                  {!hasLiveFrame && thumbnail
                    ? <img className='crop-preview-poster' src={thumbnail} alt='' />
                    : undefined}
                  {previewing && playerTimeMs !== undefined
                    ? <span className='crop-loop-badge'>Looping {formatTimestamp(playerTimeMs)}</span>
                    : undefined}
                </div>
              )
              : undefined}

            <div ref={timelineRef} className='range-timeline' data-crop-slider='true'>
              <div className='range-zoom'>
                <span className='range-zoom-window'>
                  <span data-timeline-window='true'>
                    {formatTimestamp(view.startMs)} to {formatTimestamp(view.endMs)}
                  </span>
                  {zoomed ? <span className='range-zoom-badge'>{timelineZoomLabel(view, durationMs)}</span> : undefined}
                </span>
                <span className='range-zoom-controls'>
                  <button
                    type='button'
                    className='range-zoom-btn'
                    aria-label='Zoom out timeline'
                    disabled={!canZoomOut}
                    onClick={() => setView((prev) => zoomTimelineView(prev, durationMs, 0.5, 0.5))}
                  >
                    <ZoomOut size={14} strokeWidth={1.75} />
                  </button>
                  <button
                    type='button'
                    className='range-zoom-btn'
                    aria-label='Zoom in timeline'
                    disabled={!canZoomIn}
                    onClick={() => setView((prev) => zoomTimelineView(prev, durationMs, 2, zoomAnchorRatio))}
                  >
                    <ZoomIn size={14} strokeWidth={1.75} />
                  </button>
                  {zoomed
                    ? (
                      <button
                        type='button'
                        className='range-zoom-btn'
                        aria-label='Full timeline'
                        onClick={() => setView(fullTimelineView(durationMs))}
                      >
                        Full timeline
                      </button>
                    )
                    : !isFull && durationMs > 30_000
                    ? (
                      <button
                        type='button'
                        className='range-zoom-btn'
                        aria-label='Zoom to clip'
                        onClick={() => setView(zoomToClipRange(durationMs, { startMs, endMs }))}
                      >
                        Zoom in
                      </button>
                    )
                    : undefined}
                </span>
              </div>

              <div
                ref={stripRef}
                className={panning ? 'range-strip pannable panning' : zoomed ? 'range-strip pannable' : 'range-strip'}
                data-timeline-strip='true'
                aria-hidden='true'
                onPointerDown={onStripPointerDown}
                onPointerMove={onStripPointerMove}
                onPointerUp={onStripPointerUp}
                onPointerCancel={onStripPointerUp}
              >
                {Array.from({ length: cellCount }, (_, index) => {
                  const frameTimeMs = view.startMs + (viewSpan * (showFrames ? index + 0.5 : index)) / cellCount
                  const frame = showFrames && board ? storyboardFrame(board, frameTimeMs / 1000) : undefined
                  const col = frame ? Math.round(frame.x / frame.width) : 0
                  const row = frame ? Math.round(frame.y / frame.height) : 0
                  return (
                    <span key={index} className='range-strip-cell'>
                      {frame && board
                        ? (
                          <b className='strip-frame' style={{ width: `calc(var(--strip-h) * ${aspect})` }}>
                            <img
                              alt=''
                              referrerPolicy='no-referrer'
                              draggable={false}
                              src={frame.url}
                              onError={() => setSpriteError(true)}
                              style={{
                                width: `calc(var(--strip-h) * ${board.columns * aspect})`,
                                height: 'auto',
                                transform: `translate(calc(-${col * aspect} * var(--strip-h)), calc(-${row} * var(--strip-h)))`,
                              }}
                            />
                          </b>
                        )
                        : formatTimestamp(frameTimeMs)}
                    </span>
                  )
                })}

                {rangeOverlay.visible
                  ? (
                    <>
                      {rangeOverlay.startPct > 0
                        ? <div className='range-scrim' style={{ left: 0, width: `${rangeOverlay.startPct}%` }} />
                        : undefined}
                      {rangeOverlay.endPct < 100
                        ? <div className='range-scrim' style={{ left: `${rangeOverlay.endPct}%`, width: `${100 - rangeOverlay.endPct}%` }} />
                        : undefined}
                      <div
                        className={`range-window${rangeOverlay.leftVisible ? '' : ' open-left'}${rangeOverlay.rightVisible ? '' : ' open-right'}`}
                        style={{
                          left: `${rangeOverlay.startPct}%`,
                          width: `${Math.max(0, rangeOverlay.endPct - rangeOverlay.startPct)}%`,
                        }}
                      />
                    </>
                  )
                  : <div className='range-scrim' style={{ left: 0, width: '100%' }} />}

                {playheadPct !== undefined
                  ? <span className='range-playhead' style={{ left: `${playheadPct}%` }} />
                  : undefined}
              </div>

              <div className='range-handles'>
                <input
                  type='range'
                  className='range-handle-input'
                  aria-label='Start time'
                  aria-valuetext={formatTimestamp(startMs)}
                  min={Math.round(handleView.startMs)}
                  max={Math.round(handleView.endMs)}
                  step={1}
                  value={Math.round(startHandleValue)}
                  onPointerDown={() => {
                    handleDragViewRef.current = viewRef.current
                  }}
                  onPointerUp={() => {
                    handleDragViewRef.current = undefined
                  }}
                  onPointerCancel={() => {
                    handleDragViewRef.current = undefined
                  }}
                  onBlur={() => {
                    handleDragViewRef.current = undefined
                  }}
                  onKeyDown={(event: KeyboardEvent) => onHandleKeyDown('start', event)}
                  onInput={(event: TargetedEvent<HTMLInputElement>) => {
                    adjustHandle('start', event.currentTarget.valueAsNumber)
                  }}
                />
                <input
                  type='range'
                  className='range-handle-input'
                  aria-label='End time'
                  aria-valuetext={formatTimestamp(endMs)}
                  min={Math.round(handleView.startMs)}
                  max={Math.round(handleView.endMs)}
                  step={1}
                  value={Math.round(endHandleValue)}
                  onPointerDown={() => {
                    handleDragViewRef.current = viewRef.current
                  }}
                  onPointerUp={() => {
                    handleDragViewRef.current = undefined
                  }}
                  onPointerCancel={() => {
                    handleDragViewRef.current = undefined
                  }}
                  onBlur={() => {
                    handleDragViewRef.current = undefined
                  }}
                  onKeyDown={(event: KeyboardEvent) => onHandleKeyDown('end', event)}
                  onInput={(event: TargetedEvent<HTMLInputElement>) => {
                    adjustHandle('end', event.currentTarget.valueAsNumber)
                  }}
                />
              </div>

              {zoomed
                ? (
                  <div
                    ref={minimapRef}
                    className='range-minimap'
                    data-timeline-minimap='true'
                    aria-hidden='true'
                    onPointerDown={onMinimapPointerDown}
                    onPointerMove={onMinimapPointerMove}
                    onPointerUp={onMinimapPointerUp}
                    onPointerCancel={onMinimapPointerUp}
                  >
                    <div
                      className='range-minimap-clip'
                      style={{ left: `${minimapClipLeftPct}%`, width: `${minimapClipWidthPct}%` }}
                    />
                    <div
                      className='range-minimap-thumb'
                      data-minimap-thumb='true'
                      style={{ left: `${minimapThumbLeftPct}%`, width: `${minimapThumbWidthPct}%` }}
                    />
                  </div>
                )
                : undefined}
            </div>

            <div className='crop-fields'>
              <div className='crop-field'>
                <label className='crop-field-label' htmlFor={`${idPrefix}-start-ts`}>Start</label>
                <input
                  id={`${idPrefix}-start-ts`}
                  type='text'
                  className='crop-input'
                  aria-label='Start timestamp'
                  value={startDraft}
                  onInput={(event: TargetedEvent<HTMLInputElement>) => setStartDraft(event.currentTarget.value)}
                  onBlur={(event: TargetedEvent<HTMLInputElement>) => commitStartDraft(event.currentTarget.value)}
                  onKeyDown={(event: TargetedEvent<HTMLInputElement, KeyboardEvent>) => {
                    if (event.key === 'Enter') commitStartDraft(event.currentTarget.value)
                  }}
                />
                <div className='crop-time-row'>
                  <button
                    type='button'
                    className='nudge-btn'
                    aria-label='Decrease start by 1 second'
                    onClick={() => adjustHandle('start', startMs - 1000, true)}
                  >
                    <Minus size={14} strokeWidth={1.75} />
                  </button>
                  {hasWatchPlayer && playerTimeMs !== undefined
                    ? (
                      <button
                        type='button'
                        className='playhead-btn'
                        aria-label='Set start to playhead'
                        onClick={() => adjustHandle('start', Math.min(playerTimeMs, Math.max(0, endMs - MIN_CLIP_MS)), true)}
                      >
                        Playhead
                      </button>
                    )
                    : undefined}
                  <button
                    type='button'
                    className='nudge-btn'
                    aria-label='Increase start by 1 second'
                    onClick={() => adjustHandle('start', Math.min(startMs + 1000, endMs - MIN_CLIP_MS), true)}
                  >
                    <Plus size={14} strokeWidth={1.75} />
                  </button>
                </div>
              </div>

              <div className='crop-field'>
                <label className='crop-field-label' htmlFor={`${idPrefix}-end-ts`}>End</label>
                <input
                  id={`${idPrefix}-end-ts`}
                  type='text'
                  className='crop-input'
                  aria-label='End timestamp'
                  value={endDraft}
                  onInput={(event: TargetedEvent<HTMLInputElement>) => setEndDraft(event.currentTarget.value)}
                  onBlur={(event: TargetedEvent<HTMLInputElement>) => commitEndDraft(event.currentTarget.value)}
                  onKeyDown={(event: TargetedEvent<HTMLInputElement, KeyboardEvent>) => {
                    if (event.key === 'Enter') commitEndDraft(event.currentTarget.value)
                  }}
                />
                <div className='crop-time-row'>
                  <button
                    type='button'
                    className='nudge-btn'
                    aria-label='Decrease end by 1 second'
                    onClick={() => adjustHandle('end', Math.max(endMs - 1000, startMs + MIN_CLIP_MS), true)}
                  >
                    <Minus size={14} strokeWidth={1.75} />
                  </button>
                  {hasWatchPlayer && playerTimeMs !== undefined
                    ? (
                      <button
                        type='button'
                        className='playhead-btn'
                        aria-label='Set end to playhead'
                        onClick={() => adjustHandle('end', Math.max(playerTimeMs, Math.min(durationMs, startMs + MIN_CLIP_MS)), true)}
                      >
                        Playhead
                      </button>
                    )
                    : undefined}
                  <button
                    type='button'
                    className='nudge-btn'
                    aria-label='Increase end by 1 second'
                    onClick={() => adjustHandle('end', Math.min(durationMs, endMs + 1000), true)}
                  >
                    <Plus size={14} strokeWidth={1.75} />
                  </button>
                </div>
              </div>
            </div>

            <div className='range-presets' role='group' aria-label='Clip duration presets'>
              {presets.map((preset) => (
                <button
                  key={preset.ms}
                  type='button'
                  className='preset-btn'
                  aria-pressed={!isFull && Math.abs(clipDurationMs - preset.ms) < 500}
                  onClick={() => {
                    const next = presetClipRange(durationMs, startMs, preset.ms)
                    applyRange(next.startMs, next.endMs, next.startMs, true)
                  }}
                >
                  {preset.label}
                </button>
              ))}
              <button
                type='button'
                className='preset-btn'
                aria-pressed={isFull}
                onClick={resetAll}
              >
                Full video
              </button>
            </div>

            {showPreviewButton && hasWatchPlayer
              ? (
                <div className='crop-actions'>
                  <button type='button' className='preview-btn' onClick={onTogglePreview}>
                    {previewing ? <Pause size={15} strokeWidth={1.75} /> : <Play size={15} fill='currentColor' strokeWidth={1.75} />}
                    {previewing ? 'Stop preview' : 'Preview'}
                  </button>
                </div>
              )
              : undefined}
          </>
        )
        : undefined}
    </div>
  )
}
