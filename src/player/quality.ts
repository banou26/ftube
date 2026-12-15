import type { PlaybackFormat } from '../frame/protocol'
import type { QualityPreference } from '../settings'
import type { TheaterMode } from './theater'

import { heightFromQualityLabel, normalizeQualityHeight, qualityTierHeight } from '../frame/quality-tier'

export { heightFromQualityLabel, normalizeQualityHeight, qualityTierHeight }

export type QualityBadge = '8K' | '4K' | '2K' | 'HD' | `${number}p`

/** Video quality menu option derived from available formats for one resolution tier. */
export type QualityOption = {
  height: number
  rawHeight?: number
  fps?: number
  hdr?: boolean
}

/** Formats a resolution tier label with FPS above 30 and HDR suffix when present (e.g. `1080p60 HDR`). */
export const formatQualityLabel = (height: number, meta?: { fps?: number, hdr?: boolean }): string => {
  const roundedFps = typeof meta?.fps === 'number' && Number.isFinite(meta.fps) && Math.round(meta.fps) > 30
    ? Math.round(meta.fps)
    : undefined
  return `${height}p${roundedFps ?? ''}${meta?.hdr ? ' HDR' : ''}`
}

const fpsFromQualityLabel = (label?: string): number | undefined => {
  const matched = label?.match(/^\d+p(\d+)/)?.[1]
  if (!matched) return undefined
  const parsed = Number(matched)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

/**
 * Collapses video formats by resolution height (descending), deriving FPS and HDR badges from the highest-bitrate
 * stream at each tier (matching `selectQuality` stream selection).
 */
export const buildQualityOptions = (
  formats: readonly (Pick<PlaybackFormat, 'height' | 'bitrate' | 'fps' | 'hdr' | 'qualityLabel'> & { width?: number })[],
): QualityOption[] => {
  const bestByHeight = new Map<number, Pick<PlaybackFormat, 'height' | 'bitrate' | 'fps' | 'hdr' | 'qualityLabel'> & { width?: number }>()
  for (const format of formats) {
    const height = qualityTierHeight(format)
    if (height === undefined) continue
    const prev = bestByHeight.get(height)
    if (!prev || format.bitrate > prev.bitrate) bestByHeight.set(height, format)
  }
  return [...bestByHeight.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([height, format]) => {
      const fps = typeof format.fps === 'number' && Number.isFinite(format.fps) && format.fps > 0
        ? format.fps
        : fpsFromQualityLabel(format.qualityLabel)
      const hdr = Boolean(format.hdr || /\bHDR\b/i.test(format.qualityLabel ?? ''))
      const rawHeight = typeof format.height === 'number' && Number.isFinite(format.height) && format.height > 0 && format.height !== height
        ? Math.round(format.height)
        : undefined
      return {
        height,
        ...(rawHeight !== undefined ? { rawHeight } : {}),
        ...(fps ? { fps } : {}),
        ...(hdr ? { hdr } : {}),
      }
    })
}

/** Returns the compact quality badge shown on the player Settings button for the active playing resolution. */
export const qualityBadgeLabel = (height: number | undefined, width?: number): QualityBadge | undefined => {
  const normalized = normalizeQualityHeight(height, width)
  if (normalized === undefined) return undefined
  if (normalized >= 4320) return '8K'
  if (normalized >= 2160) return '4K'
  if (normalized >= 1440) return '2K'
  if (normalized >= 1080) return 'HD'
  return `${normalized}p`
}

export type ResolvedQuality = {
  selected: 'auto' | number | undefined
  detail: string | undefined
  activeLabel: string | undefined
}

/** Picks the requested manual quality height if available, else the highest tier at or below it (or lowest available). */
export const resolveQualityHeight = (heights: readonly number[], requested: number): number | undefined => {
  if (heights.length === 0) return undefined
  if (heights.includes(requested)) return requested
  const sorted = [...heights].sort((a, b) => b - a)
  return sorted.find((height) => height <= requested) ?? sorted[sorted.length - 1]
}

const resolvePlayingTier = (
  playingHeight: number | undefined,
  playingWidth: number | undefined,
  qualityOptions?: readonly QualityOption[],
): number | undefined => {
  const normalized = normalizeQualityHeight(playingHeight, playingWidth)
  if (normalized === undefined) return undefined
  const matched = qualityOptions?.find(
    (option) => option.rawHeight === playingHeight && (playingWidth === undefined || Math.abs(option.height - normalized) <= 2),
  )
  return matched?.height ?? normalized
}

/** Resolves the player settings Quality row label and submenu checkmark from preference, available heights, and playing tier metadata. */
export const resolveQualityDisplay = ({
  preference,
  heights,
  playingHeight,
  playingWidth,
  qualityOptions,
  playingFps,
  playingHdr,
}: {
  preference: QualityPreference
  heights: readonly number[]
  playingHeight?: number
  playingWidth?: number
  qualityOptions?: readonly QualityOption[]
  playingFps?: number
  playingHdr?: boolean
}): ResolvedQuality => {
  const optionByHeight = qualityOptions ? new Map(qualityOptions.map(option => [option.height, option])) : undefined
  const actual = resolvePlayingTier(playingHeight, playingWidth, qualityOptions)
  const activeOption = actual !== undefined ? optionByHeight?.get(actual) : undefined
  const activeFps = typeof playingFps === 'number' && playingFps > 0 ? playingFps : activeOption?.fps
  const activeHdr = playingHdr ?? activeOption?.hdr
  const activeLabel = actual !== undefined ? formatQualityLabel(actual, { fps: activeFps, hdr: activeHdr }) : undefined

  if (preference === 'auto') {
    return {
      selected: 'auto',
      detail: activeLabel ? `Auto (${activeLabel})` : 'Auto',
      activeLabel,
    }
  }

  if (heights.includes(preference)) {
    return {
      selected: preference,
      detail: formatQualityLabel(preference, optionByHeight?.get(preference)),
      activeLabel,
    }
  }

  const effective = actual !== undefined && heights.includes(actual)
    ? actual
    : actual ?? resolveQualityHeight(heights, preference)
  const selected = effective !== undefined && heights.includes(effective)
    ? effective
    : resolveQualityHeight(heights, preference)
  const detail = effective !== undefined
    ? formatQualityLabel(effective, effective === actual ? { fps: activeFps, hdr: activeHdr } : optionByHeight?.get(effective))
    : undefined

  return {
    selected,
    detail,
    activeLabel,
  }
}

/** Picks the normalized height that drives the Settings button quality badge: manual selection immediately, playing resolution in Auto. */
export const resolveQualityBadgeHeight = ({
  preference,
  heights,
  playingHeight,
  playingWidth,
  qualityOptions,
}: {
  preference: QualityPreference
  heights: readonly number[]
  playingHeight?: number
  playingWidth?: number
  qualityOptions?: readonly QualityOption[]
}): number | undefined => {
  const actual = resolvePlayingTier(playingHeight, playingWidth, qualityOptions)
  if (preference === 'auto') return actual
  const resolved = resolveQualityDisplay({ preference, heights, playingHeight, playingWidth, qualityOptions })
  if (typeof resolved.selected === 'number') {
    return resolved.selected === actual ? actual : resolved.selected
  }
  return actual
}

/**
 * Estimate Watch height before its player mounts. On a portrait, single-column
 * page Watch uses a full-width 16:9 frame with a 240 CSS pixel minimum. Keep
 * the 360 device pixel floor for Auto separate so it is applied after scaling.
 */
export const estimatedWatchHeight = (width: number, height: number, theater: TheaterMode) => {
  if (width < 1000 && height >= width && theater !== 'fullscreen') {
    return Math.max(240, Math.ceil(width * 9 / 16))
  }
  return Math.max(360, Math.round(Math.min(width * 9 / 16, height - 120)))
}

/**
 * Caps auto-selected opening segment height near 720p (in device px) while snapping mid-tier desktop
 * viewports (>480 CSS px tall) up to 720p so segment 0 matches the 720p prewarm format instead of
 * opening at 480p and switching up on loadeddata. Keeps phones (<=480 CSS px tall, even at high DPR)
 * capped by device px so cellular startup stays light.
 */
export const openingAutoMaxHeight = (elementHeight: number, cssHeight: number, startTime: number) => {
  if (startTime !== 0) return elementHeight
  if (cssHeight > 480) return 720
  return Math.min(720, elementHeight)
}
