import type { TrimRange } from './trim'

/** Visible millisecond window `[startMs, endMs]` shown across the clip timeline strip. */
export type TimelineView = {
  startMs: number
  endMs: number
}

/** Duration preset chip metadata rendered under the clip timestamp inputs. */
export type TimelinePreset = {
  ms: number
  label: string
}

/** Viewport-relative selection overlay bounds, safe when one or both handles are scrolled off-screen. */
export type TimelineRangePercentages = {
  visible: boolean
  startPct: number
  endPct: number
  leftVisible: boolean
  rightVisible: boolean
}

const MIN_VIEW_SPAN_MS = 10_000
const SHORT_ZOOM_FLOOR_MS = 30_000
const WHEEL_LINE_PX = 32
const WHEEL_PAGE_PX = 240
const WHEEL_ZOOM_SENSITIVITY = 0.0025
const MIN_WHEEL_FACTOR = 0.25
const MAX_WHEEL_FACTOR = 4
const ZOOM_EPSILON_MS = 500

const DURATION_PRESETS: readonly TimelinePreset[] = [
  { ms: 15_000, label: '15 s' },
  { ms: 30_000, label: '30 s' },
  { ms: 60_000, label: '1 min' },
  { ms: 300_000, label: '5 min' },
]

/** Returns the full `[0, durationMs]` timeline viewport. */
export const fullTimelineView = (durationMs: number): TimelineView => ({
  startMs: 0,
  endMs: Math.max(0, Number.isFinite(durationMs) ? durationMs : 0),
})

/** Returns the narrowest allowed timeline viewport span for a video duration. */
export const minTimelineViewSpanMs = (durationMs: number): number => {
  const safe = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0)
  if (safe <= 2_000) return safe
  if (safe <= MIN_VIEW_SPAN_MS * 2) return Math.max(2_000, Math.round(safe / 2))
  return MIN_VIEW_SPAN_MS
}

/** Returns whether `view` is zoomed inside the full `[0, durationMs]` duration. */
export const isTimelineZoomed = (view: TimelineView, durationMs: number): boolean => {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return false
  return view.endMs - view.startMs < durationMs - ZOOM_EPSILON_MS
}

/** Zooms `view` by `factor` (> 1 zooms in, < 1 zooms out) while keeping the timestamp at `anchorRatio` stationary. */
export const zoomTimelineView = (
  view: TimelineView,
  durationMs: number,
  factor: number,
  anchorRatio = 0.5,
): TimelineView => {
  const safeDuration = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0)
  if (safeDuration <= 0 || !Number.isFinite(factor) || factor <= 0) {
    return fullTimelineView(safeDuration)
  }
  const currentSpan = Math.max(1, Math.min(safeDuration, view.endMs - view.startMs))
  const minSpan = minTimelineViewSpanMs(safeDuration)
  const targetSpan = Math.max(minSpan, Math.min(safeDuration, currentSpan / factor))
  if (targetSpan >= safeDuration - 1) return fullTimelineView(safeDuration)

  const ratio = Math.max(0, Math.min(1, Number.isFinite(anchorRatio) ? anchorRatio : 0.5))
  const anchorMs = view.startMs + currentSpan * ratio
  let startMs = anchorMs - targetSpan * ratio
  if (startMs < 0) startMs = 0
  if (startMs + targetSpan > safeDuration) startMs = safeDuration - targetSpan
  return { startMs, endMs: startMs + targetSpan }
}

/** Shifts `view` by `deltaMs` while preserving its exact span and clamping within `[0, durationMs]`. */
export const panTimelineView = (
  view: TimelineView,
  deltaMs: number,
  durationMs: number,
): TimelineView => {
  const safeDuration = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0)
  if (safeDuration <= 0) return fullTimelineView(safeDuration)
  const span = Math.max(0, Math.min(safeDuration, view.endMs - view.startMs))
  const shift = Number.isFinite(deltaMs) ? deltaMs : 0
  const startMs = Math.max(0, Math.min(safeDuration - span, view.startMs + shift))
  return { startMs, endMs: startMs + span }
}

/** Converts a wheel event's `deltaY` and `deltaMode` into a clamped multiplicative zoom factor (> 1 zooms in). */
export const wheelZoomFactor = (deltaY: number, deltaMode = 0): number => {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 1
  const scale = deltaMode === 1 ? WHEEL_LINE_PX : deltaMode === 2 ? WHEEL_PAGE_PX : 1
  const normalizedPx = deltaY * scale
  const factor = Math.exp(-normalizedPx * WHEEL_ZOOM_SENSITIVITY)
  return Math.max(MIN_WHEEL_FACTOR, Math.min(MAX_WHEEL_FACTOR, factor))
}

/** Centers `range` in a comfortable zoomed window with context on both sides. */
export const zoomToClipRange = (durationMs: number, range: TrimRange): TimelineView => {
  const safeDuration = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0)
  if (safeDuration <= SHORT_ZOOM_FLOOR_MS) return fullTimelineView(safeDuration)
  const clipSpan = Math.max(0, range.endMs - range.startMs)
  const minSpan = Math.min(safeDuration, Math.max(minTimelineViewSpanMs(safeDuration), SHORT_ZOOM_FLOOR_MS))
  const span = Math.min(safeDuration, Math.max(minSpan, Math.ceil(clipSpan * 2.5)))
  if (span >= safeDuration - 1) return fullTimelineView(safeDuration)
  const center = (range.startMs + range.endMs) / 2
  const startMs = Math.max(0, Math.min(safeDuration - span, center - span / 2))
  return { startMs, endMs: startMs + span }
}

/** Pans or widens a zoomed viewport so an edited `range` remains visible inside it. */
export const ensureRangeVisible = (
  view: TimelineView,
  durationMs: number,
  range: TrimRange,
): TimelineView => {
  const safeDuration = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0)
  if (safeDuration <= 0) return fullTimelineView(safeDuration)
  const span = Math.max(0, Math.min(safeDuration, view.endMs - view.startMs))
  if (span >= safeDuration - 1) return fullTimelineView(safeDuration)
  if (range.startMs >= view.startMs && range.endMs <= view.endMs) return view
  const rangeSpan = Math.max(0, range.endMs - range.startMs)
  if (rangeSpan > span) return zoomToClipRange(safeDuration, range)
  if (range.startMs < view.startMs) {
    const pad = Math.min(span - rangeSpan, span * 0.1)
    return panTimelineView(view, range.startMs - pad - view.startMs, safeDuration)
  }
  const pad = Math.min(span - rangeSpan, span * 0.1)
  return panTimelineView(view, range.endMs + pad - view.endMs, safeDuration)
}

/** Returns duration presets strictly shorter than `durationMs`. */
export const timelineDurationPresets = (durationMs: number): TimelinePreset[] => {
  const safeDuration = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0)
  return DURATION_PRESETS.filter((preset) => preset.ms < safeDuration)
}

/** Preserves `currentStartMs` when applying a duration preset unless the video end shifts it left. */
export const presetClipRange = (
  durationMs: number,
  currentStartMs: number,
  presetMs: number,
): TrimRange => {
  const safeDuration = Math.max(0, Math.round(Number.isFinite(durationMs) ? durationMs : 0))
  const length = Math.min(safeDuration, Math.max(0, Math.round(presetMs)))
  if (length >= safeDuration) return { startMs: 0, endMs: safeDuration }
  const maxStart = Math.max(0, safeDuration - length)
  const startMs = Math.max(0, Math.min(maxStart, Math.round(Number.isFinite(currentStartMs) ? currentStartMs : 0)))
  return { startMs, endMs: startMs + length }
}

/** Formats the active zoom level as a compact label like `1x`, `2.5x`, or `1080x`. */
export const timelineZoomLabel = (view: TimelineView, durationMs: number): string => {
  const span = view.endMs - view.startMs
  if (!Number.isFinite(durationMs) || durationMs <= 0 || !Number.isFinite(span) || span <= 0) return '1x'
  const factor = durationMs / span
  if (factor <= 1.05) return '1x'
  if (factor < 10) return `${Number(factor.toFixed(1))}x`
  return `${Math.round(factor)}x`
}

/** Maps `[range.startMs, range.endMs]` to clamped percentages across `view`, handling off-screen bounds safely. */
export const timelineRangePercentages = (
  view: TimelineView,
  range: TrimRange,
): TimelineRangePercentages => {
  const span = view.endMs - view.startMs
  if (!Number.isFinite(span) || span <= 0) {
    return { visible: false, startPct: 0, endPct: 0, leftVisible: false, rightVisible: false }
  }
  if (range.endMs <= view.startMs) {
    return { visible: false, startPct: 0, endPct: 0, leftVisible: false, rightVisible: false }
  }
  if (range.startMs >= view.endMs) {
    return { visible: false, startPct: 100, endPct: 100, leftVisible: false, rightVisible: false }
  }
  const leftVisible = range.startMs >= view.startMs
  const rightVisible = range.endMs <= view.endMs
  const startPct = Math.max(0, Math.min(100, ((range.startMs - view.startMs) / span) * 100))
  const endPct = Math.max(startPct, Math.min(100, ((range.endMs - view.startMs) / span) * 100))
  return { visible: true, startPct, endPct, leftVisible, rightVisible }
}

/** Converts a `[0, 1]` viewport fraction into a whole-second timestamp inside `[0, durationMs]`. */
export const timeAtViewportRatio = (
  view: TimelineView,
  ratio: number,
  durationMs: number,
): number => {
  const safeDuration = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0)
  const clampedRatio = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0))
  const rawMs = view.startMs + (view.endMs - view.startMs) * clampedRatio
  if (rawMs >= safeDuration - 1) return Math.round(safeDuration)
  return Math.max(0, Math.min(safeDuration, Math.round(rawMs / 1000) * 1000))
}
