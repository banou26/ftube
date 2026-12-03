import type { PlaybackFormat } from '../frame/protocol'
import type { QualityPreference } from '../settings'

export type QualityBadge = '8K' | '4K' | '2K' | 'HD' | `${number}p`

/** Video quality menu option derived from available formats for one resolution tier. */
export type QualityOption = {
  height: number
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
  formats: readonly Pick<PlaybackFormat, 'height' | 'bitrate' | 'fps' | 'hdr' | 'qualityLabel'>[],
): QualityOption[] => {
  const bestByHeight = new Map<number, Pick<PlaybackFormat, 'height' | 'bitrate' | 'fps' | 'hdr' | 'qualityLabel'>>()
  for (const format of formats) {
    const height = format.height
    if (typeof height !== 'number' || !Number.isFinite(height) || height <= 0) continue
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
      return {
        height,
        ...(fps ? { fps } : {}),
        ...(hdr ? { hdr } : {}),
      }
    })
}

/** Normalizes ultrawide/cinemascope (based on width*9/16) and portrait (based on width) frame dimensions to a standard 16:9 tier height. */
export const normalizeQualityHeight = (height: number | undefined, width?: number): number | undefined => {
  if (typeof height !== 'number' || !Number.isFinite(height) || height <= 0) return undefined
  if (typeof width === 'number' && Number.isFinite(width) && width > 0) {
    if (height > width) return Math.round(width)
    return Math.round(Math.max(height, (width * 9) / 16))
  }
  return Math.round(height)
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

/** Resolves the player settings Quality row label and submenu checkmark from preference, available heights, and playing tier metadata. */
export const resolveQualityDisplay = ({
  preference,
  heights,
  playingHeight,
  qualityOptions,
  playingFps,
  playingHdr,
}: {
  preference: QualityPreference
  heights: readonly number[]
  playingHeight?: number
  qualityOptions?: readonly QualityOption[]
  playingFps?: number
  playingHdr?: boolean
}): ResolvedQuality => {
  const optionByHeight = qualityOptions ? new Map(qualityOptions.map(option => [option.height, option])) : undefined
  const actual = typeof playingHeight === 'number' && playingHeight > 0 ? playingHeight : undefined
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
}: {
  preference: QualityPreference
  heights: readonly number[]
  playingHeight?: number
  playingWidth?: number
}): number | undefined => {
  const actual = typeof playingHeight === 'number' && playingHeight > 0 ? playingHeight : undefined
  if (preference === 'auto') return normalizeQualityHeight(actual, playingWidth)
  const resolved = resolveQualityDisplay({ preference, heights, playingHeight })
  if (typeof resolved.selected === 'number') {
    return resolved.selected === actual ? normalizeQualityHeight(actual, playingWidth) : resolved.selected
  }
  return normalizeQualityHeight(actual, playingWidth)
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
