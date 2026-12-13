import { getOverScreenSettings, subscribeOverScreenSettings, updateOverScreenSettings } from './components/over-screen-messages'
import { readSavedSearchFilters, writeSavedSearchFilters } from './components/search-filters'
import { readDownloadFormatPreference, restoreDownloadFormatPreference } from './downloads/format-selection'
import { getFeedViewSettings, subscribeFeedViewSettings, updateFeedViewSettings } from './feeds/settings'
import { getGroupIcons, subscribeGroupIcons, writeIcons } from './groups/icons'
import { partyChatSettings } from './party/over-screen'
import { onPreferenceEdit } from './preference-edits'
import { getSettings, restoreSettings, subscribeSettings } from './settings'

/** Only durable FTube choices cross devices. An uploaded file belongs to this browser's IndexedDB. */
export const preferences = () => {
  const { extensionSeen: _extension, pageBackground, ...settings } = getSettings()
  const { imageId: _id, imageName: _name, ...background } = pageBackground
  return {
    settings: { ...settings, pageBackground: background },
    feed: getFeedViewSettings(),
    chat: getOverScreenSettings(),
    party: partyChatSettings.get(),
    icons: getGroupIcons(),
    search: readSavedSearchFilters(),
    downloads: readDownloadFormatPreference(),
  }
}

type Preferences = ReturnType<typeof preferences>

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
}

/** Listen to the same stores read by preferences(), including edits outside Settings. */
export const subscribePreferences = (listener: () => void) => {
  const stops = [
    subscribeSettings(listener), subscribeFeedViewSettings(listener), subscribeOverScreenSettings(listener),
    partyChatSettings.subscribe(listener), subscribeGroupIcons(listener), onPreferenceEdit(listener),
  ]
  return () => stops.forEach(stop => stop())
}
