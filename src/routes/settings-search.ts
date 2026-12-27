import type { SettingsSectionId } from './settings-sections'

import { SETTINGS_SECTIONS, settingsHref } from './settings-sections'

export type SettingsSearchCondition = 'signed-in-handle' | 'signed-out'

/** Catalog entry linking a searchable setting name and its synonyms to its section URL and DOM focus target. */
export type SettingsSearchItem = {
  id: string
  label: string
  section: SettingsSectionId
  breadcrumb: string
  keywords: readonly string[]
  targetSelector: string
  fallbackSelector?: string
  condition?: SettingsSearchCondition
}

export type SettingsSearchAvailability = {
  hasChannelHandle?: boolean
  signedIn?: boolean
}

const SECTION_LABELS: Readonly<Record<SettingsSectionId, string>> = Object.fromEntries(
  SETTINGS_SECTIONS.map(section => [section.id, section.label]),
) as Record<SettingsSectionId, string>

type Entry = [id: string, label: string, keywords: string, options?: Partial<Pick<SettingsSearchItem, 'targetSelector' | 'fallbackSelector' | 'condition'>>]

const group = (section: SettingsSectionId, heading: string, entries: Entry[]): SettingsSearchItem[] =>
  entries.map(([id, label, keywords, options]) => ({
    section, id, label,
    breadcrumb: [SECTION_LABELS[section], heading].filter((name, i, all) => all.indexOf(name) === i).join(' › '),
    keywords: keywords.split('|'),
    targetSelector: `[data-setting-target="${id}"]`,
    ...options,
  }))

/** One result per setting, including the fallback when a parent switch is off. */
export const SETTINGS_SEARCH_ITEMS: readonly SettingsSearchItem[] = [
  ...group('home', 'Feed display', [
    ['subscriptions-view', 'Default Subscriptions view', 'subscriptions|timeline|mixed feed|chronological|by day|newest|default view'],
    ['subscriptions-layout', 'Subscriptions layout', 'subscriptions|layout|grid|list|view|feed', {
      targetSelector: '[data-setting-target="subscriptions-layout"] button',
    }],
    ['channel-videos-layout', 'Channel Videos layout', 'channel|videos|layout|grid|list|view', {
      targetSelector: '[data-setting-target="channel-videos-layout"] button',
    }],
    ['feed-show-duration', 'Show video durations', 'duration|length|time|timestamp|badge|cards'],
    ['feed-show-channel-descriptions', 'Show descriptions on channel videos', 'description|channel|videos|summary|snippet|show descriptions on channel videos'],
    ['hover-preview', 'Video preview on hover', 'hover|preview|video preview|thumbnail|autoplay|mouse'],
    ['reset-feed-display', 'Reset feed display', 'feed|display|grid|list|card style|reset|default|reset feed display settings'],
  ]),
  ...group('home', 'Recommendations', [
    ['home-missed', 'In case you missed it on Home', 'category|categories|dismiss|dismissed|hidden|restore|shelf|row|subscriptions|catch up'],
    ['channel-missed', 'In case you missed it on channel pages', 'category|categories|dismiss|dismissed|hidden|restore|shelf|row|creator|catch up'],
    ['home-topics', 'Group videos by topic on Home', 'category|categories|dismissed|hidden|restore|shelf|row|suggestions|topics|not interested|more about|hidden topics|dismissed suggestions|excluded words'],
    ['home-news', 'News shelves on Home', 'news|breaking news|top news|category|categories|dismiss|dismissed|hidden|restore|shelf|row|home'],
    ['reset-hidden-recommendations', 'Reset hidden recommendations', 'recommendations|hidden|dismissed|not interested|reset|restore|channels|home|privacy', {
      fallbackSelector: '[data-setting-row="reset-hidden-recommendations"]',
    }],
  ]),
  ...group('home', 'Shorts', [
    ['hide-shorts', 'Show Shorts', 'hide shorts|hide shorts on home|visibility|shorts|short videos|feed|hide|shelf|vertical|search|subscriptions|history|channel|watch|up next'],
    ['shorts-auto-advance', 'Auto-advance Shorts', 'short videos|autoplay|auto advance|next|loop|replay', {
      fallbackSelector: '[data-setting-target="hide-shorts"]',
    }],
  ]),
  ...group('home', 'Library & navigation', [
    ['remove-watched-later', 'Remove fully watched videos from Watch later', 'watch later|automatically|remove|finished|completed|reminders'],

    ['keyboard-navigation', 'Full keyboard navigation', 'keyboard|navigation|arrows|hjkl|vim|chords|spatial|shortcuts'],
    ['keyboard-shortcuts', 'Keyboard shortcuts', 'keyboard|shortcuts|hotkeys|keybindings|keys|help|key bindings'],
  ]),
  ...group('appearance', 'Theme', [
    ['theme-mode', 'Theme', 'theme|dark|light|device|night|mode|color scheme|appearance', {
      targetSelector: '[data-setting-target="theme-mode"] button',
    }],
    ['custom-theme-color', 'Accent color', 'accent|accent color|custom color|primary color|hex|color|colour|tint|highlight', {
      targetSelector: '[data-setting-target="custom-theme-color-hex"]',
    }],
    ['theme-palette', 'Theme palette', 'palette|preset|color|colour|accent|swatch|theme|appearance', {
      targetSelector: '[data-setting-target="theme-palette"] button',
    }],
  ]),
  ...group('appearance', 'Background', [
    ['page-background', 'Background', 'background|wallpaper|backdrop|solid|gradient|image|dimmer|crop|watch background', {
      targetSelector: '[data-setting-target="page-background-kind"] [role="radio"]',
    }],
    ['reset-page-background', 'Reset background', 'reset background|default background|wallpaper|clear background', {
      fallbackSelector: '[data-setting-target="page-background-kind"] [role="radio"]',
    }],
  ]),
  ...group('appearance', 'Details', [
    ['seek-bar-handle', 'Seek bar handle', 'seek|handle|knob|scrubber|emoji|icon|thumb|progress', {
      targetSelector: '[data-setting-target="seek-bar-handle"] > summary',
    }],
    ['web-app-icon', 'Web app icon', 'icon|app icon|logo|favicon|pwa|badge', {
      targetSelector: '[data-setting-target="web-app-icon"] > summary',
    }],
    ['reset-custom-appearance', 'Reset appearance', 'reset|custom appearance|default|restore|reset custom appearance'],
  ]),
  ...group('comments', 'Comments', [
    ['default-comment-view', 'Default comment tab', 'comments|default|tab|sort|top|most liked|newest|timed|topics'],
    ['auto-translate-comments', 'Auto-translate comments', 'comments|translate|auto translate|translation|language|foreign'],
    ['comment-translate-language', 'Comment translation language', 'comments|translate|translation|language|target language', {
      fallbackSelector: '[data-setting-target="auto-translate-comments"]',
    }],
  ]),
  ...group('comments', 'Emoji picker', [
    ['emoji-skin-tone', 'Default skin tone', 'emoji|skin tone|tone|reaction', {
      targetSelector: '[data-setting-target="emoji-skin-tone"] button',
    }],
    ['emoji-size', 'Emoji size', 'emoji|size|compact|comfortable|large'],
    ['emoji-columns', 'Emojis per row', 'emoji|columns|per row|grid'],
    ['emoji-height', 'Picker height', 'emoji|height|tall|picker'],
    ['emoji-default-category', 'Default emoji category', 'emoji|category|tab|smileys|gestures|hearts'],
    ['emoji-show-search', 'Show search bar in emoji picker', 'emoji|search bar|filter'],
    ['emoji-show-skin-tone', 'Show skin tone selector', 'emoji|skin tone|selector'],
    ['emoji-show-categories', 'Show category bar in emoji picker', 'emoji|category bar|categories'],
    ['emoji-show-section-headers', 'Show emoji section headings', 'emoji|headings|headers|sections'],
    ['emoji-close-on-pick', 'Close after picking an emoji', 'emoji|close|pick|auto close'],
    ['reset-emoji-picker', 'Reset emoji picker settings', 'reset|emoji|default|restore'],
  ]),
  ...group('playback', 'Video & audio', [
    ['playback-quality', 'Default quality', 'quality|default quality|resolution|1080p|1440p|2160p|4k|720p|hd|auto|video'],
    ['theater-mode', 'Theater mode', 'theater|cinema|wide|player size|layout'],
    ['autoplay', 'Autoplay', 'autoplay|up next|queue|continuous|auto play'],
    ['resume-videos', 'Resume where you left off', 'resume|continue|left off|position|progress|remember|start over|beginning'],
    ['stable-volume', 'Stable Volume', 'stable volume|loudness|normalization|audio|sound|drc'],
    ['frame-generation', 'Interpolate videos to 60 fps', '60 fps|fps|frame rate|framerate|interpolation|interpolate|smooth|frame generation|framegen|motion|flyhigh|smooth video', {
      fallbackSelector: '[data-setting-row="frame-generation"]',
    }],
  ]),
  ...group('playback', 'While watching', [
    ['annotations', 'Annotations', 'annotations|end screen|info cards|cards|overlays'],
    ['auto-chapters', 'Automatic chapters', 'chapters|automatic chapters|auto chapters|transcript|segments|timeline|sections'],
    ['logo-closes-miniplayer', 'Close the miniplayer when navigating', 'miniplayer|mini player|navigate|navigation|route|page|channel|sidebar|guide|logo|home|picture in picture|pip|dock|close|stop'],
    ['pip-on-leave', 'Picture in picture when leaving the tab', 'picture in picture|pip|small window|mini window|pop out|popout|floating|automatic|switch tabs|tab|leave|background', {
      fallbackSelector: '[data-setting-row="pip-on-leave"]',
    }],
    ['sticky-on-scroll', 'Keep the player in view while scrolling', 'sticky|scroll|docked|watch|comments'],
  ]),
  ...group('playback', 'Speed', [
    ['playback-speed', 'Playback speed', 'speed|rate|tempo|fast|slow|1.5x|2x', {
      targetSelector: '[aria-label="Playback speed"]',
    }],
    ['channel-speeds', 'Remember speed for each channel', 'speed|channel|remember|playback speed|per channel|podcast|1.5x|2x'],
    ['max-playback-speed', 'Maximum playback speed', 'max speed|maximum playback speed|speed limit|cap|2x|1.5x|2.5x|3x'],
  ]),
  ...group('playback', 'Ambient mode', [
    ['ambient-mode', 'Enable ambient glow', 'ambient|ambient mode|glow|cinematic lighting|backlight|lighting'],
    ['ambient-area', 'Ambient area', 'ambient|area|glow|full page|player', {
      fallbackSelector: '[data-setting-target="ambient-mode"]',
    }],
    ['ambient-spread', 'Ambient spread', 'ambient|spread|bleed|glow|radius|intensity', {
      fallbackSelector: '[data-setting-target="ambient-mode"]',
    }],
    ['ambient-fill-mode', 'Filling mode', 'ambient|filling mode|letterbox|bars|edges', {
      fallbackSelector: '[data-setting-target="ambient-mode"]',
    }],
  ]),
  ...group('playback', 'Sleep timer', [
    ['sleep-timer-enabled', 'Enable sleep timer', 'sleep|sleep timer|timer|bedtime|pause|stop playing|countdown|break|time management'],
    ['sleep-timer-presets', 'Sleep timer presets', 'sleep|sleep timer|minutes|end of video|duration|schedule|bedtime', {
      fallbackSelector: '[data-setting-target="sleep-timer-enabled"]',
    }],
  ]),
  ...group('player', 'Layout', [
    ['edit-player-layout', 'Edit player layout', 'player|player profile|player profiles|toolbar editor|customize player|customize fullscreen actions|reorder video actions|interpolate on the bar|palette|center|spacer|divider|jump buttons|settings bar|settings menu editor|more options|option pages|menu pages|new page|drag and drop|add a control|toolbar|order|settings menu|gear menu|gear menu order|gear|reorder|drag|left|right|player bar|player controls|hide|restore|cog|position|show in gear menu'],
    ['player-customize-shortcut', 'Show “Edit player layout” in the gear menu', 'customize shortcut|show the customize shortcut in the gear menu|player menu|shortcut|edit shortcut|customize shortcut in player menu'],
    ['show-fullscreen-actions', 'Show fullscreen action buttons', 'fullscreen|full screen|action buttons|actions|pill|like|dislike|comments|share|save|video actions'],
    ['reset-player-customization', 'Reset player controls', 'reset|player customization|default|restore|reset player settings'],
  ]),
  ...group('player', 'Seek bar & repeat', [
    ['seek-bar-color', 'Seek bar color', 'seekbar|seek bar|progress bar|scrubber|timeline|color|colour|red|hex'],
    ['show-most-replayed', 'Show most replayed moments', 'most replayed|heatmap|peaks|seek bar|popular|graph'],
    ['show-repeat-start-marker', 'Show repeat start marker on seek bar', 'repeat|loop|marker|seek bar|timestamp|start'],
    ['repeat-bar-action', 'Repeat button action', 'repeat|loop|custom|timestamp|click|bar|start|repeat button click behavior'],
  ]),
  ...group('subtitles', 'Languages', [
    ['captions-enabled', 'Always show captions', 'captions|subtitles|cc|closed captions|always show|auto captions|transcript'],
    ['captions-language', 'Preferred subtitle language', 'captions|subtitles|cc|closed captions|language|translate|auto translate|preferred language'],
    ['captions-second-language', 'Second language', 'captions|subtitles|bilingual|dual subtitles|two languages|translation'],
    ['captions-skip-languages', 'Skip automatic captions for these languages', 'captions|subtitles|cc|automatic captions|skip language|exclude|spoken language|never show'],
    ['audio-language', 'Preferred audio language', 'audio track|language|voice|sound|dub|dubbed|dubbing|original'],
  ]),
  ...group('subtitles', 'Appearance', [
    ['caption-style', 'Subtitle appearance', 'font|color|size|background|caption style|opacity|edge|captions|cc', {
      targetSelector: '[data-setting-target="caption-style"] select',
    }],
    ['caption-reset', 'Reset subtitle style', 'font|size|restore|default|captions'],
  ]),
  ...group('addons', 'SponsorBlock', [
    ['skip-sponsors', 'Skip sponsors', 'sponsorblock|skip sponsors|sponsors|segments|intro|outro|ads'],
    ['sponsor-segments', 'SponsorBlock segment types', 'intro|outro|hook|preview|recap|interaction|self promotion|filler|music|timeline|segment colors|auto skip|prompt|ignore|sponsorblock', {
      targetSelector: '[data-setting-target="sponsor-segments"] > summary',
      fallbackSelector: '[data-setting-target="skip-sponsors"]',
    }],
    ['sponsor-color', 'Sponsor segment color', 'sponsor|sponsorblock|segment|color|colour|hex|seek bar|green|highlight', {
      targetSelector: '[data-segment-option="sponsor"] input[type=color]',
      fallbackSelector: '[data-setting-target="skip-sponsors"]',
    }],
  ]),
  ...group('addons', 'DeArrow', [
    ['dearrow', 'Better titles and thumbnails', 'dearrow|de-arrow|clickbait|titles|thumbnails|sponsorblock|ajay|feed|original title|cards'],
    ['dearrow-titles', 'Replace titles', 'dearrow|de-arrow|clickbait|titles|replace titles', {
      fallbackSelector: '[data-setting-target="dearrow"]',
    }],
    ['dearrow-thumbnails', 'Replace thumbnails', 'dearrow|de-arrow|clickbait|thumbnails|replace thumbnails', {
      fallbackSelector: '[data-setting-target="dearrow"]',
    }],
  ]),
  ...group('addons', 'Return YouTube Dislike', [
    ['show-dislikes', 'Show dislike counts', 'dislikes|thumbs down|return youtube dislike|ryd|ratio|counts'],
  ]),
  ...group('account', 'YouTube', [
    ['youtube-account', 'YouTube account', 'account|manage|connection|sign in|sign out|subscriptions'],
    ['channel-handle', 'Channel handle', 'handle|channel handle|copy|username|account', {
      condition: 'signed-in-handle',
    }],
  ]),
  ...group('account', 'Settings sync', [
    ['settings-sync', 'Settings sync', 'fkn|account|devices|storage|cloud|backup|privacy|sign in to fkn'],
  ]),
  ...group('extension', 'Browser extension', [
    ['extension-status', 'FKN extension status', 'browser extension|fkn extension|connected|relay|install|get the extension'],
    ['offer-extension', 'Show tips in the header', 'extension|relay|offer|tips|features|rotate|header|connection|banner'],
    ['open-youtube-links', 'Open YouTube links in FTube', 'youtube|links|redirect|handler|open links|extension|youtube.com|www.youtube.com|m.youtube.com|browser|default'],
  ]),
  ...group('notifications', 'Channels', [
    ['channel-notifications', 'Manage channel notifications', 'notifications|bell|alerts|channels|subscriptions|per-channel notification levels', {
      fallbackSelector: '[data-setting-target="youtube-account-notifications"]',
    }],
  ]),
  ...group('notifications', 'YouTube', [
    ['youtube-account-notifications', 'YouTube notification preferences', 'notifications|subscriptions|recommended videos|activity|replies|mentions|email|youtube', {
      fallbackSelector: '[data-setting-row="youtube-account-notifications"]',
    }],
  ]),
  ...group('privacy', 'Sharing', [
    ['quick-share-button', 'Quick share button', 'share|quick share|quickshare|copy link|clipboard|shift click|fullscreen'],
  ]),
  ...group('privacy', 'Activity', [
    ['post-finished-videos', 'Post finished videos to FKN Social', 'social|friends|posts|profile|finished|watched|share|activity|privacy'],
    ['share-live-activity', 'Share live activity', 'friend|friends|friends on social|discord|rich presence|rpc|social|live activity|watching|status|presence|share|privacy|share live activity on discord|share what i watch on discord|share what i\'m watching (discord rich presence)'],
    ['live-activity-videos', 'Share videos', 'discord|rich presence|rpc|live activity|videos|watch', {
      fallbackSelector: '[data-setting-target="share-live-activity"]',
    }],
    ['live-activity-shorts', 'Share Shorts', 'discord|rich presence|rpc|live activity|shorts', {
      fallbackSelector: '[data-setting-target="share-live-activity"]',
    }],
    ['live-activity-livestreams', 'Share livestreams', 'discord|rich presence|rpc|live activity|live|livestreams|streams', {
      fallbackSelector: '[data-setting-target="share-live-activity"]',
    }],
    ['live-activity-channel', 'Show channel name and avatar', 'discord|rich presence|rpc|live activity|channel|avatar|author', {
      fallbackSelector: '[data-setting-target="share-live-activity"]',
    }],
    ['live-activity-thumbnail', 'Show video thumbnail', 'discord|rich presence|rpc|live activity|thumbnail|image|cover', {
      fallbackSelector: '[data-setting-target="share-live-activity"]',
    }],
    ['live-activity-timestamps', 'Show playback progress', 'discord|rich presence|rpc|live activity|timestamps|progress|elapsed|remaining|time', {
      fallbackSelector: '[data-setting-target="share-live-activity"]',
    }],
    ['live-activity-buttons', 'Show Watch on FTube button and links', 'discord|rich presence|rpc|live activity|button|links|url|watch on ftube', {
      fallbackSelector: '[data-setting-target="share-live-activity"]',
    }],
    ['live-activity-paused', 'Keep showing while paused', 'discord|rich presence|rpc|live activity|paused|pause', {
      fallbackSelector: '[data-setting-target="share-live-activity"]',
    }],
    ['live-activity-watch-together', 'Auto-start Watch together', 'discord|rich presence|rpc|live activity|watch together|party|join link|auto-start|auto start|room', {
      fallbackSelector: '[data-setting-target="share-live-activity"]',
    }],
    ['live-activity-status-display', 'Status text', 'discord|rich presence|rpc|live activity|status text|member list|video title|channel|ftube', {
      fallbackSelector: '[data-setting-target="share-live-activity"]',
    }],
  ]),
  ...group('privacy', 'History & data', [
    ['watch-history', 'Watch history', 'history|watched|recent|clear history|privacy'],
    ['move-subscriptions', 'Import or export subscriptions', 'backup|back up|csv|google takeout|followed channels|transfer', {
      condition: 'signed-out',
    }],
    ['privacy-policy', 'Privacy policy', 'privacy|data|storage|localstorage|requests|policy|what ftube keeps and where requests go'],
    ['delete-everything', 'Delete everything in this browser', 'clear data|site data|browser data|reset|remove|erase|wipe|storage|cache'],
  ]),
  ...group('privacy', 'YouTube', [
    ['youtube-account-privacy', 'YouTube privacy preferences', 'privacy|subscriptions private|saved playlists private|playlists|youtube', {
      fallbackSelector: '[data-setting-row="youtube-account-privacy"]',
    }],
  ]),
]

/** A result is also a bookmarkable deep link. */
export const settingsSearchHref = (item: Pick<SettingsSearchItem, 'section' | 'id'>) => settingsHref(item.section, item.id)

const normalize = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, ' ')

const isAvailable = (item: SettingsSearchItem, availability: SettingsSearchAvailability): boolean => {
  if (item.condition === 'signed-in-handle' && !availability.hasChannelHandle) return false
  if (item.condition === 'signed-out' && availability.signedIn) return false
  return true
}

const scoreToken = (token: string, item: SettingsSearchItem, label: string, breadcrumb: string, sectionLabel: string): number => {
  if (label === token) return 120
  if (label.startsWith(token) || label.split(/\s+/).some(word => word.startsWith(token))) return 95
  if (label.includes(token)) return 75

  let bestKeyword = 0
  for (const raw of item.keywords) {
    const keyword = normalize(raw)
    if (keyword === token) bestKeyword = Math.max(bestKeyword, 85)
    else if (keyword.startsWith(token) || keyword.split(/\s+/).some(word => word.startsWith(token))) bestKeyword = Math.max(bestKeyword, 65)
    else if (keyword.includes(token)) bestKeyword = Math.max(bestKeyword, 50)
  }
  if (bestKeyword > 0) return bestKeyword

  if (breadcrumb.includes(token) || sectionLabel.includes(token)) return 30
  return 0
}

/** Matches settings by name or synonym across all sections and sorts highest-relevance hits first. */
export const searchSettings = (
  rawQuery: string,
  availability: SettingsSearchAvailability = {},
): SettingsSearchItem[] => {
  const query = normalize(rawQuery)
  if (!query) return []
  const tokens = query.split(' ').filter(Boolean)
  if (tokens.length === 0) return []

  const scored: { item: SettingsSearchItem, score: number, index: number }[] = []

  SETTINGS_SEARCH_ITEMS.forEach((item, index) => {
    if (!isAvailable(item, availability)) return
    const label = normalize(item.label)
    const breadcrumb = normalize(item.breadcrumb)
    const sectionLabel = normalize(SECTION_LABELS[item.section] ?? '')

    let total = 0
    for (const token of tokens) {
      const hit = scoreToken(token, item, label, breadcrumb, sectionLabel)
      if (hit === 0) return
      total += hit
    }

    if (label === query) total += 50
    else if (label.startsWith(query) || label.split(/\s+/).some(word => word.startsWith(query))) total += 30
    else if (item.keywords.some(keyword => normalize(keyword) === query)) total += 25

    scored.push({ item, score: total, index })
  })

  scored.sort((a, b) => (b.score - a.score) || (a.index - b.index))
  return scored.map(entry => entry.item)
}
