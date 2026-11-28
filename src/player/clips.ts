import type { TrimRange } from '../downloads/trim'
import type { SeekWindow } from './seek-window'

import { parseStartSeconds } from '../components/format'
import { formatClipLabel, formatClockSeconds, MIN_CLIP_MS } from '../downloads/trim'

/** Inclusive-start, exclusive-end playback interval in seconds for shared clip links and Clip playback mode. */
export type ClipRange = {
  start: number
  end: number
}

/** Minimum allowed clip duration when clamping out-of-range parameters against a video's duration. */
export const MIN_CLIP_SECONDS = MIN_CLIP_MS / 1000

const CLIP_LOOP_EPSILON = 0.05
const CLIP_START_SLACK = 0.25

/** Action returned by `clipTickAction` to keep playback inside `[clip.start, clip.end]`. */
export type ClipPlaybackAction =
  | { type: 'none' }
  | { type: 'loop', to: number }
  | { type: 'clamp', to: number }

/** Parses a non-negative timestamp in seconds (`10`, `10.5`, `10s`, `1m30s`, `1:30`, `1:02:03.5`). */
export const parseClipSeconds = (value: string | null | undefined): number | undefined => {
  if (!value) return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const parsed = Number.parseFloat(trimmed)
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined
  }
  const youtube = parseStartSeconds(trimmed)
  if (youtube !== undefined) return youtube
  const parts = trimmed.split(':')
  if (parts.length !== 2 && parts.length !== 3) return undefined
  if (parts.some(part => !/^\d+(?:\.\d+)?$/.test(part))) return undefined
  let total = 0
  if (parts.length === 2) {
    const mins = Number.parseFloat(parts[0]!)
    const secs = Number.parseFloat(parts[1]!)
    if (!Number.isInteger(mins) || secs >= 60) return undefined
    total = mins * 60 + secs
  } else {
    const hrs = Number.parseFloat(parts[0]!)
    const mins = Number.parseFloat(parts[1]!)
    const secs = Number.parseFloat(parts[2]!)
    if (!Number.isInteger(hrs) || !Number.isInteger(mins) || mins >= 60 || secs >= 60) return undefined
    total = hrs * 3600 + mins * 60 + secs
  }
  return Number.isFinite(total) && total >= 0 ? total : undefined
}

/** Parses and validates `start` and `end` query parameters (`0 <= start < end`). */
export const parseClipParams = (source: string | URLSearchParams): ClipRange | undefined => {
  const params = typeof source === 'string' ? new URLSearchParams(source) : source
  const start = parseClipSeconds(params.get('start'))
  const end = parseClipSeconds(params.get('end'))
  if (start === undefined || end === undefined) return undefined
  if (start < 0 || !(start < end)) return undefined
  return { start, end }
}

/** Clamps a clip range cleanly inside `[0, duration]`, guaranteeing `0 <= start < end <= duration`. */
export const clampClipRange = (
  clip: ClipRange,
  duration: number,
  minSpan = MIN_CLIP_SECONDS,
): ClipRange | undefined => {
  if (!Number.isFinite(clip.start) || !Number.isFinite(clip.end) || !(clip.start < clip.end)) return undefined
  if (!Number.isFinite(duration) || duration <= 0) return undefined
  const rawStart = Math.max(0, clip.start)
  const rawEnd = Math.max(rawStart, clip.end)
  const requestedSpan = rawEnd - rawStart
  // Preserve explicit sub-second ranges (e.g. fast tests), while ensuring out-of-bounds standard ranges remain playable.
  const targetSpan = requestedSpan >= minSpan
    ? Math.min(duration, Math.max(0, minSpan))
    : Math.min(duration, Math.max(0.05, requestedSpan))
  let start = Math.max(0, Math.min(duration - targetSpan, rawStart))
  let end = Math.max(start + targetSpan, Math.min(duration, rawEnd))
  if (end - start < targetSpan) {
    start = Math.max(0, end - targetSpan)
    end = Math.min(duration, start + targetSpan)
  }
  return start < end ? { start, end } : undefined
}

/** Serializes a clip boundary in seconds cleanly without floating-point tails. */
export const formatClipQueryValue = (seconds: number): string => {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
  const rounded = Math.round(clamped * 1000) / 1000
  return String(rounded)
}

/** Writes or clears `start` and `end` clip parameters on a `URLSearchParams` instance. */
export const setClipParams = (params: URLSearchParams, clip: ClipRange | undefined): void => {
  params.delete('start')
  params.delete('end')
  if (!clip || !Number.isFinite(clip.start) || !Number.isFinite(clip.end) || !(clip.start < clip.end)) return
  params.delete('t')
  params.set('start', formatClipQueryValue(Math.max(0, clip.start)))
  params.set('end', formatClipQueryValue(clip.end))
}

/** Returns whether two optional clip ranges have identical bounds. */
export const sameClipRange = (a: ClipRange | undefined, b: ClipRange | undefined): boolean =>
  a === b || (a !== undefined && b !== undefined && a.start === b.start && a.end === b.end)

/** Converts a second-based `ClipRange` to a millisecond `TrimRange`. */
export const clipToTrimRange = (clip: ClipRange): TrimRange => ({
  startMs: Math.round(clip.start * 1000),
  endMs: Math.round(clip.end * 1000),
})

/** Converts a millisecond `TrimRange` to a second-based `ClipRange`. */
export const trimRangeToClip = (trim: TrimRange): ClipRange => ({
  start: Math.round(trim.startMs) / 1000,
  end: Math.round(trim.endMs) / 1000,
})

/** Formats a clip range display label like `0:04 - 0:12`. */
export const formatClipRangeLabel = (clip: ClipRange): string =>
  formatClipLabel(clipToTrimRange(clip))

/** Formats whole-second timestamp text like `0:04` or `1:02:03` for clip indicators. */
export const formatClipTime = (seconds: number): string =>
  formatClockSeconds(Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0)))

/** Returns the percentage span `[startPct, endPct]` for highlighting a clip segment along the scrubber rail. */
export const clipRailSpan = (
  clip: ClipRange | undefined,
  { base, duration }: Pick<SeekWindow, 'end'> & { base: number, duration: number },
): { startPct: number, endPct: number } | undefined => {
  if (!clip || !Number.isFinite(duration) || duration <= 0) return undefined
  const clampedStart = Math.max(0, Math.min(duration, clip.start - base))
  const clampedEnd = Math.max(0, Math.min(duration, clip.end - base))
  if (clampedEnd <= clampedStart) return undefined
  return {
    startPct: (clampedStart / duration) * 100,
    endPct: (clampedEnd / duration) * 100,
  }
}

/**
 * Decides how Clip playback mode responds to a `timeupdate` or `ended` tick:
 * loops back to `clip.start` at/past `clip.end` (or on `ended`), and clamps back if below `clip.start`.
 */
export const clipTickAction = (
  clip: ClipRange,
  currentTime: number,
  { ended = false, seeking = false, floorSlack = CLIP_START_SLACK }: {
    ended?: boolean
    seeking?: boolean
    floorSlack?: number
  } = {},
): ClipPlaybackAction => {
  if (ended) return { type: 'loop', to: clip.start }
  if (seeking || !Number.isFinite(currentTime)) return { type: 'none' }
  if (currentTime >= clip.end - CLIP_LOOP_EPSILON) return { type: 'loop', to: clip.start }
  if (currentTime < clip.start - floorSlack) return { type: 'clamp', to: clip.start }
  return { type: 'none' }
}

/** Returns `clip.start` when starting/resuming playback outside `[clip.start, clip.end]` or right at `clip.end`. */
export const clipPlayAction = (clip: ClipRange, currentTime: number): number | undefined => {
  if (!Number.isFinite(currentTime)) return clip.start
  if (currentTime >= clip.end - CLIP_LOOP_EPSILON || currentTime < clip.start - CLIP_START_SLACK) {
    return clip.start
  }
  return undefined
}
