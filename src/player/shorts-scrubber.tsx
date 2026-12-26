import type { TargetedMouseEvent, TargetedPointerEvent } from 'preact'
import type { Storyboard } from '../frame/storyboard'

import { css } from '@emotion/react'
import { useEffect, useRef, useState } from 'preact/hooks'

import { formatClockSeconds } from '../downloads/trim'
import { bestStoryboard, storyboardFrame } from '../frame/storyboard'
import { useSetting } from '../settings'
import { SeekKnob } from './seek-knob'

const style = css`
  position: absolute;
  inset: auto 0 0 0;
  height: 1.6rem;
  display: flex;
  align-items: flex-end;
  cursor: pointer;
  touch-action: none;
  z-index: 2;

  .track {
    position: relative;
    width: 100%;
    height: 0.3rem;
    background: rgba(255, 255, 255, 0.3);
    transition: height 0.1s ease, transform 0.1s ease;
  }

  &:focus-visible .track,
  &:hover .track,
  &.scrubbing .track {
    height: 0.5rem;
    transform: translateY(-0.55rem);
  }

  .pointed {
    position: absolute;
    inset: 0 auto 0 0;
    background: rgba(255, 255, 255, 0.38);
  }

  .fill {
    position: relative;
    height: 100%;
    background: var(--seek-color);
    transition: width 80ms linear;
  }

  &.scrubbing .fill {
    transition: none;
  }

  .knob {
    position: absolute;
    top: 50%;
    transform: translate(-50%, -50%) scale(0);
    pointer-events: none;
    transition: left 80ms linear, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  &:focus-visible .knob,
  &:hover .knob,
  &.scrubbing .knob {
    transform: translate(-50%, -50%) scale(1);
  }

  &.scrubbing .knob {
    transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  /* Custom emoji/icon handles stay visible above the bottom-flush track (rather than hover-only) inside overflow: hidden. */
  .knob[data-seek-handle='emoji'],
  .knob[data-seek-handle='icon'] {
    top: auto;
    bottom: 0.35rem;
    transform: translateX(-50%) scale(1);
    transform-origin: center bottom;
    transition: left 80ms linear, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  &:hover .knob[data-seek-handle='emoji'],
  &.scrubbing .knob[data-seek-handle='emoji'],
  &:hover .knob[data-seek-handle='icon'],
  &.scrubbing .knob[data-seek-handle='icon'] {
    transform: translateX(-50%) scale(1.15);
  }

  &.scrubbing .knob[data-seek-handle='emoji'],
  &.scrubbing .knob[data-seek-handle='icon'] {
    transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  &:focus-visible { outline: 2px solid #fff; outline-offset: -2px; }
  .short-preview {
    --edge: calc(max(2.8rem, var(--picture) * 0.5) + 0.6rem);
    display: grid;
    justify-items: center;
    gap: 0.8rem;
    position: absolute;
    bottom: calc(100% + 0.6rem);
    left: clamp(var(--edge), var(--position), calc(100% - var(--edge)));
    transform: translateX(-50%);
    pointer-events: none;
  }
  .short-preview span {
    padding: 0.3rem 0.8rem;
    border-radius: 1.4rem;
    background: rgba(0, 0, 0, 0.78);
    color: white;
    font-size: 1.4rem;
    line-height: 1.8rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }
  .preview-frame {
    position: relative;
    overflow: hidden;
    width: var(--picture);
    border-radius: 0.8rem;
    outline: 2px solid white;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.5);
  }
  .preview-frame img {
    display: block;
    position: absolute;
    max-width: none;
    height: auto;
  }

  @media (prefers-reduced-motion: reduce) {
    .track, .fill, .knob { transition: none; }
  }
`

/** A sheet is one image with a grid of frames. Leave only the time visible until this exact sheet loads. */
const Preview = ({ ratio, duration, board }: { ratio: number, duration: number, board?: Storyboard }) => {
  const [loaded, setLoaded] = useState<string>()
  const time = ratio * duration
  const frame = board && storyboardFrame(board, time)
  const ready = frame && loaded === frame.url
  return (
    <div className='short-preview' aria-hidden='true' style={{
      '--position': `${ratio * 100}%`,
      '--picture': ready ? `min(15rem, 42cqw, ${frame.width}px, ${26 * frame.width / frame.height}cqh)` : '0px',
    }}>
      {frame && board && (
        <div className='preview-frame' hidden={!ready} style={{ aspectRatio: `${frame.width} / ${frame.height}` }}>
          <img key={frame.url} alt='' draggable={false} referrerPolicy='no-referrer' src={frame.url}
            onLoad={() => setLoaded(frame.url)} onError={() => setLoaded(undefined)}
            style={{
              width: `${board.columns * 100}%`,
              left: `${-100 * frame.x / frame.width}%`,
              top: `${-100 * frame.y / frame.height}%`,
            }} />
        </div>
      )}
      <span>{formatClockSeconds(time)}</span>
    </div>
  )
}

type Pointer = TargetedPointerEvent<HTMLDivElement>

/** The active Short owns one pointer. Merely moving over the bar must never seek the decoder. */
export const ShortsScrubber = ({ video, boards, progress, scrubbing, onProgress, onScrub }: {
  video: HTMLVideoElement
  boards: Storyboard[]
  progress: number
  scrubbing: boolean
  onProgress: (ratio: number) => void
  onScrub: (dragging: boolean) => void
}) => {
  const seekHandle = useSetting('seekHandle')
  const pointer = useRef<number | undefined>(undefined)
  const [hover, setHover] = useState<number>()
  const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0
  const seek = (ratio: number) => {
    onProgress(ratio)
    video.currentTime = ratio * duration
  }
  const point = (event: Pointer) => {
    if (!duration || !event.isPrimary) return
    const dragging = pointer.current === event.pointerId
    if (!dragging && (pointer.current !== undefined || event.pointerType === 'touch')) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (!rect.width) return
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
    setHover(ratio)
    if (dragging) seek(ratio)
  }
  const finish = (event: Pointer) => {
    if (pointer.current !== event.pointerId) return
    pointer.current = undefined
    onScrub(false)
    if (event.type !== 'pointerup' || event.pointerType === 'touch' || !event.currentTarget.matches(':hover')) {
      setHover(undefined)
    }
  }
  useEffect(() => () => {
    if (pointer.current !== undefined) onScrub(false)
  }, [onScrub])

  return (
    <div
      css={style}
      className={scrubbing ? 'scrubber scrubbing' : 'scrubber'}
      role='slider'
      aria-label='Seek'
      tabIndex={duration ? 0 : -1}
      aria-valuemin={0}
      aria-valuemax={Math.floor(duration)}
      aria-valuenow={Math.floor(progress * duration)}
      aria-valuetext={formatClockSeconds(progress * duration)}
      onClick={(event: TargetedMouseEvent<HTMLDivElement>) => event.stopPropagation()}
      onPointerDown={(event: Pointer) => {
        event.stopPropagation()
        if (!duration || !event.isPrimary || event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        pointer.current = event.pointerId
        onScrub(true)
        point(event)
      }}
      onPointerEnter={point}
      onPointerMove={point}
      onPointerLeave={() => { if (pointer.current === undefined) setHover(undefined) }}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onBlur={() => setHover(undefined)}
      onKeyDown={(event: KeyboardEvent) => {
        if (!duration || event.metaKey || event.ctrlKey || event.altKey) return
        const time = video.currentTime
        const to = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? time - 5
          : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? time + 5
          : event.key === 'Home' ? 0 : event.key === 'End' ? duration : undefined
        if (to === undefined) return
        event.preventDefault()
        const ratio = Math.min(1, Math.max(0, to / duration))
        seek(ratio)
        setHover(ratio)
      }}
    >
      {hover !== undefined && duration > 0 && <Preview ratio={hover} duration={duration} board={bestStoryboard(boards)} />}
      <div className='track'>
        {hover !== undefined && <span className='pointed' style={{ width: `${hover * 100}%` }} />}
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
}
