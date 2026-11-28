import type { ComponentChildren, TargetedEvent } from 'preact'

import { css } from '@emotion/react'
import { Pause, Play, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'preact/hooks'

import { clampTrimRange, formatClipLabel, formatTimestamp, MIN_CLIP_MS, parseTimestamp } from '../downloads/trim'
import { getPlayerSession, playerHost, setClipPlaybackSuspended } from '../player/session'

/** Shared styling for the inline clip range editor, dual-thumb scrubber, and live preview canvas. */
export const clipEditorStyle = css`
  .crop-box {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding: 1.2rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-elevated);
  }

  .crop-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    flex-wrap: wrap;
  }

  .crop-toggle {
    display: inline-flex;
    padding: 0.2rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-surface);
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
    font-size: 1.3rem;
    font-weight: 500;
    color: var(--text-primary);
  }

  .dual-range {
    position: relative;
    height: 2.8rem;
    display: flex;
    align-items: center;
    cursor: pointer;
    touch-action: none;
  }

  .range-track {
    position: relative;
    width: 100%;
    height: 0.5rem;
    border-radius: 999px;
    background: var(--bg-chip);
  }

  .range-fill {
    position: absolute;
    top: 0;
    bottom: 0;
    border-radius: 999px;
    background: var(--accent);
  }

  .range-playhead {
    position: absolute;
    top: -0.45rem;
    width: 0.2rem;
    height: 1.4rem;
    border-radius: 1px;
    background: var(--text-primary);
    transform: translateX(-50%);
    pointer-events: none;
  }

  .range-thumb-input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    appearance: none;
    -webkit-appearance: none;
    background: transparent;
    pointer-events: none;
  }

  .range-thumb-input:focus-visible {
    outline: none;
  }

  .range-thumb-input::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    pointer-events: auto;
    width: 1.6rem;
    height: 1.6rem;
    border-radius: 50%;
    border: 2px solid var(--bg-surface);
    background: var(--text-primary);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.45);
    cursor: ew-resize;
  }

  .range-thumb-input::-moz-range-thumb {
    pointer-events: auto;
    width: 1.6rem;
    height: 1.6rem;
    border-radius: 50%;
    border: 2px solid var(--bg-surface);
    background: var(--text-primary);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.45);
    cursor: ew-resize;
  }

  .crop-fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1rem;
  }

  .crop-field {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .crop-field-label {
    font-size: 1.2rem;
    color: var(--text-secondary);
  }

  .crop-input-row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  .crop-input {
    min-width: 0;
    flex: 1;
    height: 3.2rem;
    padding: 0 0.8rem;
    border: 1px solid var(--border);
    border-radius: 0.6rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.3rem;
    font-variant-numeric: tabular-nums;
  }

  .mini-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    height: 3.2rem;
    padding: 0 0.8rem;
    border: 1px solid var(--border);
    border-radius: 0.6rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.2rem;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
  }

  .mini-btn:hover:not(:disabled) {
    background: var(--bg-chip-hover);
  }

  .mini-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .crop-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
  }

  .crop-action-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem;
  }

  .crop-preview-stage {
    width: 100%;
    height: clamp(11rem, 18vh, 17rem);
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    border-radius: 0.8rem;
    border: 1px solid var(--border-subtle);
    background: #000;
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

  @media (max-width: 520px) {
    .crop-fields {
      grid-template-columns: minmax(0, 1fr);
    }
  }
`

type SavedWatchState = {
  currentTime: number
  wasPlaying: boolean
}

/**
 * Coordinates live Watch player scrubbing and clip preview playback for modal editors,
 * capturing and restoring playhead position, play/pause state, and clip-mode suspension cleanly.
 */
export const useWatchClipPreview = ({
  videoId,
  hasWatchPlayer,
  endMs,
}: {
  videoId: string
  hasWatchPlayer: boolean
  endMs: number
}) => {
  const [playerTimeMs, setPlayerTimeMs] = useState<number | undefined>(undefined)
  const [previewing, setPreviewing] = useState(false)
  const savedWatchStateRef = useRef<SavedWatchState | undefined>(undefined)
  const previewingRef = useRef(false)
  const previewSeqRef = useRef(0)
  const restoreWatchStateRef = useRef<() => void>(() => {})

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
    const syncTime = () => {
      const currentMs = Math.round(videoEl.currentTime * 1000)
      setPlayerTimeMs(currentMs)
      if (previewingRef.current && currentMs >= endMs) {
        restoreWatchStateRef.current()
      }
    }
    const onEnded = () => {
      if (previewingRef.current) restoreWatchStateRef.current()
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
  }, [hasWatchPlayer, previewing, endMs])

  useEffect(() => () => {
    restoreWatchStateRef.current()
  }, [videoId])

  const scrubPreview = (targetMs: number) => {
    if (!hasWatchPlayer) return
    const videoEl = playerHost().querySelector('video')
    if (!videoEl || !Number.isFinite(videoEl.duration)) return
    captureWatchState(videoEl)
    videoEl.currentTime = Math.max(0, Math.min(videoEl.duration, targetMs / 1000))
  }

  const togglePreview = (startMs: number) => {
    const videoEl = playerHost().querySelector('video')
    if (!videoEl) return
    if (previewingRef.current) {
      restoreWatchState()
      return
    }
    captureWatchState(videoEl)
    const seq = ++previewSeqRef.current
    previewingRef.current = true
    videoEl.currentTime = startMs / 1000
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
  durationMs: number
  startMs: number
  endMs: number
  hasWatchPlayer: boolean
  thumbnail?: string | null
  playerTimeMs?: number
  previewing: boolean
  onChangeRange: (startMs: number, endMs: number, scrubTargetMs?: number) => void
  onTogglePreview: () => void
  onReset?: () => void
}

/**
 * Shared range-selection widget for clipping downloads and share links:
 * renders the mode switch, live preview canvas, dual-thumb timeline scrubber,
 * timestamp fields with +-1s nudges, current-playhead snap buttons, and Reset.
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
  durationMs,
  startMs,
  endMs,
  hasWatchPlayer,
  thumbnail,
  playerTimeMs,
  previewing,
  onChangeRange,
  onTogglePreview,
  onReset,
}: ClipRangeEditorProps) => {
  const [startDraft, setStartDraft] = useState(() => formatTimestamp(startMs))
  const [endDraft, setEndDraft] = useState(() => formatTimestamp(endMs))
  const [hasLiveFrame, setHasLiveFrame] = useState(false)
  const rangeBarRef = useRef<HTMLDivElement>(null)
  const previewCanvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    setStartDraft(formatTimestamp(startMs))
    setEndDraft(formatTimestamp(endMs))
  }, [startMs, endMs])

  // Paint the live, paused, or scrubbed Watch player frame inside the editor so the clip remains visible over the backdrop.
  useEffect(() => {
    if (!enabled || !hasWatchPlayer) {
      setHasLiveFrame(false)
      return
    }
    const videoEl = playerHost().querySelector('video')
    const canvas = previewCanvasRef.current
    if (!videoEl || !canvas) {
      setHasLiveFrame(false)
      return
    }

    let active = true
    let rafId: number | undefined

    const drawFrame = () => {
      if (!active) return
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
      if (!active || videoEl.paused || videoEl.ended) {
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
      active = false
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
  }, [enabled, hasWatchPlayer, videoId])

  const applyRange = (nextStart: number, nextEnd: number, scrubTargetMs?: number) => {
    if (durationMs <= 0) return
    const clamped = clampTrimRange(nextStart, nextEnd, durationMs, MIN_CLIP_MS)
    setStartDraft(formatTimestamp(clamped.startMs))
    setEndDraft(formatTimestamp(clamped.endMs))
    onChangeRange(clamped.startMs, clamped.endMs, scrubTargetMs)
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
    applyRange(nextStart, nextEnd, nextStart)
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
    applyRange(nextStart, nextEnd, nextEnd)
  }

  const onTrackPointerDown = (event: PointerEvent) => {
    if ((event.target as HTMLElement | null)?.tagName === 'INPUT') return
    const bar = rangeBarRef.current
    if (!bar || durationMs <= 0) return
    const rect = bar.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
    const clickMs = Math.round((ratio * durationMs) / 1000) * 1000
    if (Math.abs(clickMs - startMs) <= Math.abs(clickMs - endMs)) {
      const nextStart = Math.min(clickMs, Math.max(0, endMs - MIN_CLIP_MS))
      applyRange(nextStart, endMs, nextStart)
    } else {
      const nextEnd = Math.max(clickMs, Math.min(durationMs, startMs + MIN_CLIP_MS))
      applyRange(startMs, nextEnd, nextEnd)
    }
  }

  const sliderMax = durationMs > 0 ? Math.ceil(durationMs / 1000) * 1000 : 0
  const startPct = durationMs > 0 ? (startMs / durationMs) * 100 : 0
  const endPct = durationMs > 0 ? (endMs / durationMs) * 100 : 100
  const playheadPct = durationMs > 0 && playerTimeMs !== undefined
    ? Math.max(0, Math.min(100, (playerTimeMs / durationMs) * 100))
    : undefined

  return (
    <div className='crop-box'>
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
        {enabled
          ? (
            <span className='crop-summary'>
              Clip: {formatClipLabel({ startMs, endMs })} ({formatTimestamp(endMs - startMs)})
            </span>
          )
          : undefined}
      </div>

      {enabled
        ? (
          <>
            {(hasWatchPlayer || thumbnail)
              ? (
                <div className='crop-preview-stage' data-crop-preview='true' aria-hidden='true'>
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
                </div>
              )
              : undefined}
            <div ref={rangeBarRef} className='dual-range' onPointerDown={onTrackPointerDown}>
              <div className='range-track'>
                <div className='range-fill' style={{ left: `${startPct}%`, width: `${Math.max(0, endPct - startPct)}%` }} />
                {playheadPct !== undefined
                  ? <span className='range-playhead' style={{ left: `${playheadPct}%` }} aria-hidden='true' />
                  : undefined}
              </div>
              <input
                type='range'
                className='range-thumb-input'
                aria-label='Start time'
                aria-valuetext={formatTimestamp(startMs)}
                min={0}
                max={sliderMax}
                step={1000}
                value={startMs}
                onInput={(event: TargetedEvent<HTMLInputElement>) => {
                  const raw = Math.min(durationMs, Number(event.currentTarget.value))
                  const clampedStart = Math.min(raw, Math.max(0, endMs - MIN_CLIP_MS))
                  applyRange(clampedStart, endMs, clampedStart)
                }}
              />
              <input
                type='range'
                className='range-thumb-input'
                aria-label='End time'
                aria-valuetext={formatTimestamp(endMs)}
                min={0}
                max={sliderMax}
                step={1000}
                value={endMs >= durationMs ? sliderMax : endMs}
                onInput={(event: TargetedEvent<HTMLInputElement>) => {
                  const raw = Math.min(durationMs, Number(event.currentTarget.value))
                  const clampedEnd = Math.max(raw, Math.min(durationMs, startMs + MIN_CLIP_MS))
                  applyRange(startMs, clampedEnd, clampedEnd)
                }}
              />
            </div>

            <div className='crop-fields'>
              <div className='crop-field'>
                <label className='crop-field-label' htmlFor={`${idPrefix}-start-ts`}>Start</label>
                <div className='crop-input-row'>
                  <button
                    type='button'
                    className='mini-btn'
                    aria-label='Decrease start by 1 second'
                    onClick={() => applyRange(startMs - 1000, endMs, Math.max(0, startMs - 1000))}
                  >
                    -1s
                  </button>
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
                  <button
                    type='button'
                    className='mini-btn'
                    aria-label='Increase start by 1 second'
                    onClick={() => applyRange(Math.min(startMs + 1000, endMs - MIN_CLIP_MS), endMs, Math.min(startMs + 1000, endMs - MIN_CLIP_MS))}
                  >
                    +1s
                  </button>
                </div>
              </div>

              <div className='crop-field'>
                <label className='crop-field-label' htmlFor={`${idPrefix}-end-ts`}>End</label>
                <div className='crop-input-row'>
                  <button
                    type='button'
                    className='mini-btn'
                    aria-label='Decrease end by 1 second'
                    onClick={() => applyRange(startMs, Math.max(endMs - 1000, startMs + MIN_CLIP_MS), Math.max(endMs - 1000, startMs + MIN_CLIP_MS))}
                  >
                    -1s
                  </button>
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
                  <button
                    type='button'
                    className='mini-btn'
                    aria-label='Increase end by 1 second'
                    onClick={() => applyRange(startMs, Math.min(durationMs, endMs + 1000), Math.min(durationMs, endMs + 1000))}
                  >
                    +1s
                  </button>
                </div>
              </div>
            </div>

            <div className='crop-actions'>
              <div className='crop-action-group'>
                {hasWatchPlayer && playerTimeMs !== undefined
                  ? (
                    <>
                      <button
                        type='button'
                        className='mini-btn'
                        onClick={() => applyRange(Math.min(playerTimeMs, Math.max(0, endMs - MIN_CLIP_MS)), endMs)}
                      >
                        Use current start
                      </button>
                      <button
                        type='button'
                        className='mini-btn'
                        onClick={() => applyRange(startMs, Math.max(playerTimeMs, Math.min(durationMs, startMs + MIN_CLIP_MS)))}
                      >
                        Use current end
                      </button>
                      <button type='button' className='mini-btn' onClick={onTogglePreview}>
                        {previewing ? <Pause size={12} strokeWidth={1.75} /> : <Play size={12} strokeWidth={1.75} />}
                        {previewing ? 'Stop preview' : 'Preview clip'}
                      </button>
                    </>
                  )
                  : undefined}
              </div>
              <button
                type='button'
                className='mini-btn'
                onClick={onReset ?? (() => applyRange(0, durationMs, 0))}
              >
                <RotateCcw size={12} strokeWidth={1.75} />
                Reset
              </button>
            </div>
          </>
        )
        : undefined}
    </div>
  )
}
