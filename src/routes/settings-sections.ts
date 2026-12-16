/** Identifier for a section in the `/settings` side navigation. */
export type SettingsSectionId =
  | 'general'
  | 'notifications'
  | 'customization'
  | 'time-management'
  | 'playback'
  | 'privacy'
  | 'advanced'

export const SETTINGS_SECTIONS: readonly { id: SettingsSectionId, label: string, title: string }[] = [
  { id: 'general', label: 'General', title: 'Choose your preferences' },
  { id: 'notifications', label: 'Notifications', title: 'Choose when and how to be notified' },
  { id: 'customization', label: 'Customization', title: 'Customize FTube' },
  { id: 'time-management', label: 'Time management', title: 'Manage your viewing time' },
  { id: 'playback', label: 'Playback and performance', title: 'Control your video viewing experience' },
  { id: 'privacy', label: 'Privacy', title: 'Manage what FTube stores and shares' },
  { id: 'advanced', label: 'Advanced settings', title: 'Connection and advanced options' },
]

const SECTION_ALIASES: Record<string, SettingsSectionId> = {
  general: 'general',
  notifications: 'notifications',
  customization: 'customization',
  appearance: 'customization',
  'emoji-picker': 'customization',
  'time-management': 'time-management',
  time: 'time-management',
  playback: 'playback',
  'playback-and-performance': 'playback',
  privacy: 'privacy',
  advanced: 'advanced',
  'advanced-settings': 'advanced',
}

/** Identifier for a sub-tab within the `/settings` Customization section. */
export type CustomizationTabId = 'appearance' | 'player' | 'emoji-picker'

/** Ordered tabs displayed under `/settings?section=customization`. */
export const CUSTOMIZATION_TABS: readonly { id: CustomizationTabId, label: string }[] = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'player', label: 'Player' },
  { id: 'emoji-picker', label: 'Emoji picker' },
]

/**
 * Resolves the active sub-tab within `/settings?section=customization`, keeping
 * `#custom-appearance` and default `/settings?section=customization` on the first tab.
 */
export const readCustomizationTab = (search: string, hash: string): CustomizationTabId => {
  if (hash.replace(/^#/, '') === 'custom-appearance') return 'appearance'
  const tab = new URLSearchParams(search).get('tab')
  if (tab === 'player') return 'player'
  if (tab === 'emoji-picker') return 'emoji-picker'
  return 'appearance'
}

/**
 * Resolves the active `/settings` section from query and hash parameters,
 * keeping legacy `?tab=appearance` and `#custom-appearance` deep links working.
 */
export const readSettingsSection = (search: string, hash: string): SettingsSectionId => {
  const query = new URLSearchParams(search)
  const rawSection = query.get('section') ?? query.get('tab')
  if (rawSection && Object.hasOwn(SECTION_ALIASES, rawSection)) {
    return SECTION_ALIASES[rawSection]!
  }
  const cleanHash = hash.replace(/^#/, '')
  if (cleanHash === 'custom-appearance') return 'customization'
  if (cleanHash && Object.hasOwn(SECTION_ALIASES, cleanHash)) {
    return SECTION_ALIASES[cleanHash]!
  }
  return 'general'
}

/** Topics narrow one section without moving a setting or changing its stored value. */
const TOPICS: Partial<Record<SettingsSectionId | CustomizationTabId, readonly (readonly [string, string])[]>> = {
  general: [
    ['feeds', 'Feeds'], ['recommendations', 'Recommendations'], ['shorts', 'Shorts'], ['comments', 'Comments'],
    ['navigation', 'Navigation'], ['sharing', 'Sharing'],
  ],
  playback: [
    ['video', 'Quality & view'], ['options', 'Playback'], ['speed', 'Speed'], ['captions', 'Subtitles'],
    ['ambient', 'Ambient mode'], ['addons', 'Add-ons'],
  ],
  appearance: [
    ['theme', 'Theme'], ['background', 'Background'], ['handle', 'Seek handle'], ['icon', 'App icon'],
  ],
  player: [
    ['bar', 'Player bar'], ['menu', 'Settings menu'], ['seek', 'Seek bar'], ['repeat', 'Repeat'], ['video', 'Video & fullscreen'],
  ],
  'emoji-picker': [
    ['defaults', 'Defaults'], ['layout', 'Layout'], ['behavior', 'Behavior'],
  ],
  privacy: [
    ['history', 'History'], ['sync', 'Settings sync'], ['activity', 'Live activity'], ['youtube', 'YouTube account'],
  ],
}

/** Unknown topics fall back to All. Only catalog IDs can reach a panel selector. */
export const settingsTopics = (search: string, section: SettingsSectionId, tab: CustomizationTabId) => {
  const topics = TOPICS[section === 'customization' ? tab : section] ?? []
  const requested = new URLSearchParams(search).get('group')
  const active = topics.find(([id]) => id === requested)?.[0]
  return { topics, active }
}

/** Build a shareable topic URL, dropping default parameters for the existing Settings routes. */
export const settingsTopicHref = (section: SettingsSectionId, group?: string, tab?: CustomizationTabId) => {
  const params = new URLSearchParams()
  if (section !== 'general') params.set('section', section)
  if (section === 'customization' && tab && tab !== 'appearance') params.set('tab', tab)
  if (group) params.set('group', group)
  return params.size ? `/settings?${params}` : '/settings'
}
