import type { HomePreferences } from './home-tags'

import { useEffect, useState } from 'preact/hooks'

import { noteFull } from '../account/kept'
import { fill, keepUnknown } from '../merge'
import { homePreferences } from './home-tags'
import { normalizeHexColor } from '../theme/palette'

/** Subscriptions can group uploads by day independently of the card layout. */
export const SUBSCRIPTION_VIEWS = [
  { value: 'mixed', label: 'Mixed feed' },
  { value: 'timeline', label: 'Timeline' },
] as const

export type FeedLayoutMode = 'grid' | 'list'
export type FeedSurface = 'subscriptions' | 'channel' | 'home' | 'other'
export type FeedLayoutSurface = FeedSurface | 'posts' | 'search' | 'history' | 'playlist'
export type ThumbnailPosition = 'start' | 'end'
export type FeedFontFamily = 'default' | 'sans' | 'serif' | 'mono'
export type DurationPreset = 'any' | 'under4' | '4to20' | 'over20' | 'custom'
export type UploadDatePreset = 'any' | 'today' | 'week' | 'month' | 'year'

export type FeedCardStyle = {
  /** Grid: thumbnail width % (60-100). List: thumbnail width px (140-420). */
  thumbSize: number
  /** Start = top (grid) / left (list). End = bottom (grid) / right (list). */
  thumbPosition: ThumbnailPosition
  /** Grid: minimum column width px (220-520). List: max card width px (0 = full width, or 560-1600). */
  cardWidth: number
  /** List: number of grid columns (1-4). */
  listColumns: number
  titleSize: number
  titleColor: string
  boldTitle: boolean
  font: FeedFontFamily
  metaColor: string
  /** 0 hides descriptions unless channel Videos override enables them. */
  descriptionLines: number
  rowGap: number
  cornerRadius: number
}

export type FeedHideOptions = {
  /** Applies only to the Home shelf and inline Short cards. */
  homeShorts: boolean
  /** Category preferences survive a changing set of uploads, without saving video or viewer identifiers. */
  homeMissed: boolean
  channelMissed: boolean
  homeTopics: boolean
  homeNews: boolean
  live: boolean
  premieres: boolean
  upcoming: boolean
  pastStreams: boolean
  watched: boolean
  mostRelevant: boolean
}

export type DurationFilter = {
  preset: DurationPreset
  minMinutes?: number
  maxMinutes?: number
}

export type CustomFeedFilter = {
  id: string
  name: string
  keyword: string
  durationPreset: DurationPreset
  minMinutes?: number
  maxMinutes?: number
  uploadDate: UploadDatePreset
  hideLive?: boolean
  hideWatched?: boolean
  hideShorts?: boolean
  hidePremieres?: boolean
  hideUpcoming?: boolean
  hidePastStreams?: boolean
}

export type FeedViewSettings = {
  home: HomePreferences
  subscriptionsView: typeof SUBSCRIPTION_VIEWS[number]['value']
  layouts: Record<FeedLayoutSurface, FeedLayoutMode>
  showDuration: boolean
  showChannelDescriptions: boolean
  hide: FeedHideOptions
  durationFilter: DurationFilter
  uploadDate: UploadDatePreset
  blockedKeywords: string[]
  blockedChannels: string[]
  customFilters: CustomFeedFilter[]
  activeCustomFilterIds: string[]
  cardStyles: Record<FeedLayoutMode, FeedCardStyle>
}

export const DEFAULT_GRID_CARD_STYLE: FeedCardStyle = {
  thumbSize: 100,
  thumbPosition: 'start',
  cardWidth: 380,
  listColumns: 1,
  titleSize: 16,
  titleColor: '',
  boldTitle: false,
  font: 'default',
  metaColor: '',
  descriptionLines: 0,
  rowGap: 40,
  cornerRadius: 12,
}

export const DEFAULT_LIST_CARD_STYLE: FeedCardStyle = {
  thumbSize: 240,
  thumbPosition: 'start',
  cardWidth: 0,
  listColumns: 1,
  titleSize: 16,
  titleColor: '',
  boldTitle: false,
  font: 'default',
  metaColor: '',
  descriptionLines: 2,
  rowGap: 16,
  cornerRadius: 12,
}

export const DEFAULT_FEED_VIEW_SETTINGS: FeedViewSettings = {
  home: homePreferences(),
  subscriptionsView: 'mixed',
  layouts: {
    subscriptions: 'grid',
    channel: 'grid',
    posts: 'list',
    search: 'list',
    history: 'list',
    playlist: 'list',
    home: 'grid',
    other: 'grid',
  },
  showDuration: true,
  showChannelDescriptions: false,
  hide: {
    homeShorts: false,
    homeMissed: true,
    channelMissed: true,
    homeTopics: true,
    homeNews: true,
    live: false,
    premieres: false,
    upcoming: false,
    pastStreams: false,
    watched: false,
    mostRelevant: false,
  },
  durationFilter: { preset: 'any' },
  uploadDate: 'any',
  blockedKeywords: [],
  blockedChannels: [],
  customFilters: [],
  activeCustomFilterIds: [],
  cardStyles: {
    grid: { ...DEFAULT_GRID_CARD_STYLE },
    list: { ...DEFAULT_LIST_CARD_STYLE },
  },
}

export const FEED_VIEW_KEY = 'yt-client:feed-view'

const FONT_STACKS: Record<Exclude<FeedFontFamily, 'default'>, string> = {
  sans: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  serif: "Georgia, Cambria, 'Times New Roman', serif",
  mono: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
}

/** Card font style options paired with each option's preview font stack. */
export const FEED_FONT_OPTIONS: readonly { value: FeedFontFamily, label: string, fontFamily: string }[] = [
  { value: 'default', label: 'Default', fontFamily: "'Roboto', Arial, sans-serif" },
  { value: 'sans', label: 'Sans-serif', fontFamily: FONT_STACKS.sans },
  { value: 'serif', label: 'Serif', fontFamily: FONT_STACKS.serif },
  { value: 'mono', label: 'Monospace', fontFamily: FONT_STACKS.mono },
]

const SURFACES: readonly FeedLayoutSurface[] = ['subscriptions', 'channel', 'posts', 'search', 'history', 'playlist', 'home', 'other']
const DURATION_PRESETS: readonly DurationPreset[] = ['any', 'under4', '4to20', 'over20', 'custom']
const UPLOAD_DATE_PRESETS: readonly UploadDatePreset[] = ['any', 'today', 'week', 'month', 'year']
const FONTS: readonly FeedFontFamily[] = ['default', 'sans', 'serif', 'mono']

const clampInt = (value: unknown, fallback: number, low: number, high: number) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.round(Math.min(high, Math.max(low, value)))
    : fallback

const coerceLayout = (value: unknown, fallback: FeedLayoutMode = 'grid'): FeedLayoutMode =>
  value === 'grid' || value === 'list' ? value : fallback

const coerceDurationPreset = (value: unknown): DurationPreset =>
  DURATION_PRESETS.includes(value as DurationPreset) ? value as DurationPreset : 'any'

const coerceUploadDate = (value: unknown): UploadDatePreset =>
  UPLOAD_DATE_PRESETS.includes(value as UploadDatePreset) ? value as UploadDatePreset : 'any'

const coerceOptionalMinutes = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(Math.min(10000, value))
    : undefined

const coerceCardStyle = (mode: FeedLayoutMode, raw: unknown): FeedCardStyle => {
  const defaults = mode === 'list' ? DEFAULT_LIST_CARD_STYLE : DEFAULT_GRID_CARD_STYLE
  if (!raw || typeof raw !== 'object') return { ...defaults }
  const input = raw as Partial<Record<keyof FeedCardStyle, unknown>>
  const rawWidth = input.cardWidth
  const cardWidth = mode === 'list'
    ? (rawWidth === 0 ? 0 : clampInt(rawWidth, defaults.cardWidth, 560, 1600))
    : clampInt(rawWidth, defaults.cardWidth, 220, 520)
  return {
    thumbSize: mode === 'list'
      ? clampInt(input.thumbSize, defaults.thumbSize, 140, 420)
      : clampInt(input.thumbSize, defaults.thumbSize, 60, 100),
    thumbPosition: input.thumbPosition === 'end' ? 'end' : 'start',
    cardWidth,
    listColumns: clampInt(input.listColumns, defaults.listColumns, 1, 4),
    titleSize: clampInt(input.titleSize, defaults.titleSize, 12, 26),
    titleColor: normalizeHexColor(input.titleColor) ?? '',
    boldTitle: typeof input.boldTitle === 'boolean' ? input.boldTitle : defaults.boldTitle,
    font: FONTS.includes(input.font as FeedFontFamily) ? input.font as FeedFontFamily : defaults.font,
    metaColor: normalizeHexColor(input.metaColor) ?? '',
    descriptionLines: clampInt(input.descriptionLines, defaults.descriptionLines, 0, 4),
    rowGap: clampInt(input.rowGap, defaults.rowGap, 4, 48),
    cornerRadius: clampInt(input.cornerRadius, defaults.cornerRadius, 0, 28),
  }
}

const coerceStringList = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(trimmed)
  }
  return out
}

const coerceCustomFilters = (raw: unknown): CustomFeedFilter[] => {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: CustomFeedFilter[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Partial<CustomFeedFilter>
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : undefined
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : undefined
    if (!id || !name || seen.has(id)) continue
    seen.add(id)
    let minMinutes = coerceOptionalMinutes(item.minMinutes)
    let maxMinutes = coerceOptionalMinutes(item.maxMinutes)
    if (minMinutes !== undefined && maxMinutes !== undefined && minMinutes > maxMinutes) {
      ;[minMinutes, maxMinutes] = [maxMinutes, minMinutes]
    }
    out.push({
      id,
      name,
      keyword: typeof item.keyword === 'string' ? item.keyword.trim() : '',
      durationPreset: coerceDurationPreset(item.durationPreset),
      minMinutes,
      maxMinutes,
      uploadDate: coerceUploadDate(item.uploadDate),
      ...(item.hideLive ? { hideLive: true } : {}),
      ...(item.hideWatched ? { hideWatched: true } : {}),
      ...(item.hideShorts ? { hideShorts: true } : {}),
      ...(item.hidePremieres ? { hidePremieres: true } : {}),
      ...(item.hideUpcoming ? { hideUpcoming: true } : {}),
      ...(item.hidePastStreams ? { hidePastStreams: true } : {}),
    })
  }
  return out
}

const coerce = (raw: Partial<Record<keyof FeedViewSettings, unknown>>): FeedViewSettings => {
  const rawLayouts = (raw.layouts && typeof raw.layouts === 'object' ? raw.layouts : {}) as Partial<Record<FeedLayoutSurface, unknown>>
  const rawHide = (raw.hide && typeof raw.hide === 'object' ? raw.hide : {}) as Partial<Record<keyof FeedHideOptions, unknown>>
  const rawDuration = (raw.durationFilter && typeof raw.durationFilter === 'object' ? raw.durationFilter : {}) as Partial<DurationFilter>
  const rawCardStyles = (raw.cardStyles && typeof raw.cardStyles === 'object' ? raw.cardStyles : {}) as Partial<Record<FeedLayoutMode, unknown>>
  const customFilters = coerceCustomFilters(raw.customFilters)
  const validFilterIds = new Set(customFilters.map(filter => filter.id))
  const activeCustomFilterIds = Array.isArray(raw.activeCustomFilterIds)
    ? raw.activeCustomFilterIds.filter((id): id is string => typeof id === 'string' && validFilterIds.has(id))
    : []

  return {
    subscriptionsView: raw.subscriptionsView === 'timeline' ? 'timeline' : 'mixed',
    layouts: Object.fromEntries(
      SURFACES.map(surface => [surface, coerceLayout(rawLayouts[surface], DEFAULT_FEED_VIEW_SETTINGS.layouts[surface])]),
    ) as Record<FeedLayoutSurface, FeedLayoutMode>,
    showDuration: typeof raw.showDuration === 'boolean' ? raw.showDuration : DEFAULT_FEED_VIEW_SETTINGS.showDuration,
    showChannelDescriptions: typeof raw.showChannelDescriptions === 'boolean'
      ? raw.showChannelDescriptions
      : DEFAULT_FEED_VIEW_SETTINGS.showChannelDescriptions,
    hide: {
      homeShorts: rawHide.homeShorts === true,
      homeMissed: typeof rawHide.homeMissed === 'boolean' ? rawHide.homeMissed : DEFAULT_FEED_VIEW_SETTINGS.hide.homeMissed,
      channelMissed: typeof rawHide.channelMissed === 'boolean' ? rawHide.channelMissed : DEFAULT_FEED_VIEW_SETTINGS.hide.channelMissed,
      homeTopics: typeof rawHide.homeTopics === 'boolean' ? rawHide.homeTopics : DEFAULT_FEED_VIEW_SETTINGS.hide.homeTopics,
      homeNews: typeof rawHide.homeNews === 'boolean' ? rawHide.homeNews : DEFAULT_FEED_VIEW_SETTINGS.hide.homeNews,
      live: typeof rawHide.live === 'boolean' ? rawHide.live : false,
      premieres: typeof rawHide.premieres === 'boolean' ? rawHide.premieres : false,
      upcoming: typeof rawHide.upcoming === 'boolean' ? rawHide.upcoming : false,
      pastStreams: typeof rawHide.pastStreams === 'boolean' ? rawHide.pastStreams : false,
      watched: typeof rawHide.watched === 'boolean' ? rawHide.watched : false,
      mostRelevant: typeof rawHide.mostRelevant === 'boolean' ? rawHide.mostRelevant : false,
    },
    durationFilter: {
      preset: coerceDurationPreset(rawDuration.preset),
      minMinutes: coerceOptionalMinutes(rawDuration.minMinutes),
      maxMinutes: coerceOptionalMinutes(rawDuration.maxMinutes),
    },
    uploadDate: coerceUploadDate(raw.uploadDate),
    home: homePreferences(raw.home),
    blockedKeywords: coerceStringList(raw.blockedKeywords),
    blockedChannels: coerceStringList(raw.blockedChannels),
    customFilters,
    activeCustomFilterIds: [...new Set(activeCustomFilterIds)],
    cardStyles: {
      grid: coerceCardStyle('grid', rawCardStyles.grid),
      list: coerceCardStyle('list', rawCardStyles.list),
    },
  }
}

const cloneDefaults = (): FeedViewSettings => coerce({})

export const defaultFeedViewSettings = (): FeedViewSettings => cloneDefaults()

const serialize = (value: FeedViewSettings): string => JSON.stringify(value)

const readRaw = (area?: Storage | null): string | null | undefined => {
  try {
    if (area && area !== localStorage) return
    return localStorage.getItem(FEED_VIEW_KEY)
  } catch {
    return undefined
  }
}

const parseRaw = (raw: string | null): FeedViewSettings => {
  if (!raw) return cloneDefaults()
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return cloneDefaults()
    return coerce(parsed as Partial<Record<keyof FeedViewSettings, unknown>>)
  } catch {
    return cloneDefaults()
  }
}

const read = (): FeedViewSettings => parseRaw(readRaw() ?? null)

let cachedRaw: string | null | undefined
let persisted = true
let current = read()
// what listeners were last told, as reading the latest value moves `current` without telling them
let told = current
const listeners = new Set<(settings: FeedViewSettings, elsewhere: boolean) => void>()

const latest = (): FeedViewSettings => {
  if (!persisted) return current
  const raw = readRaw()
  if (raw === undefined || raw === cachedRaw) return current
  cachedRaw = raw
  current = parseRaw(raw)
  return current
}

const publish = (next: FeedViewSettings, elsewhere = false): FeedViewSettings => {
  current = next
  told = next
  for (const listener of listeners) listener(next, elsewhere)
  return next
}

const commit = (next: FeedViewSettings, serialized = keepUnknown(readRaw(), parseRaw, next)): FeedViewSettings => {
  try {
    localStorage.setItem(FEED_VIEW_KEY, serialized)
    cachedRaw = serialized
    persisted = true
  } catch {
    noteFull()
    // storage unavailable (private mode or quota): in-memory state stays authoritative
    cachedRaw = undefined
    persisted = false
  }
  return publish(next)
}

if (typeof window !== 'undefined') window.addEventListener?.('storage', (event: StorageEvent) => {
  if (event.key !== FEED_VIEW_KEY && event.key !== null) return
  const raw = readRaw(event.storageArea)
  if (raw === undefined) return
  cachedRaw = raw
  persisted = true
  const next = parseRaw(raw)
  current = next
  if (serialize(next) !== serialize(told)) publish(next, true)
})

export const getFeedViewSettings = (): FeedViewSettings => latest()

/** `elsewhere` tells a change followed from another tab from one made here. */
export const subscribeFeedViewSettings = (listener: (settings: FeedViewSettings, elsewhere: boolean) => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Reloads store state from storage; used by unit tests after seeding localStorage directly. */
export const reloadFeedViewSettings = (): FeedViewSettings => {
  cachedRaw = undefined
  persisted = true
  return commit(read())
}

export const useFeedViewSettings = (): FeedViewSettings => {
  const [value, setValue] = useState<FeedViewSettings>(() => latest())
  useEffect(() => {
    setValue(latest())
    return subscribeFeedViewSettings(setValue)
  }, [])
  return value
}

export const updateFeedViewSettings = (patch: Partial<FeedViewSettings>): FeedViewSettings =>
  commit(coerce({ ...latest(), ...patch }))

/** Synced settings as this build reads them, without what only a newer build knows. */
export const readFeedViewSettings = (values: object): FeedViewSettings => coerce(values)

/** Replaces all that is stored, word for word: what only a newer build knows comes and goes with an account too. */
export const restoreFeedViewSettings = (values: object): FeedViewSettings => {
  const next = coerce(values)
  const serialized = JSON.stringify(fill(values, next))
  return persisted && serialized === (readRaw() ?? serialize(latest())) ? latest() : commit(next, serialized)
}

export const setFeedLayout = (surface: FeedLayoutSurface, layout: FeedLayoutMode): FeedViewSettings => {
  const base = latest()
  return commit(coerce({
    ...base,
    layouts: { ...base.layouts, [surface]: layout },
  }))
}

export const updateFeedHide = (patch: Partial<FeedHideOptions>): FeedViewSettings => {
  const base = latest()
  return commit(coerce({
    ...base,
    hide: { ...base.hide, ...patch },
  }))
}

export const updateFeedCardStyle = (mode: FeedLayoutMode, patch: Partial<FeedCardStyle>): FeedViewSettings => {
  const base = latest()
  return commit(coerce({
    ...base,
    cardStyles: {
      ...base.cardStyles,
      [mode]: { ...base.cardStyles[mode], ...patch },
    },
  }))
}

export const resetFeedCardStyle = (mode: FeedLayoutMode): FeedViewSettings => {
  const base = latest()
  return commit(coerce({
    ...base,
    cardStyles: {
      ...base.cardStyles,
      [mode]: mode === 'list' ? { ...DEFAULT_LIST_CARD_STYLE } : { ...DEFAULT_GRID_CARD_STYLE },
    },
  }))
}

export const addBlockedKeyword = (keyword: string): FeedViewSettings => {
  const base = latest()
  const trimmed = keyword.trim()
  if (!trimmed) return base
  return commit(coerce({
    ...base,
    blockedKeywords: [...base.blockedKeywords, trimmed],
  }))
}

export const removeBlockedKeyword = (keyword: string): FeedViewSettings => {
  const base = latest()
  const target = keyword.trim().toLowerCase()
  return commit(coerce({
    ...base,
    blockedKeywords: base.blockedKeywords.filter(entry => entry.toLowerCase() !== target),
  }))
}

export const addBlockedChannel = (channel: string): FeedViewSettings => {
  const base = latest()
  const trimmed = channel.trim()
  if (!trimmed) return base
  return commit(coerce({
    ...base,
    blockedChannels: [...base.blockedChannels, trimmed],
  }))
}

export const removeBlockedChannel = (channel: string): FeedViewSettings => {
  const base = latest()
  const target = channel.trim().toLowerCase()
  return commit(coerce({
    ...base,
    blockedChannels: base.blockedChannels.filter(entry => entry.toLowerCase() !== target),
  }))
}

export const addCustomFeedFilter = (input: Omit<CustomFeedFilter, 'id'>): FeedViewSettings => {
  const base = latest()
  const name = input.name.trim()
  if (!name) return base
  const id = `cf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const created: CustomFeedFilter = { ...input, id, name }
  return commit(coerce({
    ...base,
    customFilters: [...base.customFilters, created],
  }))
}

export const removeCustomFeedFilter = (id: string): FeedViewSettings => {
  const base = latest()
  return commit(coerce({
    ...base,
    customFilters: base.customFilters.filter(entry => entry.id !== id),
    activeCustomFilterIds: base.activeCustomFilterIds.filter(activeId => activeId !== id),
  }))
}

export const toggleCustomFeedFilter = (id: string): FeedViewSettings => {
  const base = latest()
  const active = base.activeCustomFilterIds.includes(id)
  return commit(coerce({
    ...base,
    activeCustomFilterIds: active
      ? base.activeCustomFilterIds.filter(activeId => activeId !== id)
      : [...base.activeCustomFilterIds, id],
  }))
}

export const resetFeedViewSettings = (): FeedViewSettings => {
  cachedRaw = undefined
  persisted = true
  return commit(cloneDefaults())
}

/** Maps feed card style choices into CSS custom properties without disturbing unmodified Grid geometry. */
export const feedCardCssVars = (layout: FeedLayoutMode, style: FeedCardStyle): Record<string, string> => {
  const vars: Record<string, string> = {}
  if (layout === 'list') {
    vars['--feed-list-thumb-width'] = `${style.thumbSize}px`
    if (style.cardWidth > 0) vars['--feed-list-max-width'] = `${style.cardWidth}px`
    if (style.listColumns > 1) vars['--feed-list-columns'] = String(style.listColumns)
    vars['--feed-row-gap'] = `${style.rowGap}px`
  } else {
    if (style.thumbSize < 100) vars['--feed-grid-thumb-width'] = `${style.thumbSize}%`
    if (style.cardWidth !== DEFAULT_GRID_CARD_STYLE.cardWidth) vars['--feed-grid-card-width'] = `${style.cardWidth}px`
    if (style.rowGap !== DEFAULT_GRID_CARD_STYLE.rowGap) vars['--feed-row-gap'] = `${style.rowGap}px`
  }
  if (style.titleSize !== 16) vars['--feed-title-size'] = `${style.titleSize}px`
  if (style.boldTitle) vars['--feed-title-weight'] = '700'
  if (style.titleColor) vars['--feed-title-color'] = style.titleColor
  if (style.metaColor) vars['--feed-meta-color'] = style.metaColor
  if (style.font !== 'default') vars['--feed-font-family'] = FONT_STACKS[style.font]
  if (style.cornerRadius !== 12) vars['--feed-thumb-radius'] = `${style.cornerRadius}px`
  return vars
}
