import { describe, expect, it } from 'vite-plus/test'

import { searchSettings, SETTINGS_SEARCH_ITEMS, settingsSearchHref } from '../../../src/routes/settings-search'

describe('settings search', () => {
  it('finds automatic reminder cleanup under Playback', () => {
    const result = searchSettings('watch later').find(item => item.id === 'remove-watched-later')
    expect(result?.section).toBe('playback')
    expect(result?.targetSelector).toBe('[data-setting-target="remove-watched-later"]')
  })

  it('finds the default comment tab by name and supported choices', () => {
    for (const query of ['Default comment tab', 'most liked', 'newest comments', 'timed comments', 'topics']) {
      const result = searchSettings(query).find(item => item.id === 'default-comment-view')
      expect(result?.targetSelector).toBe('[data-setting-target="default-comment-view"]')
      expect(settingsSearchHref(result!)).toBe('/settings')
    }
  })

  it('finds the visual editor and profiles under Player customization', () => {
    for (const query of ['edit player layout', 'player profiles', 'toolbar editor', 'spacer', 'option pages', 'settings bar', 'more options']) {
      const [editor] = searchSettings(query)
      expect(editor?.id).toBe('edit-player-layout')
      expect(settingsSearchHref(editor!)).toBe('/settings?section=customization&tab=player')
      expect(editor?.targetSelector).toBe('[data-setting-target="edit-player-layout"]')
    }
  })

  it('returns relevant settings for captions, sleep, accent, and fullscreen queries', () => {
    const captions = searchSettings('captions')
    expect(captions.map(item => item.id)).toEqual(expect.arrayContaining([
      'captions-enabled',
      'captions-language',
      'captions-skip-languages',
    ]))
    expect(searchSettings('skip automatic captions')[0]?.id).toBe('captions-skip-languages')
    expect(settingsSearchHref(captions[0]!)).toBe('/settings?section=playback')

    const sleep = searchSettings('sleep')
    expect(sleep.map(item => item.id)).toEqual(expect.arrayContaining([
      'sleep-timer-enabled',
      'sleep-timer-presets',
    ]))
    expect(sleep[0]!.id).toBe('sleep-timer-enabled')
    expect(settingsSearchHref(sleep[0]!)).toBe('/settings?section=time-management')

    const accent = searchSettings('accent')
    expect(accent.map(item => item.id)).toEqual(expect.arrayContaining([
      'custom-theme-color',
      'theme-palette',
    ]))
    expect(accent[0]!.id).toBe('custom-theme-color')
    expect(settingsSearchHref(accent[0]!)).toBe('/settings?section=customization')

    const fullscreen = searchSettings('fullscreen')
    expect(fullscreen.map(item => item.id)).toContain('show-fullscreen-actions')
    const actionItem = fullscreen.find(item => item.id === 'show-fullscreen-actions')!
    expect(settingsSearchHref(actionItem)).toBe('/settings?section=customization&tab=player')
  })

  it('matches common synonyms, multi-word queries, and case-insensitive input', () => {
    expect(searchSettings('  SUBTITLES  ').map(item => item.id)).toContain('captions-language')
    expect(searchSettings('heatmap').map(item => item.id)).toContain('show-most-replayed')
    expect(searchSettings('60 fps')[0]?.id).toBe('frame-generation')
    expect(searchSettings('interpolation').map(item => item.id)).toContain('frame-generation')
    expect(searchSettings('frame rate').map(item => item.id)).toContain('frame-generation')
    expect(searchSettings('sponsorblock').map(item => item.id)).toContain('skip-sponsors')
    expect(searchSettings('segment colors')[0]?.id).toBe('sponsor-segments')
    expect(searchSettings('dearrow feed')[0]?.id).toBe('feed-dearrow')
    expect(searchSettings('shorts auto advance')[0]?.id).toBe('shorts-auto-advance')
    expect(searchSettings('bedtime').map(item => item.id)).toContain('sleep-timer-enabled')
    expect(searchSettings('thumbs down').map(item => item.id)).toContain('show-dislikes')
    expect(searchSettings('playback speed').map(item => item.id)).toContain('playback-speed')
    expect(searchSettings('max speed').map(item => item.id)).toContain('max-playback-speed')
    expect(searchSettings('maximum playback speed')[0]?.id).toBe('max-playback-speed')
    expect(searchSettings('sponsor color').map(item => item.id)).toContain('sponsor-color')
    expect(searchSettings('emoji skin tone').map(item => item.id)).toContain('emoji-skin-tone')
    expect(searchSettings('quickshare').map(item => item.id)).toContain('quick-share-button')
    expect(searchSettings('wallpaper').map(item => item.id)).toContain('page-background')
    expect(searchSettings('reset background').map(item => item.id)).toContain('reset-page-background')
  })

  it('finds the gear menu list when asked to reorder it', () => {
    expect(searchSettings('reorder gear')[0]?.id).toBe('player-menu-items')
    expect(searchSettings('gear menu order').map(item => item.id)).toContain('player-menu-items')
  })

  it('returns empty results for blank or non-matching queries', () => {
    expect(searchSettings('')).toEqual([])
    expect(searchSettings('   ')).toEqual([])
    expect(searchSettings('zzzz-unknown-setting')).toEqual([])
  })

  it('filters conditional settings based on runtime availability', () => {
    expect(searchSettings('extension', { extensionExposed: false }).map(item => item.id)).toContain('offer-extension')
    expect(searchSettings('extension', { extensionExposed: true }).map(item => item.id)).not.toContain('offer-extension')

    expect(searchSettings('channel handle', { hasChannelHandle: false }).map(item => item.id)).not.toContain('channel-handle')
    expect(searchSettings('channel handle', { hasChannelHandle: true }).map(item => item.id)).toContain('channel-handle')
  })

  it('finds the close miniplayer on navigation setting by miniplayer, navigating, pip, and logo', () => {
    expect(searchSettings('miniplayer')[0]!.id).toBe('logo-closes-miniplayer')
    expect(searchSettings('navigating')[0]!.id).toBe('logo-closes-miniplayer')
    expect(searchSettings('pip').map(item => item.id)).toContain('logo-closes-miniplayer')
    expect(searchSettings('channel').map(item => item.id)).toContain('logo-closes-miniplayer')
    const logo = searchSettings('logo')
    expect(logo.map(item => item.id)).toContain('logo-closes-miniplayer')
    expect(logo.map(item => item.id)).toContain('web-app-icon')
    expect(settingsSearchHref(searchSettings('miniplayer')[0]!)).toBe('/settings?section=playback')
  })

  it('finds the video preview on hover setting under playback', () => {
    expect(searchSettings('hover preview')[0]?.id).toBe('hover-preview')
    expect(searchSettings('video preview').map(item => item.id)).toContain('hover-preview')
    expect(settingsSearchHref(searchSettings('hover preview')[0]!)).toBe('/settings?section=playback')
  })

  it('finds the automatic chapters setting under playback', () => {
    expect(searchSettings('automatic chapters')[0]?.id).toBe('auto-chapters')
    expect(searchSettings('chapters').map(item => item.id)).toContain('auto-chapters')
    expect(settingsSearchHref(searchSettings('automatic chapters')[0]!)).toBe('/settings?section=playback')
  })

  it('finds granular Discord Rich Presence settings under Privacy with master fallback', () => {
    const shorts = searchSettings('rich presence shorts')
    expect(shorts[0]?.id).toBe('live-activity-shorts')
    expect(shorts[0]?.fallbackSelector).toBe('[data-setting-target="share-live-activity"]')
    expect(settingsSearchHref(shorts[0]!)).toBe('/settings?section=privacy')

    const paused = searchSettings('rich presence paused')
    expect(paused[0]?.id).toBe('live-activity-paused')
    expect(paused[0]?.fallbackSelector).toBe('[data-setting-target="share-live-activity"]')

    const status = searchSettings('discord status text')
    expect(status[0]?.id).toBe('live-activity-status-display')
    expect(status[0]?.fallbackSelector).toBe('[data-setting-target="share-live-activity"]')
  })

  it('uses unique item ids and valid existing settings URLs for every catalog entry', () => {
    const ids = new Set(SETTINGS_SEARCH_ITEMS.map(item => item.id))
    expect(ids.size).toBe(SETTINGS_SEARCH_ITEMS.length)
    for (const item of SETTINGS_SEARCH_ITEMS) {
      expect(settingsSearchHref(item)).toMatch(/^\/settings(\?section=[a-z-]+(&tab=[a-z-]+)?)?$/)
    }
  })
})
