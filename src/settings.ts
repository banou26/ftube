import type { CommentView } from './comments/views'
import type { EmojiPickerSettings } from './components/emoji-picker-settings'
import type { AmbientArea, AmbientFillMode } from './player/ambient-options'
import type { CaptionLook } from './player/caption-style'
import type { PlayerProfileDraft } from './player/control-profiles'
import type { MiniplayerPosition } from './player/miniplayer-size'
import type { TheaterMode } from './player/theater'
import type { LiveActivitySettings } from './social/live-activity-settings'
import type { AppIconId } from './theme/app-icon'
import type { PageBackgroundSettings } from './theme/background'
import type { SeekHandle } from './theme/seek-handle'

import { useEffect, useState } from 'preact/hooks'

import { commentView } from './comments/views'
import {
  cloneDefaultEmojiPickerSettings,
  coerceEmojiPickerSettings,
  DEFAULT_EMOJI_PICKER_SETTINGS,
} from './components/emoji-picker-settings'
import { normalizeLanguageCode } from './frame/captions'
import {
  AMBIENT_AREA_DEFAULT,
  AMBIENT_FILL_MODE_DEFAULT,
  AMBIENT_SPREAD_DEFAULT,
  coerceAmbientArea,
  coerceAmbientFillMode,
  coerceAmbientSpread,
} from './player/ambient-options'
import { CAPTION_OPTIONS } from './player/caption-style'
import { coerceActionLayout } from './player/action-layout'
import { coercePlayerBarLayout, coercePlayerMenuHidden, coercePlayerMenuOrder } from './player/control-layout'
import {
  coercePlayerProfiles,
  DEFAULT_SPONSOR_COLOR,
  playerCustomization,
  playerProfileDraft,
} from './player/control-profiles'
import { coerceMenuLayout } from './player/menu-layout'
import { coerceMiniplayerPosition, coerceMiniplayerWidth } from './player/miniplayer-size'
import { coerceMaxRate, MAX_RATE, toRate } from './player/rates'
import { coerceRepeatBarAction } from './player/repeat'
import { coerceSegmentRules } from './player/segment-options'
import { clampTabPlaybackRate, clearTabPlaybackFields } from './player/tab-playback'
import { coerceTheaterMode } from './player/theater'
import {
  cloneDefaultLiveActivitySettings,
  coerceLiveActivitySettings,
  DEFAULT_LIVE_ACTIVITY_SETTINGS,
} from './social/live-activity-settings'
import { applyAppIcon, coerceAppIcon } from './theme/app-icon'
import { cloneDefaultPageBackground, coercePageBackground, DEFAULT_PAGE_BACKGROUND } from './theme/background'
import { deleteBackgroundImage } from './theme/background-storage'
import { applyCustomPalette, normalizeHexColor } from './theme/palette'
import { coerceSeekHandle } from './theme/seek-handle'

export type ThemePreference = 'device' | 'light' | 'dark'

export type QualityPreference = 'auto' | number

export type CaptionPosition = { x: number, y: number }

export { DEFAULT_SPONSOR_COLOR }

export type Settings = PlayerProfileDraft & {
  theme: ThemePreference
  autoplay: boolean
  /** Remove a saved reminder only after uninterrupted, complete Watch playback. */
  removeWatchedLater: boolean
  /** Advance in the full Shorts feed. The miniplayer has its own autoplay switch. */
  shortsAutoAdvance: boolean
  shortsAutoplay: boolean
  hoverPreview: boolean
  volume: number
  muted: boolean
  playbackRate: number
  maxPlaybackRate: number
  // a ceiling on the video height, not an exact pick: ABR still moves below it
  quality: QualityPreference
  stableVolume: boolean
  captionsEnabled: boolean
  // a track's language, or the language of the last Auto-translate, which youtube.com remembers the same way
  captionsLanguage?: string
  // normalized BCP-47 languages where captions stay suppressed automatically unless toggled manually
  captionsSkipLanguages: string[]
  // set once a person turns captions on or off; until then each video shows the track YouTube recommends for it, if any
  captionsChosen?: boolean
  // the Subtitles Options panel's rows: fonts, colors and edges by name, opacities as fractions, the size in percent
  captionFont: string
  captionColor: string
  captionSize: number
  captionBackground: string
  captionBackgroundOpacity: number
  captionEdge: string
  captionOpacity: number
  captionPosition?: CaptionPosition
  theater: TheaterMode
  /** Keep the active Watch video above the discussion on two-column pages. */
  stickyOnScroll: boolean
  ambientMode: boolean
  ambientArea: AmbientArea
  ambientSpread: number
  ambientFillMode: AmbientFillMode
  annotations: boolean
  autoChapters: boolean
  sleepTimerEnabled: boolean
  miniplayerWidth?: number
  miniplayerPosition?: MiniplayerPosition
  /** Persisted key kept for backwards compatibility; closes the in-page miniplayer on any navigation. */
  logoClosesMiniplayer: boolean
  showDislikes: boolean
  skipSponsors: boolean
  deArrow: boolean
  deArrowTitles: boolean
  deArrowThumbnails: boolean
  guideCollapsed: boolean
  hideShorts: boolean
  keyboardNavigation: boolean
  quickShareButton: boolean
  // off for good once dismissed: an offer that keeps coming back after being declined is an ad
  suggestExtension: boolean
  // a CACHE rather than a preference, and the live DOM signal always wins over it
  extensionSeen?: boolean
  // set when a person picks a theme; before 2026-11-05 the first visit saved the old Dark default as if chosen
  themeChosen?: boolean
  customThemeColor?: string
  seekHandle: SeekHandle
  appIcon: AppIconId
  appIconChosen?: boolean
  timedComments: boolean
  defaultCommentView: CommentView
  autoTranslateComments: boolean
  commentTranslateLanguage?: string
  emojiPicker: EmojiPickerSettings
  pageBackground: PageBackgroundSettings
  shareLiveActivity: boolean
  liveActivity: LiveActivitySettings
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'device',
  autoplay: true,
  removeWatchedLater: false,
  shortsAutoAdvance: false,
  shortsAutoplay: true,
  hoverPreview: true,
  volume: 1,
  muted: false,
  playbackRate: 1,
  maxPlaybackRate: MAX_RATE,
  quality: 'auto',
  stableVolume: false,
  captionsEnabled: false,
  captionsSkipLanguages: [],
  captionFont: 'Proportional Sans-Serif',
  captionColor: 'White',
  captionSize: 100,
  captionBackground: 'Black',
  captionBackgroundOpacity: 0.75,
  captionEdge: 'None',
  captionOpacity: 1,
  theater: 'default',
  stickyOnScroll: false,
  ambientMode: true,
  ambientArea: AMBIENT_AREA_DEFAULT,
  ambientSpread: AMBIENT_SPREAD_DEFAULT,
  ambientFillMode: AMBIENT_FILL_MODE_DEFAULT,
  annotations: false,
  autoChapters: false,
  sleepTimerEnabled: true,
  miniplayerWidth: undefined,
  miniplayerPosition: undefined,
  logoClosesMiniplayer: false,
  showDislikes: true,
  skipSponsors: true,
  deArrow: false,
  deArrowTitles: true,
  deArrowThumbnails: true,
  guideCollapsed: false,
  hideShorts: false,
  keyboardNavigation: false,
  quickShareButton: false,
  suggestExtension: true,
  customThemeColor: undefined,
  seekHandle: { kind: 'default' },
  appIcon: 'default',
  ...playerProfileDraft(),
  timedComments: false,
  defaultCommentView: 'top',
  autoTranslateComments: false,
  commentTranslateLanguage: undefined,
  emojiPicker: DEFAULT_EMOJI_PICKER_SETTINGS,
  pageBackground: DEFAULT_PAGE_BACKGROUND,
  shareLiveActivity: false,
  liveActivity: DEFAULT_LIVE_ACTIVITY_SETTINGS,
}

const STORAGE_KEY = 'yt-client:settings'

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

const coerceSkipLanguages = (value: unknown): string[] => {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const next: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const code = normalizeLanguageCode(item)
    if (!code) continue
    const key = code.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    next.push(code)
  }
  return next
}

// storage is user-editable and survives across versions of this code, so one bad entry must not take out the whole store
const coerce = (stored: Partial<Record<keyof Settings, unknown>>): Settings => {
  const theme = stored.theme
  const quality = stored.quality
  const volume = stored.volume
  const playbackRate = stored.playbackRate
  const maxPlaybackRate = coerceMaxRate(stored.maxPlaybackRate)
  const captionsLanguage = stored.captionsLanguage
  const rawPosition = stored.captionPosition as { x?: unknown, y?: unknown } | null | undefined
  const captionPosition = rawPosition && typeof rawPosition === 'object'
    && typeof rawPosition.x === 'number' && Number.isFinite(rawPosition.x)
    && typeof rawPosition.y === 'number' && Number.isFinite(rawPosition.y)
    ? { x: clamp(rawPosition.x, 0, 1), y: clamp(rawPosition.y, 0, 1) }
    : undefined
  return {
    theme: theme === 'light' || (theme === 'dark' && stored.themeChosen === true) ? theme : DEFAULT_SETTINGS.theme,
    autoplay: typeof stored.autoplay === 'boolean' ? stored.autoplay : DEFAULT_SETTINGS.autoplay,
    removeWatchedLater: stored.removeWatchedLater === true,
    shortsAutoAdvance: stored.shortsAutoAdvance === true,
    shortsAutoplay: typeof stored.shortsAutoplay === 'boolean' ? stored.shortsAutoplay : DEFAULT_SETTINGS.shortsAutoplay,
    hoverPreview: typeof stored.hoverPreview === 'boolean' ? stored.hoverPreview : DEFAULT_SETTINGS.hoverPreview,
    volume: typeof volume === 'number' && Number.isFinite(volume) ? clamp(volume, 0, 1) : DEFAULT_SETTINGS.volume,
    muted: typeof stored.muted === 'boolean' ? stored.muted : DEFAULT_SETTINGS.muted,
    playbackRate: typeof playbackRate === 'number' && Number.isFinite(playbackRate) ? toRate(playbackRate, maxPlaybackRate) : DEFAULT_SETTINGS.playbackRate,
    maxPlaybackRate,
    quality: quality === 'auto' || (typeof quality === 'number' && Number.isFinite(quality))
      ? quality
      : DEFAULT_SETTINGS.quality,
    stableVolume: typeof stored.stableVolume === 'boolean' ? stored.stableVolume : DEFAULT_SETTINGS.stableVolume,
    captionsEnabled: typeof stored.captionsEnabled === 'boolean' ? stored.captionsEnabled : DEFAULT_SETTINGS.captionsEnabled,
    captionsLanguage: typeof captionsLanguage === 'string' ? normalizeLanguageCode(captionsLanguage) : undefined,
    captionsSkipLanguages: coerceSkipLanguages(stored.captionsSkipLanguages),
    // an off stored without the mark is the default every write saves, not a choice; an on could only have been chosen
    captionsChosen: stored.captionsChosen === true || stored.captionsEnabled === true ? true : undefined,
    ...Object.fromEntries(CAPTION_OPTIONS.map(({ key, choices }) => [
      key,
      choices.some(choice => choice.value === stored[key]) ? stored[key] : DEFAULT_SETTINGS[key],
    ])) as CaptionLook,
    captionPosition,
    theater: coerceTheaterMode(stored.theater),
    stickyOnScroll: stored.stickyOnScroll === true,
    ambientMode: typeof stored.ambientMode === 'boolean' ? stored.ambientMode : DEFAULT_SETTINGS.ambientMode,
    ambientArea: coerceAmbientArea(stored.ambientArea),
    ambientSpread: coerceAmbientSpread(stored.ambientSpread),
    ambientFillMode: coerceAmbientFillMode(stored.ambientFillMode),
    annotations: typeof stored.annotations === 'boolean' ? stored.annotations : DEFAULT_SETTINGS.annotations,
    autoChapters: typeof stored.autoChapters === 'boolean' ? stored.autoChapters : DEFAULT_SETTINGS.autoChapters,
    sleepTimerEnabled: typeof stored.sleepTimerEnabled === 'boolean' ? stored.sleepTimerEnabled : DEFAULT_SETTINGS.sleepTimerEnabled,
    miniplayerWidth: coerceMiniplayerWidth(stored.miniplayerWidth),
    miniplayerPosition: coerceMiniplayerPosition(stored.miniplayerPosition),
    logoClosesMiniplayer: typeof stored.logoClosesMiniplayer === 'boolean' ? stored.logoClosesMiniplayer : DEFAULT_SETTINGS.logoClosesMiniplayer,
    showDislikes: typeof stored.showDislikes === 'boolean' ? stored.showDislikes : DEFAULT_SETTINGS.showDislikes,
    skipSponsors: typeof stored.skipSponsors === 'boolean' ? stored.skipSponsors : DEFAULT_SETTINGS.skipSponsors,
    deArrow: typeof stored.deArrow === 'boolean' ? stored.deArrow : DEFAULT_SETTINGS.deArrow,
    deArrowTitles: typeof stored.deArrowTitles === 'boolean' ? stored.deArrowTitles : DEFAULT_SETTINGS.deArrowTitles,
    deArrowThumbnails: typeof stored.deArrowThumbnails === 'boolean' ? stored.deArrowThumbnails : DEFAULT_SETTINGS.deArrowThumbnails,
    guideCollapsed: typeof stored.guideCollapsed === 'boolean' ? stored.guideCollapsed : DEFAULT_SETTINGS.guideCollapsed,
    hideShorts: typeof stored.hideShorts === 'boolean' ? stored.hideShorts : DEFAULT_SETTINGS.hideShorts,
    keyboardNavigation: typeof stored.keyboardNavigation === 'boolean' ? stored.keyboardNavigation : DEFAULT_SETTINGS.keyboardNavigation,
    quickShareButton: typeof stored.quickShareButton === 'boolean' ? stored.quickShareButton : DEFAULT_SETTINGS.quickShareButton,
    suggestExtension: typeof stored.suggestExtension === 'boolean' ? stored.suggestExtension : DEFAULT_SETTINGS.suggestExtension,
    extensionSeen: typeof stored.extensionSeen === 'boolean' ? stored.extensionSeen : undefined,
    themeChosen: stored.themeChosen === true ? true : undefined,
    customThemeColor: normalizeHexColor(stored.customThemeColor),
    seekHandle: coerceSeekHandle(stored.seekHandle),
    appIcon: coerceAppIcon(stored.appIcon),
    appIconChosen: stored.appIconChosen === true ? true : undefined,
    ...playerProfileDraft(stored),
    timedComments: typeof stored.timedComments === 'boolean' ? stored.timedComments : DEFAULT_SETTINGS.timedComments,
    defaultCommentView: commentView(stored.defaultCommentView),
    autoTranslateComments: typeof stored.autoTranslateComments === 'boolean'
      ? stored.autoTranslateComments
      : DEFAULT_SETTINGS.autoTranslateComments,
    commentTranslateLanguage: typeof stored.commentTranslateLanguage === 'string'
      ? normalizeLanguageCode(stored.commentTranslateLanguage)
      : undefined,
    emojiPicker: coerceEmojiPickerSettings(stored.emojiPicker),
    pageBackground: coercePageBackground(stored.pageBackground),
    shareLiveActivity: typeof stored.shareLiveActivity === 'boolean'
      ? stored.shareLiveActivity
      : DEFAULT_SETTINGS.shareLiveActivity,
    liveActivity: coerceLiveActivitySettings(stored.liveActivity),
  }
}

const fallbackDefaults = (): Settings => ({
  ...DEFAULT_SETTINGS,
  ...playerProfileDraft(),
  emojiPicker: cloneDefaultEmojiPickerSettings(),
  pageBackground: cloneDefaultPageBackground(),
  liveActivity: cloneDefaultLiveActivitySettings(),
})

export const defaultSettings = (): Settings => fallbackDefaults()

const readStored = (area?: Storage | null): Partial<Record<keyof Settings, unknown>> | null | undefined => {
  try {
    if (area && area !== localStorage) return
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return null
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Partial<Record<keyof Settings, unknown>>
    }
  } catch {
    // An unreadable entry differs from another tab explicitly removing the settings.
  }
}

const read = (): Settings => {
  const stored = readStored()
  return stored ? coerce(stored) : fallbackDefaults()
}

let persisted = true
let current = read()
const listeners = new Set<(settings: Settings) => void>()

export const readLatestSettings = (): Settings => {
  if (!persisted) return current
  const stored = readStored()
  if (stored === undefined) return current
  return stored ? coerce(stored) : fallbackDefaults()
}

const publish = (next: Settings) => {
  current = next
  for (const listener of listeners) listener(next)
  return next
}

// Read the latest value, since another write may have overtaken the queued event.
// A profile change should update open editors without replaying playback or account settings.
if (typeof window !== 'undefined') window.addEventListener?.('storage', (event: StorageEvent) => {
  if (event.key !== STORAGE_KEY && event.key !== null) return
  const stored = readStored(event.storageArea)
  if (stored === undefined) return
  const profile = playerProfileDraft(stored ?? undefined)
  if (stored && !Object.keys(profile).some(key => Object.hasOwn(stored, key))) return
  if (JSON.stringify(profile) !== JSON.stringify(playerProfileDraft(current))) publish({ ...current, ...profile })
})

export const getSettings = () => current

export const subscribeSettings = (listener: (settings: Settings) => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Current value of one setting key, kept synchronized with updates. */
export const useSetting = <Key extends keyof Settings>(key: Key): Settings[Key] => {
  const [value, setValue] = useState<Settings[Key]>(() => current[key])
  useEffect(() => {
    setValue(current[key])
    return subscribeSettings(settings => setValue(settings[key]))
  }, [key])
  return value
}

export const updateSettings = (patch: Partial<Settings>) => {
  const normalizedPatch: Partial<Settings> = {
    ...patch,
    ...('maxPlaybackRate' in patch ? { maxPlaybackRate: coerceMaxRate(patch.maxPlaybackRate) } : {}),
    ...('captionsLanguage' in patch ? { captionsLanguage: normalizeLanguageCode(patch.captionsLanguage) } : {}),
    ...('commentTranslateLanguage' in patch ? { commentTranslateLanguage: normalizeLanguageCode(patch.commentTranslateLanguage) } : {}),
    ...('defaultCommentView' in patch ? { defaultCommentView: commentView(patch.defaultCommentView) } : {}),
    ...('captionsSkipLanguages' in patch ? { captionsSkipLanguages: coerceSkipLanguages(patch.captionsSkipLanguages) } : {}),
    ...('ambientArea' in patch ? { ambientArea: coerceAmbientArea(patch.ambientArea) } : {}),
    ...('ambientSpread' in patch ? { ambientSpread: coerceAmbientSpread(patch.ambientSpread) } : {}),
    ...('ambientFillMode' in patch ? { ambientFillMode: coerceAmbientFillMode(patch.ambientFillMode) } : {}),
    ...('customThemeColor' in patch ? { customThemeColor: normalizeHexColor(patch.customThemeColor) } : {}),
    ...(
      'sponsorColor' in patch
        ? {
            sponsorColor: patch.sponsorColor === undefined
              ? DEFAULT_SPONSOR_COLOR
              : (normalizeHexColor(patch.sponsorColor) ?? current.sponsorColor),
          }
        : {}
    ),
    ...('theater' in patch ? { theater: coerceTheaterMode(patch.theater) } : {}),
    ...('miniplayerWidth' in patch ? { miniplayerWidth: coerceMiniplayerWidth(patch.miniplayerWidth) } : {}),
    ...('miniplayerPosition' in patch ? { miniplayerPosition: coerceMiniplayerPosition(patch.miniplayerPosition) } : {}),
    ...('seekHandle' in patch ? { seekHandle: coerceSeekHandle(patch.seekHandle) } : {}),
    ...('appIcon' in patch ? { appIcon: coerceAppIcon(patch.appIcon) } : {}),
    ...('fullscreenActionLayout' in patch ? { fullscreenActionLayout: coerceActionLayout(patch.fullscreenActionLayout) } : {}),
    ...('playerBarLayout' in patch ? { playerBarLayout: coercePlayerBarLayout(patch.playerBarLayout) } : {}),
    ...('playerMenuHidden' in patch ? { playerMenuHidden: coercePlayerMenuHidden(patch.playerMenuHidden) } : {}),
    ...('playerMenuOrder' in patch ? { playerMenuOrder: coercePlayerMenuOrder(patch.playerMenuOrder) } : {}),
    ...('playerMenuLayout' in patch ? { playerMenuLayout: coerceMenuLayout(patch.playerMenuLayout) } : {}),
    ...('playerProfiles' in patch ? { playerProfiles: coercePlayerProfiles(patch.playerProfiles) } : {}),
    ...('sponsorRules' in patch ? { sponsorRules: coerceSegmentRules(patch.sponsorRules) } : {}),
    ...('repeatBarAction' in patch ? { repeatBarAction: coerceRepeatBarAction(patch.repeatBarAction) } : {}),
    ...('emojiPicker' in patch ? { emojiPicker: coerceEmojiPickerSettings(patch.emojiPicker) } : {}),
    ...('pageBackground' in patch ? { pageBackground: coercePageBackground(patch.pageBackground) } : {}),
    ...('liveActivity' in patch ? { liveActivity: coerceLiveActivitySettings(patch.liveActivity) } : {}),
  }
  const hasCustomColor = 'customThemeColor' in patch
  const autoAppIcon = hasCustomColor && !('appIcon' in patch)
    ? normalizedPatch.customThemeColor && !current.customThemeColor && current.appIcon === 'default' && !current.appIconChosen
      ? { appIcon: 'theme' as AppIconId }
      : !normalizedPatch.customThemeColor && current.customThemeColor && current.appIcon === 'theme' && !current.appIconChosen
        ? { appIcon: 'default' as AppIconId }
        : {}
    : {}
  const nextMaxRate = normalizedPatch.maxPlaybackRate ?? current.maxPlaybackRate
  const candidateRate = typeof normalizedPatch.playbackRate === 'number' && Number.isFinite(normalizedPatch.playbackRate)
    ? normalizedPatch.playbackRate
    : current.playbackRate
  const next: Settings = {
    ...current,
    ...normalizedPatch,
    ...autoAppIcon,
    playbackRate: toRate(candidateRate, nextMaxRate),
    ...('theme' in patch ? { themeChosen: 'themeChosen' in patch ? patch.themeChosen : true } : {}),
    ...('captionsEnabled' in patch ? { captionsChosen: true } : {}),
    ...('appIcon' in patch ? { appIconChosen: 'appIconChosen' in patch ? patch.appIconChosen : true } : {}),
  }
  if ('quality' in patch || 'playbackRate' in patch) {
    clearTabPlaybackFields({
      quality: 'quality' in patch,
      playbackRate: 'playbackRate' in patch,
    })
  }
  if ('maxPlaybackRate' in patch) {
    clampTabPlaybackRate(nextMaxRate)
  }
  return commit(next)
}

const commit = (next: Settings) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    persisted = true
  } catch {
    // storage unavailable (private mode, quota): the in-memory value still stands
    persisted = false
  }
  return publish(next)
}

/**
 * Restore persisted choices without the side effects of a user picking a new
 * theme, caption track or app icon. Tab overrides and local files stay here.
 */
export const restoreSettings = (values: Partial<Settings>) => {
  const next = coerce(values)
  next.extensionSeen = current.extensionSeen
  next.pageBackground.imageId = current.pageBackground.imageId
  next.pageBackground.imageName = current.pageBackground.imageName
  if (next.maxPlaybackRate !== current.maxPlaybackRate) clampTabPlaybackRate(next.maxPlaybackRate)
  return commit(next)
}

export const resetCustomAppearance = () =>
  updateSettings({
    customThemeColor: undefined,
    seekHandle: { ...DEFAULT_SETTINGS.seekHandle },
    appIcon: DEFAULT_SETTINGS.appIcon,
    appIconChosen: undefined,
  })

/** Restores the default page background independently of theme mode, palette, seek handle, and app icon. */
export const resetPageBackground = () => {
  const prevImageId = current.pageBackground.imageId
  const next = updateSettings({ pageBackground: cloneDefaultPageBackground() })
  if (prevImageId) void deleteBackgroundImage(prevImageId)
  return next
}

/** Restore the active player setup independently of other profiles and playback preferences. */
export const resetPlayerCustomization = () => updateSettings(playerCustomization())

/** Restores default emoji picker layout, skin tone default, and behavior options. */
export const resetEmojiPickerCustomization = () =>
  updateSettings({
    emojiPicker: cloneDefaultEmojiPickerSettings(),
  })

const prefersLight = () => {
  try {
    return window.matchMedia('(prefers-color-scheme: light)').matches
  } catch {
    return false
  }
}

export const resolveTheme = (preference: ThemePreference): 'light' | 'dark' =>
  preference === 'device' ? (prefersLight() ? 'light' : 'dark') : preference

const THEME_COLOR = { dark: '#0f0f0f', light: '#f9f9f9' }

export const applyTheme = (preference: ThemePreference = current.theme) => {
  const resolved = resolveTheme(preference)
  if (typeof document === 'undefined') return resolved
  document.documentElement.dataset.theme = resolved
  const palette = applyCustomPalette(current.customThemeColor, resolved)
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', palette?.['--bg-base'] ?? THEME_COLOR[resolved])
  applyAppIcon(current.appIcon, current.customThemeColor, resolved)
  return resolved
}

export const watchDeviceTheme = () => {
  let media: MediaQueryList
  try {
    media = window.matchMedia('(prefers-color-scheme: light)')
  } catch {
    return () => {}
  }
  const onChange = () => {
    if (current.theme === 'device') applyTheme('device')
  }
  media.addEventListener('change', onChange)
  const unsubscribe = subscribeSettings((settings) => applyTheme(settings.theme))
  return () => {
    media.removeEventListener('change', onChange)
    unsubscribe()
  }
}
