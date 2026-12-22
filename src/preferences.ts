import {
  DISMISSED_KEY,
  readDismissedPreferences,
  restoreDismissedPreferences,
  subscribeDismissed,
} from './components/dismissed-videos'
import {
  DEFAULT_OVER_SCREEN_SETTINGS,
  getOverScreenSettings,
  OVER_SCREEN_KEY,
  restoreOverScreenSettings,
  subscribeOverScreenSettings,
} from './components/over-screen-messages'
import { readSavedSearchFilters, writeSavedSearchFilters } from './components/search-filters'
import { readDownloadFormatPreference, restoreDownloadFormatPreference } from './downloads/format-selection'
import {
  defaultFeedViewSettings,
  FEED_VIEW_KEY,
  getFeedViewSettings,
  restoreFeedViewSettings,
  subscribeFeedViewSettings,
} from './feeds/settings'
import { DEFAULT_GROUP_ICONS, getGroupIcons, subscribeGroupIcons, writeIcons } from './groups/icons'
import { readAllInboxFilterPreferences, restoreInboxFilterPreferences } from './notifications/filters'
import { DEFAULT_PARTY_CHAT_SETTINGS, PARTY_CHAT_SETTINGS_KEY, partyChatSettings } from './party/over-screen'
import { onPreferenceEdit } from './preference-edits'
import { defaultSettings, dropUnsavedSettings, readStoredSettings, restoreSettings, subscribeSettings } from './settings'

/** All durable FTube user choices that sync across devices through encrypted FKN storage. */
export const preferences = () => {
  const { extensionSeen: _extension, ...settings } = readStoredSettings()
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
  // these three also compare what this build does not know, which preferences() leaves out
  restoreFeedViewSettings(next.feed)
  restoreOverScreenSettings(next.chat)
  partyChatSettings.restore(next.party)
  if (changed('icons')) writeIcons(next.icons)
  if (changed('search')) writeSavedSearchFilters(next.search)
  if (changed('downloads')) restoreDownloadFormatPreference(next.downloads)
  if (changed('dismissed')) restoreDismissedPreferences(next.dismissed)
  if (changed('inboxFilters')) restoreInboxFilterPreferences(next.inboxFilters)
}

/** Drops what the storage refused and shows what it holds, when the account that was chosen under has left this browser. */
export const dropUnsavedPreferences = () => {
  dropUnsavedSettings()
  // these four follow the storage as soon as another tab writes to it
  for (const key of [FEED_VIEW_KEY, OVER_SCREEN_KEY, PARTY_CHAT_SETTINGS_KEY, DISMISSED_KEY]) {
    window.dispatchEvent(Object.assign(new Event('storage'), { key, storageArea: localStorage }))
  }
}

/**
 * Listen to the same stores read by preferences(), including edits outside Settings. The tab that made a change syncs
 * it, so every other open tab, which only follows it, does not read the account's file as well.
 */
export const subscribePreferences = (listener: () => void, followed: () => void) => {
  const own = (_value: unknown, elsewhere: boolean) => { if (elsewhere) followed(); else listener() }
  const stops = [
    subscribeSettings(own), subscribeFeedViewSettings(own), subscribeOverScreenSettings(own),
    partyChatSettings.subscribe(own), subscribeGroupIcons((elsewhere) => own(undefined, elsewhere)), subscribeDismissed(own),
    onPreferenceEdit(listener),
  ]
  return () => stops.forEach(stop => stop())
}
