import type { DownloadFormatOption } from '../frame/protocol'

import { preferenceEdited } from '../preference-edits'
import { audioOutput, type AudioExport } from './audio-export'

export const DOWNLOAD_PREFS_STORAGE_KEY = 'yt-client:download-prefs'

export type DownloadOption = Omit<DownloadFormatOption, 'container'> & {
  container: DownloadFormatOption['container'] | AudioExport
  sourceKey?: string
}

export type AudioChoice = Partial<Pick<DownloadOption, 'key' | 'container' | 'itag'>>

/** The source already orders qualities from highest to lowest within each format. */
export const downloadFormatGroups = (formats: readonly DownloadOption[]) => {
  const groups = new Map<string, DownloadOption[]>()
  for (const format of formats) {
    const name = format.kind === 'video' ? format.codec : format.container.toUpperCase()
    const group = groups.get(name)
    if (group) group.push(format)
    else groups.set(name, [format])
  }
  return [...groups]
}

export type DownloadFormatPreference = {
  maxHeight?: number
  preferCompatibleVideo?: boolean
  audioContainer?: 'm4a' | 'webm' | AudioExport
}

const SENSIBLE_DEFAULT_MAX_HEIGHT = 1080

export const isCompatibleVideoFormat = (
  format: Pick<DownloadFormatOption, 'kind' | 'container' | 'codec' | 'mimeType'>,
): boolean =>
  format.kind === 'video'
  && format.container === 'mp4'
  && (/\bH\.264\b/i.test(format.codec) || /avc1/i.test(format.mimeType))

const safeReadStorage = (): string | null => {
  try {
    return globalThis.localStorage?.getItem(DOWNLOAD_PREFS_STORAGE_KEY) ?? null
  } catch {
    return null
  }
}

const safeWriteStorage = (value: string) => {
  try {
    globalThis.localStorage?.setItem(DOWNLOAD_PREFS_STORAGE_KEY, value)
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

export const readDownloadFormatPreference = (): DownloadFormatPreference => {
  const raw = safeReadStorage()
  if (!raw) return {}
  try {
    return coerceDownloadFormatPreference(JSON.parse(raw))
  } catch {
    return {}
  }
}

const coerceDownloadFormatPreference = (parsed: unknown): DownloadFormatPreference => {
  if (!parsed || typeof parsed !== 'object') return {}
  const obj = parsed as Record<string, unknown>
  const out: DownloadFormatPreference = {}
  if (typeof obj.maxHeight === 'number' && Number.isFinite(obj.maxHeight) && obj.maxHeight > 0) {
    out.maxHeight = Math.round(obj.maxHeight)
  }
  if (typeof obj.preferCompatibleVideo === 'boolean') {
    out.preferCompatibleVideo = obj.preferCompatibleVideo
  }
  if (obj.audioContainer === 'm4a' || obj.audioContainer === 'webm' || obj.audioContainer === 'mp3' || obj.audioContainer === 'wav') {
    out.audioContainer = obj.audioContainer
  }
  return out
}

/** Replace the saved defaults, including clearing fields absent from the account. */
export const restoreDownloadFormatPreference = (value: unknown) =>
  safeWriteStorage(JSON.stringify(coerceDownloadFormatPreference(value)))

export const writeDownloadFormatPreference = (patch: DownloadFormatPreference): DownloadFormatPreference => {
  const current = readDownloadFormatPreference()
  const next: DownloadFormatPreference = {
    ...current,
    ...patch,
  }
  if (next.maxHeight !== undefined && (!Number.isFinite(next.maxHeight) || next.maxHeight <= 0)) {
    delete next.maxHeight
  }
  safeWriteStorage(JSON.stringify(next))
  preferenceEdited()
  return next
}

const bestAtOrBelowHeight = (
  pool: readonly DownloadFormatOption[],
  maxHeight: number,
): DownloadFormatOption | undefined => {
  const sorted = [...pool].sort((a, b) => {
    const ha = a.height ?? 0
    const hb = b.height ?? 0
    if (ha !== hb) return hb - ha
    const compatDiff = Number(isCompatibleVideoFormat(b)) - Number(isCompatibleVideoFormat(a))
    if (compatDiff !== 0) return compatDiff
    return b.bitrate - a.bitrate
  })
  const atOrBelow = sorted.find(item => (item.height ?? 0) <= maxHeight)
  if (atOrBelow) return atOrBelow
  // If every entry is above maxHeight, pick the smallest resolution closest to it.
  return sorted[sorted.length - 1]
}

const rankVideoPool = (
  formats: readonly DownloadFormatOption[],
  preferCompatible: boolean,
): readonly DownloadFormatOption[] => {
  if (!preferCompatible) return formats
  const compatible = formats.filter(isCompatibleVideoFormat)
  return compatible.length > 0 ? compatible : formats
}

/** Picks the single recommended H.264/MP4 option to badge as `Most compatible` (closest to playingHeight or <= 1080p). */
export const pickCompatibleVideoFormatKey = (
  formats: readonly DownloadFormatOption[],
  playingHeight?: number,
): string | undefined => {
  const compatible = formats.filter(isCompatibleVideoFormat)
  if (compatible.length === 0) return undefined
  const cap = playingHeight && playingHeight > 0 ? playingHeight : SENSIBLE_DEFAULT_MAX_HEIGHT
  return bestAtOrBelowHeight(compatible, cap)?.key
}

/**
 * Chooses the default downloadable video format:
 * 1. User's stored resolution & codec preference (if previously selected).
 * 2. Compatible MP4 (H.264) matching or closest at/below the currently playing quality.
 * 3. Compatible MP4 (H.264) at a sensible <= 1080p tier (falling back to any H.264, then first stream).
 */
export const pickDefaultVideoFormat = (
  formats: readonly DownloadFormatOption[],
  options: { playingHeight?: number, preference?: DownloadFormatPreference } = {},
): DownloadFormatOption | undefined => {
  if (formats.length === 0) return undefined
  const pref = options.preference
  if (pref?.maxHeight && pref.maxHeight > 0) {
    const pool = rankVideoPool(formats, pref.preferCompatibleVideo !== false)
    const exactMatch = pool.find(item => item.height === pref.maxHeight)
    if (exactMatch) return exactMatch
    return bestAtOrBelowHeight(pool, pref.maxHeight) ?? formats[0]
  }
  const pool = rankVideoPool(formats, true)
  const cap = options.playingHeight && options.playingHeight > 0
    ? options.playingHeight
    : SENSIBLE_DEFAULT_MAX_HEIGHT
  return bestAtOrBelowHeight(pool, cap) ?? formats[0]
}

/** One export of each type per voice, using its best Opus stream or AAC when that's all it has. */
export const audioOptions = (
  formats: readonly DownloadFormatOption[], durationMs: number,
  canConvert = typeof AudioDecoder !== 'undefined' && typeof Worker !== 'undefined',
): DownloadOption[] => {
  const options: DownloadOption[] = [...formats]
  if (!canConvert) return options
  const sources = new Map<string | undefined, DownloadFormatOption>()
  for (const format of formats) {
    if (format.codec !== 'Opus' && format.codec !== 'AAC') continue
    const current = sources.get(format.audioTrackId)
    if (!current || (current.codec === format.codec ? format.bitrate > current.bitrate : format.codec === 'Opus')) {
      sources.set(format.audioTrackId, format)
    }
  }
  for (const source of sources.values()) {
    for (const container of ['mp3', 'wav'] as const) {
      const output = audioOutput[container]
      options.push({
        ...source, ...output, container, codec: '48 kHz',
        key: `${container}:${source.key}`, sourceKey: source.key,
        estimatedBytes: durationMs > 0 ? Math.ceil(output.bitrate * durationMs / 8_000) : undefined,
      })
    }
  }
  return options
}

/** A new voice can have the same quality under a different key. Match the output type too, since MP3 and WAV share the source's itag. */
export const pickDefaultAudioFormat = <T extends DownloadOption>(
  formats: readonly T[],
  choice: AudioChoice = {},
): T | undefined => {
  if (formats.length === 0) return undefined
  const exact = formats.find(item => item.key === choice.key)
  if (exact) return exact
  const matches = formats.filter(item => item.container === (choice.container ?? 'm4a'))
  const sameQuality = matches.find(item => item.itag === choice.itag)
  if (sameQuality) return sameQuality
  const pool = matches.length > 0 ? matches : formats.filter(item => item.container === 'm4a')
  const candidates = pool.length > 0 ? pool : formats.filter(item => !item.sourceKey)
  return [...candidates].sort((a, b) => {
    const origDiff = Number(Boolean(b.isOriginal)) - Number(Boolean(a.isOriginal))
    if (origDiff !== 0) return origDiff
    const stereoAacDiff = Number(a.codec === 'AAC') - Number(b.codec === 'AAC')
    if (stereoAacDiff !== 0) return -stereoAacDiff
    return b.bitrate - a.bitrate
  })[0]
}
