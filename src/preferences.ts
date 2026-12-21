import {
  readDismissedPreferences,
  restoreDismissedPreferences,
  subscribeDismissed,
} from './components/dismissed-videos'
import {
  DEFAULT_OVER_SCREEN_SETTINGS,
  getOverScreenSettings,
  subscribeOverScreenSettings,
  updateOverScreenSettings,
} from './components/over-screen-messages'
import { readSavedSearchFilters, writeSavedSearchFilters } from './components/search-filters'
import { readDownloadFormatPreference, restoreDownloadFormatPreference } from './downloads/format-selection'
import {
  defaultFeedViewSettings,
  getFeedViewSettings,
  subscribeFeedViewSettings,
  updateFeedViewSettings,
} from './feeds/settings'
import { DEFAULT_GROUP_ICONS, getGroupIcons, subscribeGroupIcons, writeIcons } from './groups/icons'
import { readAllInboxFilterPreferences, restoreInboxFilterPreferences } from './notifications/filters'
import { DEFAULT_PARTY_CHAT_SETTINGS, partyChatSettings } from './party/over-screen'
import { onPreferenceEdit } from './preference-edits'
import { defaultSettings, readLatestSettings, restoreSettings, subscribeSettings } from './settings'

/** All durable FTube user choices that sync across devices through encrypted FKN storage. */
export const preferences = () => {
  const { extensionSeen: _extension, ...settings } = readLatestSettings()
  return {
    settings,
    feed: getFeedViewSettings(),
    chat: getOverScreenSettings(),
    party: partyChatSettings.get(),
    icons: getGroupIcons(),
    search: readSavedSearchFilters(),
    downloads: readDownloadFormatPreference(),
    dismissed: readDismissedPreferences(),
    inboxFilters: readAllInboxFilterPreferences(),
  }
}

type Preferences = ReturnType<typeof preferences>

/** Canonical default preference shape used to separate missing legacy keys from explicit removals. */
export const defaultPreferences = (): Preferences => {
  const { extensionSeen: _extension, ...settings } = defaultSettings()
  return {
    settings,
    feed: defaultFeedViewSettings(),
    chat: { ...DEFAULT_OVER_SCREEN_SETTINGS },
    party: {
      ...DEFAULT_PARTY_CHAT_SETTINGS,
      overScreen: { ...DEFAULT_OVER_SCREEN_SETTINGS },
    },
    icons: [...DEFAULT_GROUP_ICONS],
    search: {},
    downloads: {},
    dismissed: { videos: [], channels: [] },
    inboxFilters: {},
  }
}

/** Restore through each store's validator so mounted views update without a reload. */
export const applyPreferences = (next: Preferences) => {
  const current = preferences()
  const changed = (key: keyof Preferences) => JSON.stringify(next[key]) !== JSON.stringify(current[key])
  if (changed('settings')) restoreSettings(next.settings)
  if (changed('feed')) updateFeedViewSettings(next.feed)
  if (changed('chat')) updateOverScreenSettings(next.chat)
  if (changed('party')) partyChatSettings.update(next.party)
  if (changed('icons')) writeIcons(next.icons)
  if (changed('search')) writeSavedSearchFilters(next.search)
  if (changed('downloads')) restoreDownloadFormatPreference(next.downloads)
  if (changed('dismissed')) restoreDismissedPreferences(next.dismissed)
  if (changed('inboxFilters')) restoreInboxFilterPreferences(next.inboxFilters)
}

/** Listen to the same stores read by preferences(), including edits outside Settings. */
export const subscribePreferences = (listener: () => void) => {
  const stops = [
    // the tab that made a change syncs it, so every other open tab does not read the account's file as well
    subscribeSettings((_settings, elsewhere) => { if (!elsewhere) listener() }),
    subscribeFeedViewSettings(listener), subscribeOverScreenSettings(listener),
    partyChatSettings.subscribe(listener), subscribeGroupIcons(listener), subscribeDismissed(listener),
    onPreferenceEdit(listener),
  ]
  return () => stops.forEach(stop => stop())
}
