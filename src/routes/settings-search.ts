import type { CustomizationTabId, SettingsSectionId } from './settings-sections'

import { SETTINGS_SECTIONS } from './settings-sections'

export type SettingsSearchCondition = 'extension-not-exposed' | 'signed-in-handle'

/** Catalog entry linking a searchable setting name and its synonyms to its section URL and DOM focus target. */
export type SettingsSearchItem = {
  id: string
  label: string
  section: SettingsSectionId
  tab?: CustomizationTabId
  breadcrumb: string
  keywords: readonly string[]
  targetSelector: string
  fallbackSelector?: string
  condition?: SettingsSearchCondition
}

export type SettingsSearchAvailability = {
  extensionExposed?: boolean
  hasChannelHandle?: boolean
}

const SECTION_LABELS: Readonly<Record<SettingsSectionId, string>> = Object.fromEntries(
  SETTINGS_SECTIONS.map(section => [section.id, section.label]),
) as Record<SettingsSectionId, string>

export const SETTINGS_SEARCH_ITEMS: readonly SettingsSearchItem[] = [
  // General
  {
    id: 'hide-shorts',
    label: 'Hide Shorts',
    section: 'general',
    breadcrumb: 'General > Shorts',
    keywords: ['shorts', 'short videos', 'feed', 'hide', 'shelf', 'vertical', 'search', 'subscriptions', 'history', 'channel', 'watch', 'up next'],
    targetSelector: '[data-setting-target="hide-shorts"]',
  },
  {
    id: 'shorts-auto-advance',
    label: 'Auto-advance Shorts',
    section: 'general',
    breadcrumb: 'General > Shorts',
    keywords: ['short videos', 'autoplay', 'auto advance', 'next', 'loop', 'replay'],
    targetSelector: '[data-setting-target="shorts-auto-advance"]',
  },
  {
    id: 'subscriptions-layout',
    label: 'Subscriptions layout',
    section: 'general',
    breadcrumb: 'General > Feeds',
    keywords: ['subscriptions', 'layout', 'grid', 'list', 'view', 'feed'],
    targetSelector: '[data-setting-target="subscriptions-layout"] button',
  },
  {
    id: 'channel-videos-layout',
    label: 'Channel Videos layout',
    section: 'general',
    breadcrumb: 'General > Feeds',
    keywords: ['channel', 'videos', 'layout', 'grid', 'list', 'view'],
    targetSelector: '[data-setting-target="channel-videos-layout"] button',
  },
  {
    id: 'feed-dearrow',
    label: 'Use DeArrow',
    section: 'general',
    breadcrumb: 'General > Feeds',
    keywords: ['de-arrow', 'feed', 'card', 'original', 'clickbait', 'thumbnails', 'titles'],
    targetSelector: '[data-setting-target="feed-dearrow"]',
  },
  {
    id: 'feed-show-duration',
    label: 'Show video durations',
    section: 'general',
    breadcrumb: 'General > Feeds',
    keywords: ['duration', 'length', 'time', 'timestamp', 'badge', 'cards'],
    targetSelector: '[data-setting-target="feed-show-duration"]',
  },
  {
    id: 'feed-show-channel-descriptions',
    label: 'Show descriptions on channel Videos',
    section: 'general',
    breadcrumb: 'General > Feeds',
    keywords: ['description', 'channel', 'videos', 'summary', 'snippet'],
    targetSelector: '[data-setting-target="feed-show-channel-descriptions"]',
  },
  {
    id: 'home-missed',
    label: 'In case you missed it on Home',
    section: 'general',
    breadcrumb: 'General > Recommendations',
    keywords: ['category', 'categories', 'dismiss', 'dismissed', 'hidden', 'restore', 'shelf', 'row', 'subscriptions', 'catch up'],
    targetSelector: '[data-setting-target="home-missed"]',
  },
  {
    id: 'channel-missed',
    label: 'In case you missed it on channel pages',
    section: 'general',
    breadcrumb: 'General > Recommendations',
    keywords: ['category', 'categories', 'dismiss', 'dismissed', 'hidden', 'restore', 'shelf', 'row', 'creator', 'catch up'],
    targetSelector: '[data-setting-target="channel-missed"]',
  },
  {
    id: 'home-topics',
    label: 'Group videos by topic on Home',
    section: 'general',
    breadcrumb: 'General > Recommendations',
    keywords: ['category', 'categories', 'dismissed', 'hidden', 'restore', 'shelf', 'row', 'suggestions', 'topics', 'not interested', 'more about'],
    targetSelector: '[data-setting-target="home-topics"]',
  },
  {
    id: 'reset-hidden-recommendations',
    label: 'Reset hidden recommendations',
    section: 'general',
    breadcrumb: 'General > Recommendations',
    keywords: ['recommendations', 'hidden', 'dismissed', 'not interested', 'reset', 'restore', 'channels', 'home'],
    targetSelector: '[data-setting-target="reset-hidden-recommendations"]',
    fallbackSelector: '[data-setting-row="reset-hidden-recommendations"]',
  },
  {
    id: 'keyboard-navigation',
    label: 'Full keyboard navigation',
    section: 'general',
    breadcrumb: 'General > Navigation',
    keywords: ['keyboard', 'navigation', 'arrows', 'hjkl', 'vim', 'chords', 'spatial', 'shortcuts'],
    targetSelector: '[data-setting-target="keyboard-navigation"]',
  },
  {
    id: 'keyboard-shortcuts',
    label: 'Keyboard shortcuts',
    section: 'general',
    breadcrumb: 'General > Navigation',
    keywords: ['keyboard', 'shortcuts', 'hotkeys', 'keybindings', 'keys', 'help'],
    targetSelector: '[data-setting-target="keyboard-shortcuts"]',
  },
  {
    id: 'quick-share-button',
    label: 'Quick share button',
    section: 'general',
    breadcrumb: 'General > Sharing',
    keywords: ['share', 'quick share', 'quickshare', 'copy link', 'clipboard', 'shift click', 'fullscreen'],
    targetSelector: '[data-setting-target="quick-share-button"]',
  },
  {
    id: 'default-comment-view',
    label: 'Default comment tab',
    section: 'general',
    breadcrumb: 'General > Comments',
    keywords: ['comments', 'default', 'tab', 'sort', 'top', 'most liked', 'newest', 'timed', 'topics'],
    targetSelector: '[data-setting-target="default-comment-view"]',
  },
  {
    id: 'auto-translate-comments',
    label: 'Auto-translate comments',
    section: 'general',
    breadcrumb: 'General > Comments',
    keywords: ['comments', 'translate', 'auto translate', 'translation', 'language', 'foreign'],
    targetSelector: '[data-setting-target="auto-translate-comments"]',
  },
  {
    id: 'comment-translate-language',
    label: 'Comment translation language',
    section: 'general',
    breadcrumb: 'General > Comments',
    keywords: ['comments', 'translate', 'translation', 'language', 'target language'],
    targetSelector: '[data-setting-target="comment-translate-language"]',
  },

  // Notifications
  {
    id: 'channel-notifications',
    label: 'Per-channel notification levels',
    section: 'notifications',
    breadcrumb: 'Notifications > Channel notifications',
    keywords: ['notifications', 'bell', 'alerts', 'channels', 'subscriptions'],
    targetSelector: '[data-setting-target="channel-notifications"]',
  },
  {
    id: 'notifications-account',
    label: 'Sync subscriptions account',
    section: 'notifications',
    breadcrumb: 'Notifications > Account',
    keywords: ['account', 'notifications', 'sign in', 'sync', 'subscriptions'],
    targetSelector: '[data-setting-target="notifications-account"]',
  },
  {
    id: 'youtube-account-notifications',
    label: 'YouTube notification preferences',
    section: 'notifications',
    breadcrumb: 'Notifications > YouTube notifications',
    keywords: ['notifications', 'subscriptions', 'recommended videos', 'activity', 'replies', 'mentions', 'email', 'youtube'],
    targetSelector: '[data-setting-target="youtube-account-notifications"]',
    fallbackSelector: '[data-setting-row="youtube-account-notifications"]',
  },

  // Customization -> Appearance
  {
    id: 'theme-mode',
    label: 'Theme',
    section: 'customization',
    tab: 'appearance',
    breadcrumb: 'Customization > Appearance',
    keywords: ['theme', 'dark', 'light', 'device', 'night', 'mode', 'color scheme', 'appearance'],
    targetSelector: '[data-setting-target="theme-mode"] button',
  },
  {
    id: 'custom-theme-color',
    label: 'Accent color',
    section: 'customization',
    tab: 'appearance',
    breadcrumb: 'Customization > Appearance',
    keywords: ['accent', 'accent color', 'custom color', 'primary color', 'hex', 'color', 'colour', 'tint', 'highlight'],
    targetSelector: '[data-setting-target="custom-theme-color-hex"]',
  },
  {
    id: 'theme-palette',
    label: 'Theme palette',
    section: 'customization',
    tab: 'appearance',
    breadcrumb: 'Customization > Appearance',
    keywords: ['palette', 'preset', 'color', 'colour', 'accent', 'swatch', 'theme', 'appearance'],
    targetSelector: '[data-setting-target="theme-palette"] button',
  },
  {
    id: 'page-background',
    label: 'Background',
    section: 'customization',
    tab: 'appearance',
    breadcrumb: 'Customization > Appearance',
    keywords: ['background', 'wallpaper', 'backdrop', 'solid', 'gradient', 'image', 'dimmer', 'crop', 'watch background'],
    targetSelector: '[data-setting-target="page-background-kind"] [role="radio"]',
  },
  {
    id: 'reset-page-background',
    label: 'Reset background',
    section: 'customization',
    tab: 'appearance',
    breadcrumb: 'Customization > Appearance',
    keywords: ['reset background', 'default background', 'wallpaper', 'clear background'],
    targetSelector: '[data-setting-target="reset-page-background"]',
  },
  {
    id: 'seek-bar-handle',
    label: 'Seek bar handle',
    section: 'customization',
    tab: 'appearance',
    breadcrumb: 'Customization > Appearance',
    keywords: ['seek', 'handle', 'knob', 'scrubber', 'emoji', 'icon', 'thumb', 'progress'],
    targetSelector: '[data-setting-target="seek-bar-handle"] > summary',
  },
  {
    id: 'web-app-icon',
    label: 'Web app icon',
    section: 'customization',
    tab: 'appearance',
    breadcrumb: 'Customization > Appearance',
    keywords: ['icon', 'app icon', 'logo', 'favicon', 'pwa', 'badge'],
    targetSelector: '[data-setting-target="web-app-icon"] > summary',
  },
  {
    id: 'reset-custom-appearance',
    label: 'Reset custom appearance',
    section: 'customization',
    tab: 'appearance',
    breadcrumb: 'Customization > Appearance',
    keywords: ['reset', 'custom appearance', 'default', 'restore'],
    targetSelector: '[data-setting-target="reset-custom-appearance"]',
  },

  // Customization -> Player
  {
    id: 'sponsor-color',
    label: 'Sponsor segment color',
    section: 'customization',
    tab: 'player',
    breadcrumb: 'Customization > Player > Seek bar',
    keywords: ['sponsor', 'sponsorblock', 'segment', 'color', 'colour', 'hex', 'seek bar', 'green', 'highlight'],
    targetSelector: '[data-setting-target="sponsor-color"]',
  },
  {
    id: 'show-fullscreen-actions',
    label: 'Show fullscreen action buttons',
    section: 'customization',
    tab: 'player',
    breadcrumb: 'Customization > Player > Fullscreen',
    keywords: ['fullscreen', 'full screen', 'action buttons', 'actions', 'pill', 'like', 'dislike', 'comments', 'share', 'save'],
    targetSelector: '[data-setting-target="show-fullscreen-actions"]',
  },
  {
    id: 'edit-player-layout',
    label: 'Edit player layout',
    section: 'customization',
    tab: 'player',
    breadcrumb: 'Customization > Player > Player preview',
    keywords: ['player profile', 'player profiles', 'toolbar editor', 'customize player', 'palette', 'center', 'spacer', 'divider', 'jump buttons',
      'settings bar', 'settings menu editor', 'more options', 'option pages', 'menu pages', 'new page', 'drag and drop'],
    targetSelector: '[data-setting-target="edit-player-layout"]',
  },
  {
    id: 'player-bar-controls',
    label: 'Player bar',
    section: 'customization',
    tab: 'player',
    breadcrumb: 'Customization > Player > Player bar',
    keywords: ['player bar', 'controls', 'buttons', 'layout', 'reorder', 'hide', 'left', 'right', 'toolbar'],
    targetSelector: '[data-setting-target="player-bar-controls"] [data-action-trigger]',
  },
  {
    id: 'player-menu-items',
    label: 'Show in gear menu',
    section: 'customization',
    tab: 'player',
    breadcrumb: 'Customization > Player > Show in gear menu',
    keywords: ['player menu', 'settings menu', 'gear', 'cog', 'popup', 'items', 'reorder', 'order', 'arrange'],
    targetSelector: '[data-setting-target="player-menu-items"] > summary',
  },
  {
    id: 'player-customize-shortcut',
    label: 'Customize shortcut in player menu',
    section: 'customization',
    tab: 'player',
    breadcrumb: 'Customization > Player > Show in gear menu',
    keywords: ['customize shortcut', 'player menu', 'shortcut'],
    targetSelector: '[data-setting-target="player-customize-shortcut"]',
  },
  {
    id: 'frame-generation',
    label: 'Interpolate videos to 60 fps',
    section: 'customization',
    tab: 'player',
    breadcrumb: 'Customization > Player > Smooth video',
    keywords: ['60 fps', 'fps', 'frame rate', 'framerate', 'interpolation', 'interpolate', 'smooth', 'frame generation', 'framegen', 'motion', 'flyhigh'],
    targetSelector: '[data-setting-target="frame-generation"]',
  },
  {
    id: 'show-most-replayed',
    label: 'Show most replayed moments',
    section: 'customization',
    tab: 'player',
    breadcrumb: 'Customization > Player',
    keywords: ['most replayed', 'heatmap', 'peaks', 'seek bar', 'popular', 'graph'],
    targetSelector: '[data-setting-target="show-most-replayed"]',
  },
  {
    id: 'repeat-bar-action',
    label: 'Repeat button click behavior',
    section: 'customization',
    tab: 'player',
    breadcrumb: 'Customization > Player',
    keywords: ['repeat', 'loop', 'custom', 'timestamp', 'click', 'bar', 'start'],
    targetSelector: '[data-setting-target="repeat-bar-action"] button',
  },
  {
    id: 'show-repeat-start-marker',
    label: 'Show repeat start marker on seek bar',
    section: 'customization',
    tab: 'player',
    breadcrumb: 'Customization > Player',
    keywords: ['repeat', 'loop', 'marker', 'seek bar', 'timestamp', 'start'],
    targetSelector: '[data-setting-target="show-repeat-start-marker"]',
  },
  {
    id: 'reset-player-customization',
    label: 'Reset player settings',
    section: 'customization',
    tab: 'player',
    breadcrumb: 'Customization > Player',
    keywords: ['reset', 'player customization', 'default', 'restore'],
    targetSelector: '[data-setting-target="reset-player-customization"]',
  },

  // Customization -> Emoji picker
  {
    id: 'emoji-skin-tone',
    label: 'Default skin tone',
    section: 'customization',
    tab: 'emoji-picker',
    breadcrumb: 'Customization > Emoji picker',
    keywords: ['emoji', 'skin tone', 'tone', 'reaction'],
    targetSelector: '[data-setting-target="emoji-skin-tone"] button',
  },
  {
    id: 'emoji-size',
    label: 'Emoji size',
    section: 'customization',
    tab: 'emoji-picker',
    breadcrumb: 'Customization > Emoji picker',
    keywords: ['emoji', 'size', 'compact', 'comfortable', 'large'],
    targetSelector: '[data-setting-target="emoji-size"] button',
  },
  {
    id: 'emoji-columns',
    label: 'Emojis per row',
    section: 'customization',
    tab: 'emoji-picker',
    breadcrumb: 'Customization > Emoji picker',
    keywords: ['emoji', 'columns', 'per row', 'grid'],
    targetSelector: '[data-setting-target="emoji-columns"] button',
  },
  {
    id: 'emoji-height',
    label: 'Picker height',
    section: 'customization',
    tab: 'emoji-picker',
    breadcrumb: 'Customization > Emoji picker',
    keywords: ['emoji', 'height', 'tall', 'picker'],
    targetSelector: '[data-setting-target="emoji-height"] button',
  },
  {
    id: 'emoji-default-category',
    label: 'Default emoji category',
    section: 'customization',
    tab: 'emoji-picker',
    breadcrumb: 'Customization > Emoji picker',
    keywords: ['emoji', 'category', 'tab', 'smileys', 'gestures', 'hearts'],
    targetSelector: '[data-setting-target="emoji-default-category"] button',
  },
  // Qualifier in label distinguishes emoji-picker toggles from general UI search/category controls.
  {
    id: 'emoji-show-search',
    label: 'Show search bar in emoji picker',
    section: 'customization',
    tab: 'emoji-picker',
    breadcrumb: 'Customization > Emoji picker',
    keywords: ['emoji', 'search bar', 'filter'],
    targetSelector: '[data-setting-target="emoji-show-search"]',
  },
  {
    id: 'emoji-show-skin-tone',
    label: 'Show skin tone selector',
    section: 'customization',
    tab: 'emoji-picker',
    breadcrumb: 'Customization > Emoji picker',
    keywords: ['emoji', 'skin tone', 'selector'],
    targetSelector: '[data-setting-target="emoji-show-skin-tone"]',
  },
  {
    id: 'emoji-show-categories',
    label: 'Show category bar in emoji picker',
    section: 'customization',
    tab: 'emoji-picker',
    breadcrumb: 'Customization > Emoji picker',
    keywords: ['emoji', 'category bar', 'categories'],
    targetSelector: '[data-setting-target="emoji-show-categories"]',
  },
  {
    id: 'emoji-show-section-headers',
    label: 'Show emoji section headings',
    section: 'customization',
    tab: 'emoji-picker',
    breadcrumb: 'Customization > Emoji picker',
    keywords: ['emoji', 'headings', 'headers', 'sections'],
    targetSelector: '[data-setting-target="emoji-show-section-headers"]',
  },
  {
    id: 'emoji-close-on-pick',
    label: 'Close after picking an emoji',
    section: 'customization',
    tab: 'emoji-picker',
    breadcrumb: 'Customization > Emoji picker',
    keywords: ['emoji', 'close', 'pick', 'auto close'],
    targetSelector: '[data-setting-target="emoji-close-on-pick"]',
  },
  {
    id: 'reset-emoji-picker',
    label: 'Reset emoji picker settings',
    section: 'customization',
    tab: 'emoji-picker',
    breadcrumb: 'Customization > Emoji picker',
    keywords: ['reset', 'emoji', 'default', 'restore'],
    targetSelector: '[data-setting-target="reset-emoji-picker"]',
  },

  // Time management
  {
    id: 'sleep-timer-enabled',
    label: 'Enable sleep timer',
    section: 'time-management',
    breadcrumb: 'Time management > Sleep timer',
    keywords: ['sleep', 'sleep timer', 'timer', 'bedtime', 'pause', 'stop playing', 'countdown', 'break'],
    targetSelector: '[data-setting-target="sleep-timer-enabled"]',
  },
  {
    id: 'sleep-timer-presets',
    label: 'Sleep timer presets',
    section: 'time-management',
    breadcrumb: 'Time management > Sleep timer',
    keywords: ['sleep', 'sleep timer', 'minutes', 'end of video', 'duration', 'schedule', 'bedtime'],
    targetSelector: '[data-setting-target="sleep-timer-presets"] button',
    fallbackSelector: '[data-setting-target="sleep-timer-enabled"]',
  },

  // Playback and performance
  {
    id: 'playback-quality',
    label: 'Default quality',
    section: 'playback',
    breadcrumb: 'Playback and performance > Default quality',
    keywords: ['quality', 'default quality', 'resolution', '1080p', '1440p', '2160p', '4k', '720p', 'hd', 'auto', 'video'],
    targetSelector: '[data-setting-target="quality-choices"] button',
  },
  {
    id: 'theater-mode',
    label: 'Theater mode',
    section: 'playback',
    breadcrumb: 'Playback and performance > Theater mode',
    keywords: ['theater', 'cinema', 'wide', 'player size', 'layout'],
    targetSelector: '[data-setting-target="theater-choices"] button',
  },
  {
    id: 'ambient-mode',
    label: 'Enable ambient glow',
    section: 'playback',
    breadcrumb: 'Playback and performance > Ambient mode',
    keywords: ['ambient', 'ambient mode', 'glow', 'cinematic lighting', 'backlight', 'lighting'],
    targetSelector: '[data-setting-target="ambient-mode"]',
  },
  {
    id: 'ambient-area',
    label: 'Ambient area',
    section: 'playback',
    breadcrumb: 'Playback and performance > Ambient mode',
    keywords: ['ambient', 'area', 'glow', 'full page', 'player'],
    targetSelector: '[data-setting-target="ambient-area"] button',
    fallbackSelector: '[data-setting-target="ambient-mode"]',
  },
  {
    id: 'ambient-spread',
    label: 'Ambient spread',
    section: 'playback',
    breadcrumb: 'Playback and performance > Ambient mode',
    keywords: ['ambient', 'spread', 'bleed', 'glow', 'radius', 'intensity'],
    targetSelector: '[data-setting-target="ambient-spread"]',
    fallbackSelector: '[data-setting-target="ambient-mode"]',
  },
  {
    id: 'ambient-fill-mode',
    label: 'Filling mode',
    section: 'playback',
    breadcrumb: 'Playback and performance > Ambient mode',
    keywords: ['ambient', 'filling mode', 'letterbox', 'bars', 'edges'],
    targetSelector: '[data-setting-target="ambient-fill-mode"] button',
    fallbackSelector: '[data-setting-target="ambient-mode"]',
  },
  {
    id: 'stable-volume',
    label: 'Stable Volume',
    section: 'playback',
    breadcrumb: 'Playback and performance > Playback',
    keywords: ['stable volume', 'loudness', 'normalization', 'audio', 'sound', 'drc'],
    targetSelector: '[data-setting-target="stable-volume"]',
  },
  {
    id: 'autoplay',
    label: 'Autoplay',
    section: 'playback',
    breadcrumb: 'Playback and performance > Playback',
    keywords: ['autoplay', 'up next', 'queue', 'continuous', 'auto play'],
    targetSelector: '[data-setting-target="autoplay"]',
  },
  {
    id: 'remove-watched-later',
    label: 'Remove fully watched videos from Watch later',
    section: 'playback',
    breadcrumb: 'Playback and performance > Playback',
    keywords: ['watch later', 'automatically', 'remove', 'finished', 'completed', 'reminders'],
    targetSelector: '[data-setting-target="remove-watched-later"]',
  },
  {
    id: 'hover-preview',
    label: 'Video preview on hover',
    section: 'playback',
    breadcrumb: 'Playback and performance > Playback',
    keywords: ['hover', 'preview', 'video preview', 'thumbnail', 'autoplay', 'mouse'],
    targetSelector: '[data-setting-target="hover-preview"]',
  },
  {
    id: 'logo-closes-miniplayer',
    label: 'Close the miniplayer when navigating',
    section: 'playback',
    breadcrumb: 'Playback and performance > Playback',
    keywords: ['miniplayer', 'mini player', 'navigate', 'navigation', 'route', 'page', 'channel', 'sidebar', 'guide', 'logo', 'home', 'picture in picture', 'pip', 'dock', 'close', 'stop'],
    targetSelector: '[data-setting-target="logo-closes-miniplayer"]',
  },
  {
    id: 'annotations',
    label: 'Annotations',
    section: 'playback',
    breadcrumb: 'Playback and performance > Playback',
    keywords: ['annotations', 'end screen', 'info cards', 'cards', 'overlays'],
    targetSelector: '[data-setting-target="annotations"]',
  },
  {
    id: 'auto-chapters',
    label: 'Automatic chapters',
    section: 'playback',
    breadcrumb: 'Playback and performance > Playback',
    keywords: ['chapters', 'automatic chapters', 'auto chapters', 'transcript', 'segments', 'timeline', 'sections'],
    targetSelector: '[data-setting-target="auto-chapters"]',
  },
  {
    id: 'show-dislikes',
    label: 'Show dislike counts',
    section: 'playback',
    breadcrumb: 'Playback and performance > Add-ons',
    keywords: ['dislikes', 'thumbs down', 'return youtube dislike', 'ryd', 'ratio', 'counts'],
    targetSelector: '[data-setting-target="show-dislikes"]',
  },
  {
    id: 'skip-sponsors',
    label: 'Skip sponsors',
    section: 'playback',
    breadcrumb: 'Playback and performance > Add-ons',
    keywords: ['sponsorblock', 'skip sponsors', 'sponsors', 'segments', 'intro', 'outro', 'ads'],
    targetSelector: '[data-setting-target="skip-sponsors"]',
  },
  {
    id: 'sponsor-segments',
    label: 'SponsorBlock segment types',
    section: 'playback',
    breadcrumb: 'Playback and performance > Add-ons',
    keywords: ['intro', 'outro', 'hook', 'preview', 'recap', 'interaction', 'self promotion', 'filler', 'music', 'timeline', 'segment colors', 'auto skip', 'prompt', 'ignore'],
    targetSelector: '[data-setting-target="sponsor-segments"] summary',
  },
  {
    id: 'dearrow',
    label: 'Better titles and thumbnails',
    section: 'playback',
    breadcrumb: 'Playback and performance > Add-ons',
    keywords: ['dearrow', 'de-arrow', 'clickbait', 'titles', 'thumbnails', 'sponsorblock', 'ajay'],
    targetSelector: '[data-setting-target="dearrow"]',
  },
  {
    id: 'dearrow-titles',
    label: 'Replace titles',
    section: 'playback',
    breadcrumb: 'Playback and performance > Add-ons',
    keywords: ['dearrow', 'de-arrow', 'clickbait', 'titles', 'replace titles'],
    targetSelector: '[data-setting-target="dearrow-titles"]',
    fallbackSelector: '[data-setting-target="dearrow"]',
  },
  {
    id: 'dearrow-thumbnails',
    label: 'Replace thumbnails',
    section: 'playback',
    breadcrumb: 'Playback and performance > Add-ons',
    keywords: ['dearrow', 'de-arrow', 'clickbait', 'thumbnails', 'replace thumbnails'],
    targetSelector: '[data-setting-target="dearrow-thumbnails"]',
    fallbackSelector: '[data-setting-target="dearrow"]',
  },
  {
    id: 'playback-speed',
    label: 'Playback speed',
    section: 'playback',
    breadcrumb: 'Playback and performance > Speed',
    keywords: ['speed', 'rate', 'tempo', 'fast', 'slow', '1.5x', '2x'],
    targetSelector: '[aria-label="Playback speed"]',
  },
  {
    id: 'max-playback-speed',
    label: 'Maximum playback speed',
    section: 'playback',
    breadcrumb: 'Playback and performance > Speed',
    keywords: ['max speed', 'maximum playback speed', 'speed limit', 'cap', '2x', '1.5x', '2.5x', '3x'],
    targetSelector: '[data-setting-target="max-playback-speed"]',
  },
  {
    id: 'captions-enabled',
    label: 'Always show captions',
    section: 'playback',
    breadcrumb: 'Playback and performance > Subtitles and closed captions',
    keywords: ['captions', 'subtitles', 'cc', 'closed captions', 'always show', 'auto captions', 'transcript'],
    targetSelector: '[data-setting-target="captions-enabled"]',
  },
  {
    id: 'captions-language',
    label: 'Preferred subtitle language',
    section: 'playback',
    breadcrumb: 'Playback and performance > Subtitles and closed captions',
    keywords: ['captions', 'subtitles', 'cc', 'closed captions', 'language', 'translate', 'auto translate', 'preferred language'],
    targetSelector: '[data-setting-target="captions-language"]',
  },
  {
    id: 'captions-skip-languages',
    label: 'Skip automatic captions for these languages',
    section: 'playback',
    breadcrumb: 'Playback and performance > Subtitles and closed captions',
    keywords: ['captions', 'subtitles', 'cc', 'automatic captions', 'skip language', 'exclude', 'spoken language', 'never show'],
    targetSelector: '[data-setting-target="captions-skip-languages"]',
  },

  // Privacy
  {
    id: 'privacy-policy',
    label: 'What FTube keeps and where requests go',
    section: 'privacy',
    breadcrumb: 'Privacy > Privacy',
    keywords: ['privacy', 'data', 'storage', 'localstorage', 'requests', 'policy'],
    targetSelector: '[data-setting-target="privacy-policy"]',
  },
  {
    id: 'settings-sync',
    label: 'Settings sync',
    section: 'privacy',
    breadcrumb: 'Privacy > Settings sync',
    keywords: ['fkn', 'account', 'devices', 'storage', 'cloud', 'backup'],
    targetSelector: '[data-setting-target="settings-sync"]',
  },
  {
    id: 'share-live-activity',
    label: 'Share what I\'m watching (Discord Rich Presence)',
    section: 'privacy',
    breadcrumb: 'Privacy > Live activity',
    keywords: ['discord', 'rich presence', 'rpc', 'social', 'live activity', 'watching', 'status', 'presence', 'share', 'privacy'],
    targetSelector: '[data-setting-target="share-live-activity"]',
  },
  {
    id: 'live-activity-videos',
    label: 'Share videos',
    section: 'privacy',
    breadcrumb: 'Privacy > Live activity',
    keywords: ['discord', 'rich presence', 'rpc', 'live activity', 'videos', 'watch'],
    targetSelector: '[data-setting-target="live-activity-videos"]',
    fallbackSelector: '[data-setting-target="share-live-activity"]',
  },
  {
    id: 'live-activity-shorts',
    label: 'Share Shorts',
    section: 'privacy',
    breadcrumb: 'Privacy > Live activity',
    keywords: ['discord', 'rich presence', 'rpc', 'live activity', 'shorts'],
    targetSelector: '[data-setting-target="live-activity-shorts"]',
    fallbackSelector: '[data-setting-target="share-live-activity"]',
  },
  {
    id: 'live-activity-livestreams',
    label: 'Share livestreams',
    section: 'privacy',
    breadcrumb: 'Privacy > Live activity',
    keywords: ['discord', 'rich presence', 'rpc', 'live activity', 'live', 'livestreams', 'streams'],
    targetSelector: '[data-setting-target="live-activity-livestreams"]',
    fallbackSelector: '[data-setting-target="share-live-activity"]',
  },
  {
    id: 'live-activity-channel',
    label: 'Show channel name and avatar',
    section: 'privacy',
    breadcrumb: 'Privacy > Live activity',
    keywords: ['discord', 'rich presence', 'rpc', 'live activity', 'channel', 'avatar', 'author'],
    targetSelector: '[data-setting-target="live-activity-channel"]',
    fallbackSelector: '[data-setting-target="share-live-activity"]',
  },
  {
    id: 'live-activity-thumbnail',
    label: 'Show video thumbnail',
    section: 'privacy',
    breadcrumb: 'Privacy > Live activity',
    keywords: ['discord', 'rich presence', 'rpc', 'live activity', 'thumbnail', 'image', 'cover'],
    targetSelector: '[data-setting-target="live-activity-thumbnail"]',
    fallbackSelector: '[data-setting-target="share-live-activity"]',
  },
  {
    id: 'live-activity-timestamps',
    label: 'Show playback progress',
    section: 'privacy',
    breadcrumb: 'Privacy > Live activity',
    keywords: ['discord', 'rich presence', 'rpc', 'live activity', 'timestamps', 'progress', 'elapsed', 'remaining', 'time'],
    targetSelector: '[data-setting-target="live-activity-timestamps"]',
    fallbackSelector: '[data-setting-target="share-live-activity"]',
  },
  {
    id: 'live-activity-buttons',
    label: 'Show Watch on FTube button and links',
    section: 'privacy',
    breadcrumb: 'Privacy > Live activity',
    keywords: ['discord', 'rich presence', 'rpc', 'live activity', 'button', 'links', 'url', 'watch on ftube'],
    targetSelector: '[data-setting-target="live-activity-buttons"]',
    fallbackSelector: '[data-setting-target="share-live-activity"]',
  },
  {
    id: 'live-activity-paused',
    label: 'Keep showing while paused',
    section: 'privacy',
    breadcrumb: 'Privacy > Live activity',
    keywords: ['discord', 'rich presence', 'rpc', 'live activity', 'paused', 'pause'],
    targetSelector: '[data-setting-target="live-activity-paused"]',
    fallbackSelector: '[data-setting-target="share-live-activity"]',
  },
  {
    id: 'live-activity-status-display',
    label: 'Status text',
    section: 'privacy',
    breadcrumb: 'Privacy > Live activity',
    keywords: ['discord', 'rich presence', 'rpc', 'live activity', 'status text', 'member list', 'video title', 'channel', 'ftube'],
    targetSelector: '[data-setting-target="live-activity-status-display"] button',
    fallbackSelector: '[data-setting-target="share-live-activity"]',
  },
  {
    id: 'watch-history',
    label: 'Watch history',
    section: 'privacy',
    breadcrumb: 'Privacy > Watch history',
    keywords: ['history', 'watched', 'recent', 'clear history', 'privacy'],
    targetSelector: '[data-setting-target="watch-history"]',
  },
  {
    id: 'privacy-reset-recommendations',
    label: 'Reset hidden recommendations (Privacy)',
    section: 'privacy',
    breadcrumb: 'Privacy > Recommendations',
    keywords: ['recommendations', 'hidden', 'dismissed', 'reset', 'privacy'],
    targetSelector: '[data-setting-target="reset-hidden-recommendations"]',
    fallbackSelector: '[data-setting-row="reset-hidden-recommendations"]',
  },
  {
    id: 'youtube-account-privacy',
    label: 'YouTube privacy preferences',
    section: 'privacy',
    breadcrumb: 'Privacy > YouTube privacy',
    keywords: ['privacy', 'subscriptions private', 'saved playlists private', 'playlists', 'youtube'],
    targetSelector: '[data-setting-target="youtube-account-privacy"]',
    fallbackSelector: '[data-setting-row="youtube-account-privacy"]',
  },

  // Advanced settings
  {
    id: 'offer-extension',
    label: 'Offer the extension in the header',
    section: 'advanced',
    breadcrumb: 'Advanced settings > Connection',
    keywords: ['extension', 'relay', 'offer', 'header', 'connection', 'banner'],
    targetSelector: '[data-setting-target="offer-extension"]',
    condition: 'extension-not-exposed',
  },
  {
    id: 'channel-handle',
    label: 'Channel handle',
    section: 'advanced',
    breadcrumb: 'Advanced settings > Channel handle',
    keywords: ['handle', 'channel handle', 'copy', 'username', 'account'],
    targetSelector: '[data-setting-target="channel-handle"]',
    condition: 'signed-in-handle',
  },
  {
    id: 'reset-feed-display',
    label: 'Reset feed display settings',
    section: 'advanced',
    breadcrumb: 'Advanced settings > Feed display',
    keywords: ['feed', 'display', 'grid', 'list', 'card style', 'reset', 'default'],
    targetSelector: '[data-setting-target="reset-feed-display"]',
  },
]

/** Builds the existing `/settings` URL for a matching setting item. */
export const settingsSearchHref = (item: Pick<SettingsSearchItem, 'section' | 'tab'>): string => {
  if (item.section === 'general') return '/settings'
  if (item.section === 'customization' && item.tab && item.tab !== 'appearance') {
    return `/settings?section=customization&tab=${item.tab}`
  }
  return `/settings?section=${item.section}`
}

const normalize = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, ' ')

const isAvailable = (item: SettingsSearchItem, availability: SettingsSearchAvailability): boolean => {
  if (item.condition === 'extension-not-exposed' && availability.extensionExposed) return false
  if (item.condition === 'signed-in-handle' && !availability.hasChannelHandle) return false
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
