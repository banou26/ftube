/** Each page owns its controls. The same order drives desktop, phone and keyboard navigation. */
export const SETTINGS_SECTIONS = [
  { id: 'home', label: 'Home & feeds', group: 'Browsing', hint: 'Cards, recommendations, Shorts and navigation' },
  { id: 'appearance', label: 'Appearance', group: 'Browsing', hint: 'Theme, background, seek handle and app icon' },
  { id: 'comments', label: 'Comments & emoji', group: 'Browsing', hint: 'Comment order, translation and emoji picker' },
  { id: 'extension', label: 'Browser extension', group: 'Browsing', hint: 'FKN extension, YouTube links and header tips' },
  { id: 'playback', label: 'Playback', group: 'Watching', hint: 'Quality, speed, ambient mode and sleep timer' },
  { id: 'player', label: 'Player controls', group: 'Watching', hint: 'Toolbar, seek bar color, profiles and repeat' },
  { id: 'subtitles', label: 'Subtitles', group: 'Watching', hint: 'Languages, automatic captions and style' },
  { id: 'addons', label: 'Add-ons', group: 'Watching', hint: 'SponsorBlock, DeArrow and dislike counts' },
  { id: 'account', label: 'Account & sync', group: 'Account', hint: 'YouTube account and FKN settings sync' },
  { id: 'notifications', label: 'Notifications', group: 'Account', hint: 'Channel alerts and YouTube preferences' },
  { id: 'privacy', label: 'Privacy & sharing', group: 'Account', hint: 'Watch history, sharing and live activity' },
] as const

/** Public section IDs for Settings links and search. */
export type SettingsSectionId = typeof SETTINGS_SECTIONS[number]['id']

const aliases = new Map<string, SettingsSectionId>([
  ['general', 'home'], ['customization', 'appearance'], ['custom-appearance', 'appearance'], ['emoji-picker', 'comments'],
  ['time', 'playback'], ['time-management', 'playback'], ['playback-and-performance', 'playback'],
  ['advanced', 'account'], ['advanced-settings', 'account'],
])

const sectionOf = (value: string | null) => SETTINGS_SECTIONS.find(s => s.id === value)?.id ?? aliases.get(value ?? '')

// Saved topic links predate the individual pages. Scope each legacy group to
// its original section, since "video", for example, had two meanings.
const legacy: Partial<Record<SettingsSectionId, Record<string, [SettingsSectionId, string]>>> = {
  home: {
    feeds: ['home', 'subscriptions-layout'], shorts: ['home', 'hide-shorts'], comments: ['comments', 'default-comment-view'],
    navigation: ['home', 'keyboard-navigation'], sharing: ['privacy', 'quick-share-button'],
    recommendations: ['home', 'home-missed'],
  },
  playback: {
    video: ['playback', 'playback-quality'], options: ['playback', 'autoplay'], speed: ['playback', 'playback-speed'],
    captions: ['subtitles', 'captions-enabled'], ambient: ['playback', 'ambient-mode'], addons: ['addons', 'skip-sponsors'],
  },
  appearance: {
    theme: ['appearance', 'theme-mode'], background: ['appearance', 'page-background'],
    handle: ['appearance', 'seek-bar-handle'], icon: ['appearance', 'web-app-icon'],
  },
  player: {
    bar: ['player', 'edit-player-layout'], menu: ['player', 'edit-player-layout'], seek: ['player', 'show-most-replayed'],
    repeat: ['player', 'repeat-bar-action'], video: ['playback', 'frame-generation'],
  },
  comments: {
    defaults: ['comments', 'emoji-skin-tone'], layout: ['comments', 'emoji-size'], behavior: ['comments', 'emoji-show-search'],
  },
  privacy: {
    history: ['privacy', 'watch-history'], sync: ['account', 'settings-sync'], activity: ['privacy', 'share-live-activity'],
    youtube: ['privacy', 'youtube-account-privacy'],
  },
}

const destination = (search: string, hash: string) => {
  const params = new URLSearchParams(search)
  const tab = params.get('tab')
  const section = params.get('section')
  const anchor = hash.replace(/^#/, '')
  const name = section === 'customization' && tab ? tab : section ?? tab
  const base = anchor === 'custom-appearance' ? 'appearance' : sectionOf(name) ?? sectionOf(anchor) ?? 'home'
  const group = params.get('group') ?? ''
  const old = legacy[base]
  const match = old && Object.hasOwn(old, group) ? old[group] : undefined
  const requested = params.get('setting') ?? ''
  if (base === 'account' && (requested === 'open-youtube-links' || requested === 'offer-extension')) {
    return { section: 'extension' as const, target: requested }
  }
  const fallback = name === 'time-management' || name === 'time' || anchor === 'time' || anchor === 'time-management'
    ? 'sleep-timer-enabled' : name === 'emoji-picker' || anchor === 'emoji-picker' ? 'emoji-skin-tone' : undefined
  return {
    section: match?.[0] ?? base,
    target: /^[a-z][a-z0-9-]*$/.test(requested) ? requested : match?.[1] ?? fallback,
  }
}

/** Resolve current URLs, old tabs, topics and hash links to a single page. */
export const readSettingsSection = (search: string, hash: string) => destination(search, hash).section

/** Only a target in the active section's search catalog may be focused. */
export const readSettingsTarget = (search: string, hash: string) => destination(search, hash).target

/** A section link opens its detail page even on a phone, where /settings opens the directory. */
export const settingsHref = (section: SettingsSectionId, setting?: string) => {
  const params = new URLSearchParams({ section })
  if (setting) params.set('setting', setting)
  return '/settings?' + params
}
