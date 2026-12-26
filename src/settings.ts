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

import { noteFull } from './account/kept'
import { commentView } from './comments/views'
import {
  cloneDefaultEmojiPickerSettings,
  coerceEmojiPickerSettings,
  DEFAULT_EMOJI_PICKER_SETTINGS,
} from './components/emoji-picker-settings'
import { normalizeLanguageCode, ORIGINAL_VOICE } from './frame/captions'
import { fill, merge, record, same, WHOLE } from './merge'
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
  resumeVideos: boolean
  /** Stops FTube's own watch history, the one kept while signed out of YouTube. */
  historyPaused: boolean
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
  /** The speed last picked for each channel, by its ID, while speeds are remembered for each channel. */
  channelSpeeds?: Record<string, number>
  // a ceiling on the video height, not an exact pick: ABR still moves below it
  quality: QualityPreference
  stableVolume: boolean
  // the language last picked under Audio track, or ORIGINAL_VOICE; unset until then, which plays the original as well
  audioLanguage?: string
  captionsEnabled: boolean
  // a track's language, or the language of the last Auto-translate, which youtube.com remembers the same way
  captionsLanguage?: string
  captionsSecondLanguage?: string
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
  /** The small window opens by itself when the tab of a playing video is left, and closes on the way back. */
  pipOnLeave: boolean
  showDislikes: boolean
  skipSponsors: boolean
  deArrow: boolean
  deArrowTitles: boolean
  deArrowThumbnails: boolean
  guideCollapsed: boolean
  hideShorts: boolean
  keyboardNavigation: boolean
  quickShareButton: boolean
  // The header tips share the original extension offer's opt-out.
  suggestExtension: boolean
  // a CACHE rather than a preference, and the live DOM signal always wins over it
  extensionSeen?: boolean
  // set once YouTube knew the person on FTube's own jar, so that their other devices look for that sign-in (saved-sign-in.ts)
  youtubeSignIn?: boolean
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
  liveActivity: LiveActivitySettings
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'device',
  autoplay: true,
  resumeVideos: true,
  historyPaused: false,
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
  pipOnLeave: false,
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
  autoTranslateComments: true,
  commentTranslateLanguage: undefined,
  emojiPicker: DEFAULT_EMOJI_PICKER_SETTINGS,
  pageBackground: DEFAULT_PAGE_BACKGROUND,
  liveActivity: DEFAULT_LIVE_ACTIVITY_SETTINGS,
}

const STORAGE_KEY = 'yt-client:settings'

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

const coerceAudioLanguage = (value: unknown) =>
  value === ORIGINAL_VOICE ? ORIGINAL_VOICE : typeof value === 'string' ? normalizeLanguageCode(value) : undefined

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

const coerceChannelSpeeds = (value: unknown) => record(value)
  ? Object.fromEntries(Object.entries(value).flatMap(([id, rate]) => typeof rate === 'number' && Number.isFinite(rate) ? [[id, toRate(rate)]] : []))
  : undefined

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
    resumeVideos: typeof stored.resumeVideos === 'boolean' ? stored.resumeVideos : DEFAULT_SETTINGS.resumeVideos,
    historyPaused: stored.historyPaused === true,
    removeWatchedLater: stored.removeWatchedLater === true,
    shortsAutoAdvance: stored.shortsAutoAdvance === true,
    shortsAutoplay: typeof stored.shortsAutoplay === 'boolean' ? stored.shortsAutoplay : DEFAULT_SETTINGS.shortsAutoplay,
    hoverPreview: typeof stored.hoverPreview === 'boolean' ? stored.hoverPreview : DEFAULT_SETTINGS.hoverPreview,
    volume: typeof volume === 'number' && Number.isFinite(volume) ? clamp(volume, 0, 1) : DEFAULT_SETTINGS.volume,
    muted: typeof stored.muted === 'boolean' ? stored.muted : DEFAULT_SETTINGS.muted,
    playbackRate: typeof playbackRate === 'number' && Number.isFinite(playbackRate) ? toRate(playbackRate, maxPlaybackRate) : DEFAULT_SETTINGS.playbackRate,
    maxPlaybackRate,
    channelSpeeds: coerceChannelSpeeds(stored.channelSpeeds),
    quality: quality === 'auto' || (typeof quality === 'number' && Number.isFinite(quality))
      ? quality
      : DEFAULT_SETTINGS.quality,
    stableVolume: typeof stored.stableVolume === 'boolean' ? stored.stableVolume : DEFAULT_SETTINGS.stableVolume,
    audioLanguage: coerceAudioLanguage(stored.audioLanguage),
    captionsEnabled: typeof stored.captionsEnabled === 'boolean' ? stored.captionsEnabled : DEFAULT_SETTINGS.captionsEnabled,
    captionsLanguage: typeof captionsLanguage === 'string' ? normalizeLanguageCode(captionsLanguage) : undefined,
    captionsSecondLanguage: typeof stored.captionsSecondLanguage === 'string' ? normalizeLanguageCode(stored.captionsSecondLanguage) : undefined,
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
    pipOnLeave: stored.pipOnLeave === true,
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
    youtubeSignIn: stored.youtubeSignIn === true ? true : undefined,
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
    liveActivity: coerceLiveActivitySettings(stored.liveActivity),
  }
}

/** Stored or synced settings as this build reads them, without what only a newer build knows. */
export const readSettings = (values: object): Settings => coerce(values)

const fallbackDefaults = (): Settings => ({
  ...DEFAULT_SETTINGS,
  ...playerProfileDraft(),
  emojiPicker: cloneDefaultEmojiPickerSettings(),
  pageBackground: cloneDefaultPageBackground(),
  liveActivity: cloneDefaultLiveActivitySettings(),
})

export const defaultSettings = (): Settings => fallbackDefaults()

type StoredSettings = Partial<Record<keyof Settings, unknown>>

const readStored = (area?: Storage | null): StoredSettings | null | undefined => {
  try {
    if (area && area !== localStorage) return
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return null
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as StoredSettings
    }
  } catch {
    // An unreadable entry differs from another tab explicitly removing the settings.
  }
}

const read = (): Settings => {
  const stored = readStored()
  return stored ? coerce(stored) : fallbackDefaults()
}

/** `elsewhere` tells a change followed from another tab from one made in this tab. */
type SettingsListener = (settings: Settings, elsewhere: boolean) => void

let current = read()
// changes the storage refused (private mode, quota): they stand in this tab, and are stored with its next save
let unsaved: Partial<Settings> = {}
const listeners = new Set<SettingsListener>()

const pick = <Key extends keyof Settings>(settings: Settings, keys: readonly Key[]) =>
  Object.fromEntries(keys.map(key => [key, settings[key]])) as Pick<Settings, Key>

const differing = (a: Settings, b: Settings) =>
  (Object.keys({ ...a, ...b }) as (keyof Settings)[]).filter(key => !same(a[key], b[key]))

const PLAYER_SETUP_KEYS = Object.keys(playerProfileDraft())
// every save writes these; an optional setting is left out while it is unset
const ALWAYS_STORED_KEYS = (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[])
  .filter(key => DEFAULT_SETTINGS[key] !== undefined && !PLAYER_SETUP_KEYS.includes(key))

/** The stored settings, with this tab's own for any that a tab running an older build did not know and left out. */
const adopt = (stored: StoredSettings): Settings => ({
  ...coerce(stored),
  ...pick(current, ALWAYS_STORED_KEYS.filter(key => !Object.hasOwn(stored, key))),
  // the player setup is one choice, whose menu order also follows from its pages
  ...(PLAYER_SETUP_KEYS.some(key => Object.hasOwn(stored, key)) ? {} : playerProfileDraft(current)),
})

const savedIn = (stored: ReturnType<typeof readStored>): Settings => {
  if (stored === undefined) return current
  return stored ? adopt(stored) : fallbackDefaults()
}

/** The settings as any tab last saved them. */
export const readLatestSettings = (): Settings => ({ ...savedIn(readStored()), ...unsaved })

/**
 * `next` as it is stored. Only what it changed of `saved` is replayed on the stored values, so an option that a newer
 * build saved stays, inside a group of options too. `chosen` were picked by the person, and replace a stored value even
 * where this build reads both the same.
 */
const storable = (
  stored: ReturnType<typeof readStored>, saved: Settings, next: Settings, chosen: readonly (keyof Settings)[] = [],
): Settings => {
  const values = {
    ...fill(merge(stored ?? {}, saved, next), next) as Settings,
    ...pick(next, chosen.filter(key => !record(next[key]))),
  }
  // An older value is read by what stands beside it. One that would now read as something else is stored as it is here.
  return { ...values, ...pick(next, differing(coerce(values), next)) }
}

/** The settings as stored, word for word, for the account sync: what only a newer build can read passes through it. */
export const readStoredSettings = (): Settings => {
  const stored = readStored()
  const saved = savedIn(stored)
  return storable(stored, saved, { ...saved, ...unsaved })
}

// what a tab keeps from one video to the next: its sound, captions and view
const TAB_KEYS = [
  'volume', 'muted', 'stableVolume', 'audioLanguage', 'captionsEnabled', 'captionsLanguage', 'captionsSecondLanguage', 'captionsChosen', 'theater',
] as const satisfies readonly (keyof Settings)[]
// and what only the open video keeps, since a later one starts with the defaults set meanwhile
const VIDEO_KEYS = [...TAB_KEYS, 'quality', 'playbackRate', 'maxPlaybackRate'] as const satisfies readonly (keyof Settings)[]

let openVideos = 0
let closingVideos = 0

const ownKeys = (): readonly (keyof Settings)[] => openVideos > 0 ? VIDEO_KEYS : []

const publish = (next: Settings, elsewhere: boolean) => {
  // a value that did not change stays the same object, so nothing that shows it is drawn again
  const changed = new Set(differing(next, current))
  current = { ...next, ...pick(current, (Object.keys(next) as (keyof Settings)[]).filter(key => !changed.has(key))) }
  for (const listener of listeners) listener(current, elsewhere)
  return current
}

/** Takes over what is saved, except the settings `kept`, which stay as this tab has them. */
const follow = (kept: readonly (keyof Settings)[]) => {
  const next = { ...readLatestSettings(), ...pick(current, kept) }
  if (differing(next, current).length > 0) publish(next, true)
}

// Follow what another tab saves. Read the latest value, since another write may have overtaken the queued event.
if (typeof window !== 'undefined') window.addEventListener?.('storage', (event: StorageEvent) => {
  if (event.key !== STORAGE_KEY && event.key !== null) return
  if (readStored(event.storageArea) !== undefined) follow(ownKeys())
})

/** Drops the changes the storage refused, when the account they were made under has left this browser. */
export const dropUnsavedSettings = () => {
  unsaved = {}
  follow(ownKeys())
}

/**
 * Keeps the sound, speed, quality, captions and view of the video open in this tab as they are here, whatever another
 * tab sets for its own: muting one video must not silence another. Returns what ends it, for when the video closes.
 */
export const holdVideoSettings = () => {
  openVideos += 1
  return () => {
    closingVideos += 1
    if (closingVideos === openVideos) follow(TAB_KEYS)
    // The next video of a playlist opens before this runs, and goes on with this tab's sound, captions and view.
    setTimeout(() => {
      closingVideos -= 1
      openVideos -= 1
      if (openVideos === 0) follow([])
    })
  }
}

export const getSettings = () => current

export const subscribeSettings = (listener: SettingsListener) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Every setting, kept synchronized with updates. */
export const useSettings = (): Settings => {
  const [settings, setSettings] = useState(getSettings)
  useEffect(() => {
    // a video that closed since this was drawn has let go of its own
    setSettings(getSettings())
    return subscribeSettings(setSettings)
  }, [])
  return settings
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

const applyPatch = (base: Settings, patch: Partial<Settings>): Settings => {
  const normalizedPatch: Partial<Settings> = {
    ...patch,
    ...('maxPlaybackRate' in patch ? { maxPlaybackRate: coerceMaxRate(patch.maxPlaybackRate) } : {}),
    ...('audioLanguage' in patch ? { audioLanguage: coerceAudioLanguage(patch.audioLanguage) } : {}),
    ...('captionsLanguage' in patch ? { captionsLanguage: normalizeLanguageCode(patch.captionsLanguage) } : {}),
    ...('captionsSecondLanguage' in patch ? { captionsSecondLanguage: normalizeLanguageCode(patch.captionsSecondLanguage) } : {}),
    ...('commentTranslateLanguage' in patch ? { commentTranslateLanguage: normalizeLanguageCode(patch.commentTranslateLanguage) } : {}),
    ...('defaultCommentView' in patch ? { defaultCommentView: commentView(patch.defaultCommentView) } : {}),
    ...('captionsSkipLanguages' in patch ? { captionsSkipLanguages: coerceSkipLanguages(patch.captionsSkipLanguages) } : {}),
    ...('ambientArea' in patch ? { ambientArea: coerceAmbientArea(patch.ambientArea) } : {}),
    ...('ambientSpread' in patch ? { ambientSpread: coerceAmbientSpread(patch.ambientSpread) } : {}),
    ...('ambientFillMode' in patch ? { ambientFillMode: coerceAmbientFillMode(patch.ambientFillMode) } : {}),
    ...('seekBarColor' in patch ? { seekBarColor: normalizeHexColor(patch.seekBarColor) } : {}),
    ...('customThemeColor' in patch ? { customThemeColor: normalizeHexColor(patch.customThemeColor) } : {}),
    ...(
      'sponsorColor' in patch
        ? {
            sponsorColor: patch.sponsorColor === undefined
              ? DEFAULT_SPONSOR_COLOR
              : (normalizeHexColor(patch.sponsorColor) ?? base.sponsorColor),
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
    ? normalizedPatch.customThemeColor && !base.customThemeColor && base.appIcon === 'default' && !base.appIconChosen
      ? { appIcon: 'theme' as AppIconId }
      : !normalizedPatch.customThemeColor && base.customThemeColor && base.appIcon === 'theme' && !base.appIconChosen
        ? { appIcon: 'default' as AppIconId }
        : {}
    : {}
  const nextMaxRate = normalizedPatch.maxPlaybackRate ?? base.maxPlaybackRate
  const candidateRate = typeof normalizedPatch.playbackRate === 'number' && Number.isFinite(normalizedPatch.playbackRate)
    ? normalizedPatch.playbackRate
    : base.playbackRate
  return {
    ...base,
    ...normalizedPatch,
    ...autoAppIcon,
    playbackRate: toRate(candidateRate, nextMaxRate),
    ...('theme' in patch ? { themeChosen: 'themeChosen' in patch ? patch.themeChosen : true } : {}),
    ...('captionsEnabled' in patch ? { captionsChosen: true } : {}),
    ...('appIcon' in patch ? { appIconChosen: 'appIconChosen' in patch ? patch.appIconChosen : true } : {}),
  }
}

const write = (saved: Settings, next: Settings, values: Partial<Settings>): Settings => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(values))
    unsaved = {}
  } catch {
    noteFull()
    // while nothing can be read either, `saved` is this tab's own copy, which holds the changes refused before
    unsaved = { ...(readStored() === undefined ? unsaved : {}), ...pick(next, differing(next, saved)) }
  }
  return next
}

/** Saves one change on top of what any tab saved last, and returns it. `chosen` were picked by the person. */
const save = (change: (latest: Settings) => Settings, chosen: readonly (keyof Settings)[] = []): Settings => {
  const stored = readStored()
  const saved = savedIn(stored)
  const next = change({ ...saved, ...unsaved })
  return write(saved, next, storable(stored, saved, next, chosen))
}

export const updateSettings = (patch: Partial<Settings>) => {
  if ('quality' in patch || 'playbackRate' in patch) {
    clearTabPlaybackFields({
      quality: 'quality' in patch,
      playbackRate: 'playbackRate' in patch,
    })
  }
  if ('maxPlaybackRate' in patch) clampTabPlaybackRate(coerceMaxRate(patch.maxPlaybackRate))
  const chosen = Object.keys(patch) as (keyof Settings)[]
  // A group of options was filled in from this tab's copy, and another tab may have changed one of them since.
  const onto = (latest: Settings) => {
    // a switch of player profile brings a whole setup, not to be mixed with the one another tab switched to
    const switched = patch.playerProfiles !== undefined && patch.playerProfiles.activeId !== latest.playerProfiles.activeId
    const partial = (key: keyof Settings) => record(patch[key]) && !WHOLE.has(key) && !(switched && PLAYER_SETUP_KEYS.includes(key))
    return applyPatch(latest, Object.fromEntries(chosen.map(key =>
      [key, partial(key) ? merge(latest[key], current[key], patch[key]) : patch[key]])) as Partial<Settings>)
  }
  const saved = save(onto, chosen)
  const own = ownKeys()
  return publish(own.length > 0 ? onto({ ...saved, ...pick(current, own) }) : saved, false)
}

/**
 * Restore persisted choices without the side effects of a user picking a new
 * theme, caption track or app icon. Tab overrides, extension detection and the
 * video open in this tab stay as they are here.
 */
export const restoreSettings = (values: Partial<Settings>) => {
  const { extensionSeen } = readLatestSettings()
  const next = { ...coerce(values), extensionSeen }
  // word for word, with what a newer build saved in them
  write(savedIn(readStored()), next, { ...next, ...values, extensionSeen })
  const here = { ...next, ...pick(current, ownKeys()) }
  if (here.maxPlaybackRate !== current.maxPlaybackRate) clampTabPlaybackRate(here.maxPlaybackRate)
  return publish(here, false)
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
  const lookOf = ({ theme, customThemeColor, appIcon }: Settings) => [theme, customThemeColor, appIcon].join()
  let look = lookOf(current)
  let seekColor: string | undefined
  const applySeekColor = (color?: string) => {
    if (seekColor === color) return
    document.documentElement.style.setProperty('--seek-color', color ?? '')
    seekColor = color
  }
  applySeekColor(current.seekBarColor)
  const unsubscribe = subscribeSettings((settings) => {
    applySeekColor(settings.seekBarColor)
    if (lookOf(settings) === look) return
    look = lookOf(settings)
    applyTheme(settings.theme)
  })
  return () => {
    media.removeEventListener('change', onChange)
    unsubscribe()
  }
}
