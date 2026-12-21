/** Line Discord's member list shows while watching: the video's title, the channel, or FTube's name. */
export type LiveActivityStatusDisplayOption = 'title' | 'detail' | 'name'

/** Selectable choices for which line appears as member-list status text. */
export const LIVE_ACTIVITY_STATUS_DISPLAY_OPTIONS: readonly { value: LiveActivityStatusDisplayOption, label: string }[] = [
  { value: 'title', label: 'Video title' },
  { value: 'detail', label: 'Channel' },
  { value: 'name', label: 'FTube' },
]

/** Granular content filters and display preferences for FTube's Discord Rich Presence. */
export type LiveActivitySettings = {
  videos: boolean
  shorts: boolean
  livestreams: boolean
  showChannel: boolean
  showThumbnail: boolean
  showTimestamps: boolean
  showButtons: boolean
  showWhilePaused: boolean
  autoWatchTogether: boolean
  statusDisplay: LiveActivityStatusDisplayOption
}

/** Default Rich Presence preferences when `shareLiveActivity` is turned on. */
export const DEFAULT_LIVE_ACTIVITY_SETTINGS: LiveActivitySettings = {
  videos: true,
  shorts: true,
  livestreams: true,
  showChannel: true,
  showThumbnail: true,
  showTimestamps: true,
  showButtons: true,
  showWhilePaused: false,
  autoWatchTogether: false,
  statusDisplay: 'title',
}

const STATUS_DISPLAY_SET = new Set<string>(LIVE_ACTIVITY_STATUS_DISPLAY_OPTIONS.map(option => option.value))

/** Returns a fresh copy of the default Rich Presence preferences. */
export const cloneDefaultLiveActivitySettings = (): LiveActivitySettings => ({
  ...DEFAULT_LIVE_ACTIVITY_SETTINGS,
})

/** Normalizes persisted or partial Rich Presence preferences to safe booleans and enum values. */
export const coerceLiveActivitySettings = (raw: unknown): LiveActivitySettings => {
  if (!raw || typeof raw !== 'object') return cloneDefaultLiveActivitySettings()
  const record = raw as Partial<Record<keyof LiveActivitySettings, unknown>>
  return {
    videos: typeof record.videos === 'boolean' ? record.videos : DEFAULT_LIVE_ACTIVITY_SETTINGS.videos,
    shorts: typeof record.shorts === 'boolean' ? record.shorts : DEFAULT_LIVE_ACTIVITY_SETTINGS.shorts,
    livestreams: typeof record.livestreams === 'boolean' ? record.livestreams : DEFAULT_LIVE_ACTIVITY_SETTINGS.livestreams,
    showChannel: typeof record.showChannel === 'boolean' ? record.showChannel : DEFAULT_LIVE_ACTIVITY_SETTINGS.showChannel,
    showThumbnail: typeof record.showThumbnail === 'boolean' ? record.showThumbnail : DEFAULT_LIVE_ACTIVITY_SETTINGS.showThumbnail,
    showTimestamps: typeof record.showTimestamps === 'boolean' ? record.showTimestamps : DEFAULT_LIVE_ACTIVITY_SETTINGS.showTimestamps,
    showButtons: typeof record.showButtons === 'boolean' ? record.showButtons : DEFAULT_LIVE_ACTIVITY_SETTINGS.showButtons,
    showWhilePaused: typeof record.showWhilePaused === 'boolean' ? record.showWhilePaused : DEFAULT_LIVE_ACTIVITY_SETTINGS.showWhilePaused,
    autoWatchTogether: typeof record.autoWatchTogether === 'boolean' ? record.autoWatchTogether : DEFAULT_LIVE_ACTIVITY_SETTINGS.autoWatchTogether,
    statusDisplay: typeof record.statusDisplay === 'string' && STATUS_DISPLAY_SET.has(record.statusDisplay)
      ? record.statusDisplay as LiveActivityStatusDisplayOption
      : DEFAULT_LIVE_ACTIVITY_SETTINGS.statusDisplay,
  }
}

/** Shallow value equality across all Rich Presence preference fields. */
export const sameLiveActivitySettings = (a: LiveActivitySettings, b: LiveActivitySettings): boolean =>
  a.videos === b.videos
  && a.shorts === b.shorts
  && a.livestreams === b.livestreams
  && a.showChannel === b.showChannel
  && a.showThumbnail === b.showThumbnail
  && a.showTimestamps === b.showTimestamps
  && a.showButtons === b.showButtons
  && a.showWhilePaused === b.showWhilePaused
  && a.autoWatchTogether === b.autoWatchTogether
  && a.statusDisplay === b.statusDisplay
