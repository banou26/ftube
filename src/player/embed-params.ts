import { parseStartSeconds, safeDecode } from '../components/format'
import { FTUBE_ORIGIN, isSandboxHostname } from '../origins'
import { MAX_RATE, MIN_RATE } from './rates'

export type EmbedFit = 'contain' | 'cover'
export type EmbedBackground = 'black' | 'transparent'
export type EmbedColor = 'red' | 'white'
export type EmbedListType = 'playlist' | 'user_uploads' | 'search'

export type EmbedConfig = {
  videoId?: string
  playlist: string[]
  list?: string
  listType?: EmbedListType
  index?: number
  autoplay: boolean
  mute: boolean
  controls: boolean
  chromeless: boolean
  disableKeyboard: boolean
  start?: number
  end?: number
  loop: boolean
  allowFullscreen: boolean
  allowPip: boolean
  ccLoadPolicy?: 0 | 1
  ccLangPref?: string
  hl?: string
  showAnnotations: boolean
  modestBranding: boolean
  rel: 0 | 1
  color: EmbedColor
  playsInline: boolean
  enableJsApi: boolean
  origin?: string
  widgetId?: string | number
  fit: EmbedFit
  background: EmbedBackground
  volume?: number
  playbackRate?: number
  quality?: 'auto' | number
  preferHighQuality?: boolean
  sponsorBlock: boolean
  ambientMode: boolean
  showTitle: boolean
}

export type BuildEmbedUrlOptions = {
  videoId?: string
  playlist?: readonly string[]
  list?: string
  listType?: EmbedListType
  index?: number
  autoplay?: boolean
  mute?: boolean
  controls?: boolean
  chromeless?: boolean
  disableKeyboard?: boolean
  start?: number
  end?: number
  loop?: boolean
  fs?: boolean
  pip?: boolean
  ccLoadPolicy?: 0 | 1
  ccLangPref?: string
  hl?: string
  ivLoadPolicy?: 1 | 3
  modestBranding?: boolean
  rel?: 0 | 1
  color?: EmbedColor
  playsInline?: boolean
  enableJsApi?: boolean
  origin?: string
  widgetId?: string | number
  fit?: EmbedFit
  background?: EmbedBackground
  volume?: number
  playbackRate?: number
  quality?: 'auto' | number
  /** Let Auto replace queued video with a sharper picture on fast connections. Manual quality still wins. */
  preferHighQuality?: boolean
  sponsorBlock?: boolean
  ambientMode?: boolean
  showTitle?: boolean
}

const DEFAULT_EMBED_ORIGIN = FTUBE_ORIGIN
const EMBED_MAX_RATE = Math.max(MAX_RATE, 4)

/** Clamps a playback rate into the range supported by FTube embeds. */
export const clampEmbedPlaybackRate = (rate: number): number =>
  Math.min(EMBED_MAX_RATE, Math.max(MIN_RATE, rate))

const YOUTUBE_QUALITY_LABELS: Record<string, number> = {
  tiny: 144,
  small: 240,
  medium: 360,
  large: 480,
  hd720: 720,
  hd1080: 1080,
  hd1440: 1440,
  hd2160: 2160,
  highres: 4320,
}

/** Whether `pathname` targets the standalone embed player (`/embed` or `/embed/:id`). */
export const isEmbedPath = (pathname: string): boolean => /^\/embed(?:\/[^/]+)?\/?$/.test(pathname)

/** Whether the embed at an address plays nothing by itself, so that it can do without the player until somebody wants the video. */
export const waitsForPress = ({ pathname, search }: Pick<URL, 'pathname' | 'search'>): boolean => {
  if (!isEmbedPath(pathname)) return false
  const { autoplay, chromeless } = parseEmbedRoute(pathname, search)
  return !autoplay && !chromeless
}

/** Canonical embed host origin, escaping ephemeral FKN sandbox hostnames (`*.sdbx.app` / `*.sdbx.localhost`). */
export const embedOrigin = (origin?: string): string => {
  const raw = origin ?? (typeof location !== 'undefined' ? location.origin : DEFAULT_EMBED_ORIGIN)
  if (!raw || raw === 'null') return DEFAULT_EMBED_ORIGIN
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return DEFAULT_EMBED_ORIGIN
    if (isSandboxHostname(parsed.hostname)) return DEFAULT_EMBED_ORIGIN
    return parsed.origin
  } catch {
    return DEFAULT_EMBED_ORIGIN
  }
}

const parseBooleanFlag = (value: string | null): boolean | undefined => {
  if (value === null) return undefined
  const normalized = value.trim().toLowerCase()
  if (normalized === '1' || normalized === 'true') return true
  if (normalized === '0' || normalized === 'false') return false
  return undefined
}

const parseCleanId = (value: string | null | undefined): string | undefined => {
  if (!value) return undefined
  const trimmed = value.trim()
  if (!trimmed || /[\s/\\?#]/.test(trimmed)) return undefined
  return trimmed
}

const parseEmbedTime = (value: string | null): number | undefined => {
  if (!value) return undefined
  const trimmed = value.trim()
  if (/^\d+(?:\.\d+)?s?$/i.test(trimmed)) {
    const parsed = Number.parseFloat(trimmed)
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined
  }
  return parseStartSeconds(trimmed)
}

const parsePositiveIndex = (value: string | null): number | undefined => {
  const trimmed = value?.trim()
  if (!trimmed || !/^\d+$/.test(trimmed)) return undefined
  const parsed = Number(trimmed)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined
}

const parseOriginParam = (value: string | null): string | undefined => {
  if (!value) return undefined
  try {
    const parsed = new URL(value.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
    return parsed.origin
  } catch {
    return undefined
  }
}

const parseWidgetId = (value: string | null): string | number | undefined => {
  if (!value) return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (/^-?\d+$/.test(trimmed)) {
    const numeric = Number(trimmed)
    if (Number.isSafeInteger(numeric)) return numeric
  }
  return trimmed
}

/** Parses a YouTube quality string (`hd720`, `720p`, `720`, `auto`, `default`) into `'auto' | number`. */
export const parseEmbedQuality = (raw: unknown): 'auto' | number | undefined => {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Math.min(4320, Math.max(144, Math.round(raw))) : undefined
  }
  if (typeof raw !== 'string') return undefined
  const normalized = raw.trim().toLowerCase()
  if (!normalized) return undefined
  if (normalized === 'auto' || normalized === 'default') return 'auto'
  if (Object.hasOwn(YOUTUBE_QUALITY_LABELS, normalized)) return YOUTUBE_QUALITY_LABELS[normalized]
  const numericMatch = /^(\d{3,4})p?$/.exec(normalized)
  if (!numericMatch) return undefined
  const height = Number.parseInt(numericMatch[1]!, 10)
  return Number.isFinite(height) ? Math.min(4320, Math.max(144, height)) : undefined
}

/** Maps an FTube pixel height or `'auto'` into YouTube's embed quality level label. */
export const formatYoutubeQualityLabel = (height: number | 'auto' | undefined): string => {
  if (height === undefined || height === 'auto') return 'auto'
  if (height <= 180) return 'tiny'
  if (height <= 300) return 'small'
  if (height <= 420) return 'medium'
  if (height <= 540) return 'large'
  if (height <= 800) return 'hd720'
  if (height <= 1200) return 'hd1080'
  if (height <= 1600) return 'hd1440'
  if (height <= 2880) return 'hd2160'
  return 'highres'
}

const parsePlaylistParam = (value: string | null): string[] => {
  if (!value) return []
  return value
    .split(',')
    .map(part => parseCleanId(part))
    .filter((id): id is string => id !== undefined)
}

/**
 * Parses `/embed/:videoId` (including `/embed/videoseries` and `/embed?v=...` or `?list=...`) plus all standard
 * YouTube embed parameters and FTube extensions (`ui=0`, `fit=cover`, `bg=transparent`, etc.).
 */
export const parseEmbedRoute = (pathname: string, search: string): EmbedConfig => {
  const query = new URLSearchParams(search)
  const segments = pathname.replace(/\/+$/, '').split('/').filter(Boolean)
  const pathSegment = segments[0] === 'embed' && segments.length >= 2 ? safeDecode(segments[1]!) : undefined
  const rawVideoId = pathSegment && pathSegment.toLowerCase() !== 'videoseries' ? pathSegment : query.get('v')
  const videoId = parseCleanId(rawVideoId)

  const list = parseCleanId(query.get('list'))
  const rawListType = query.get('listType')?.trim().toLowerCase()
  const listType: EmbedListType | undefined = rawListType === 'playlist' || rawListType === 'user_uploads' || rawListType === 'search'
    ? rawListType
    : undefined
  const index = list ? parsePositiveIndex(query.get('index')) : undefined
  const playlist = parsePlaylistParam(query.get('playlist'))

  const uiFlag = query.get('ui')?.trim().toLowerCase()
  const chromeless = uiFlag === '0' || uiFlag === 'false' || uiFlag === 'none'
    || parseBooleanFlag(query.get('chromeless')) === true
    || parseBooleanFlag(query.get('hideui')) === true

  const rawControls = query.get('controls')?.trim().toLowerCase()
  const controls = chromeless
    ? false
    : rawControls === '0' || rawControls === 'false'
      ? false
      : true

  const autoplay = parseBooleanFlag(query.get('autoplay')) === true
  const mute = parseBooleanFlag(query.get('mute')) === true || parseBooleanFlag(query.get('muted')) === true
  const explicitDisableKb = parseBooleanFlag(query.get('disablekb'))
  const disableKeyboard = explicitDisableKb ?? chromeless

  const start = parseEmbedTime(query.get('start')) ?? parseEmbedTime(query.get('t'))
  const rawEnd = parseEmbedTime(query.get('end'))
  const end = rawEnd !== undefined && rawEnd > 0 && rawEnd > (start ?? 0) ? rawEnd : undefined

  const loop = parseBooleanFlag(query.get('loop')) === true
  const allowFullscreen = chromeless ? false : parseBooleanFlag(query.get('fs')) !== false
  const pipParam = parseBooleanFlag(query.get('pip'))
  const allowPip = chromeless ? false : (pipParam ?? controls)

  const rawCcPolicy = parseBooleanFlag(query.get('cc_load_policy'))
  const ccLoadPolicy: 0 | 1 | undefined = rawCcPolicy === true ? 1 : rawCcPolicy === false ? 0 : undefined
  const ccLangPref = query.get('cc_lang_pref')?.trim() || undefined
  const hl = query.get('hl')?.trim() || undefined

  const ivPolicy = Number.parseInt(query.get('iv_load_policy')?.trim() ?? '', 10)
  const showAnnotations = chromeless ? false : ivPolicy !== 3
  const modestBranding = chromeless ? true : parseBooleanFlag(query.get('modestbranding')) === true
  const rel: 0 | 1 = parseBooleanFlag(query.get('rel')) === false ? 0 : 1
  const color: EmbedColor = query.get('color')?.trim().toLowerCase() === 'white' ? 'white' : 'red'
  const playsInline = parseBooleanFlag(query.get('playsinline')) !== false
  const enableJsApi = parseBooleanFlag(query.get('enablejsapi')) === true
  const origin = parseOriginParam(query.get('origin'))
  const widgetId = parseWidgetId(query.get('widgetid'))

  const fit: EmbedFit = query.get('fit')?.trim().toLowerCase() === 'cover' ? 'cover' : 'contain'
  const background: EmbedBackground = query.get('bg')?.trim().toLowerCase() === 'transparent' ? 'transparent' : 'black'

  const rawVolume = query.get('volume')?.trim()
  let volume: number | undefined
  if (rawVolume && /^-?\d+(?:\.\d+)?$/.test(rawVolume)) {
    const parsedVolume = Number(rawVolume)
    if (Number.isFinite(parsedVolume)) volume = Math.min(1, Math.max(0, parsedVolume / 100))
  }

  const rawRate = (query.get('speed') ?? query.get('rate'))?.trim()
  let playbackRate: number | undefined
  if (rawRate && /^-?\d+(?:\.\d+)?$/.test(rawRate)) {
    const parsedRate = Number(rawRate)
    if (Number.isFinite(parsedRate)) playbackRate = clampEmbedPlaybackRate(parsedRate)
  }

  const quality = parseEmbedQuality(query.get('quality'))
  const sponsorBlock = chromeless ? false : parseBooleanFlag(query.get('sponsorblock')) === true
  const ambientMode = chromeless ? false : parseBooleanFlag(query.get('ambient')) === true
  const titleFlag = parseBooleanFlag(query.get('title')) ?? parseBooleanFlag(query.get('showinfo'))
  const showTitle = chromeless ? false : (titleFlag ?? controls)

  return {
    ...(videoId ? { videoId } : {}),
    playlist,
    ...(list ? { list } : {}),
    ...(listType ? { listType } : {}),
    ...(index !== undefined ? { index } : {}),
    autoplay,
    mute,
    controls,
    chromeless,
    disableKeyboard,
    ...(start !== undefined ? { start } : {}),
    ...(end !== undefined ? { end } : {}),
    loop,
    allowFullscreen,
    allowPip,
    ...(ccLoadPolicy !== undefined ? { ccLoadPolicy } : {}),
    ...(ccLangPref ? { ccLangPref } : {}),
    ...(hl ? { hl } : {}),
    showAnnotations,
    modestBranding,
    rel,
    color,
    playsInline,
    enableJsApi,
    ...(origin ? { origin } : {}),
    ...(widgetId !== undefined ? { widgetId } : {}),
    fit,
    background,
    ...(volume !== undefined ? { volume } : {}),
    ...(playbackRate !== undefined ? { playbackRate } : {}),
    ...(quality !== undefined ? { quality } : {}),
    ...(parseBooleanFlag(query.get('preferHighQuality')) === true ? { preferHighQuality: true } : {}),
    sponsorBlock,
    ambientMode,
    showTitle,
  }
}

/** Builds an FTube `/embed/...` URL, omitting parameters that match defaults. */
export const buildEmbedUrl = (origin: string, options: BuildEmbedUrlOptions): string => {
  const cleanOrigin = embedOrigin(origin)
  const cleanVideoId = parseCleanId(options.videoId)
  const path = cleanVideoId
    ? `/embed/${encodeURIComponent(cleanVideoId)}`
    : options.list
      ? '/embed/videoseries'
      : '/embed'

  const params = new URLSearchParams()
  if (options.chromeless) {
    params.set('ui', '0')
  } else if (options.controls === false) {
    params.set('controls', '0')
  }
  if (options.autoplay) params.set('autoplay', '1')
  if (options.mute) params.set('mute', '1')
  if (options.loop) params.set('loop', '1')
  if (options.playlist && options.playlist.length > 0) params.set('playlist', options.playlist.join(','))
  if (options.list) {
    params.set('list', options.list)
    if (options.listType) params.set('listType', options.listType)
    if (options.index !== undefined && Number.isSafeInteger(options.index) && options.index > 0) {
      params.set('index', String(options.index))
    }
  }
  if (options.start !== undefined && Number.isFinite(options.start) && options.start >= 0) {
    if (options.start > 0 || (options.end !== undefined && options.end > 0)) {
      const formatted = options.start % 1 === 0 ? Math.floor(options.start) : options.start
      params.set('start', String(formatted))
    }
  }
  if (options.end !== undefined && Number.isFinite(options.end) && options.end > (options.start ?? 0)) {
    const roundedEnd = Math.floor(options.end)
    params.set('end', String(options.end % 1 === 0 ? roundedEnd : options.end))
  }
  if (options.enableJsApi) params.set('enablejsapi', '1')
  if (options.disableKeyboard && !options.chromeless) params.set('disablekb', '1')
  if (options.disableKeyboard === false && options.chromeless) params.set('disablekb', '0')
  if (options.fs === false && !options.chromeless) params.set('fs', '0')
  if (options.pip === false && !options.chromeless) params.set('pip', '0')
  if (options.ccLoadPolicy !== undefined) params.set('cc_load_policy', String(options.ccLoadPolicy))
  if (options.ccLangPref) params.set('cc_lang_pref', options.ccLangPref)
  if (options.hl) params.set('hl', options.hl)
  if (options.ivLoadPolicy === 3 && !options.chromeless) params.set('iv_load_policy', '3')
  if (options.modestBranding && !options.chromeless) params.set('modestbranding', '1')
  if (options.rel === 0) params.set('rel', '0')
  if (options.color === 'white') params.set('color', 'white')
  if (options.playsInline === false) params.set('playsinline', '0')
  if (options.fit === 'cover') params.set('fit', 'cover')
  if (options.background === 'transparent') params.set('bg', 'transparent')
  if (options.volume !== undefined && Number.isFinite(options.volume)) {
    params.set('volume', String(Math.round(Math.min(100, Math.max(0, options.volume)))))
  }
  if (options.playbackRate !== undefined && Number.isFinite(options.playbackRate)) {
    params.set('speed', String(clampEmbedPlaybackRate(options.playbackRate)))
  }
  if (options.quality !== undefined) params.set('quality', String(options.quality))
  if (options.preferHighQuality === true) params.set('preferHighQuality', '1')
  if (options.sponsorBlock && !options.chromeless) params.set('sponsorblock', '1')
  if (options.ambientMode && !options.chromeless) params.set('ambient', '1')
  if (options.showTitle === false && !options.chromeless) params.set('title', '0')
  if (options.origin) params.set('origin', options.origin)
  if (options.widgetId !== undefined) params.set('widgetid', String(options.widgetId))

  const search = params.toString()
  return search ? `${cleanOrigin}${path}?${search}` : `${cleanOrigin}${path}`
}
