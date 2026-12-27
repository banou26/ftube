import { describe, expect, it } from 'vite-plus/test'

import { searchSettings, SETTINGS_SEARCH_ITEMS, settingsSearchHref } from '../../../src/routes/settings-search'

describe('settings search', () => {
  it('finds Watch later cleanup under Home & feeds', () => {
    const result = searchSettings('watch later').find(item => item.id === 'remove-watched-later')
    expect(result?.section).toBe('home')
    expect(result?.targetSelector).toBe('[data-setting-target="remove-watched-later"]')
  })

  it('finds the default comment tab by name and supported choices', () => {
    for (const query of ['Default comment tab', 'most liked', 'newest comments', 'timed comments', 'topics']) {
      const result = searchSettings(query).find(item => item.id === 'default-comment-view')
      expect(result?.targetSelector).toBe('[data-setting-target="default-comment-view"]')
      expect(settingsSearchHref(result!)).toBe('/settings?section=comments&setting=default-comment-view')
    }
  })

  it('finds the visual editor and profiles under Player controls', () => {
    for (const query of ['edit player layout', 'player profiles', 'toolbar editor', 'customize fullscreen actions', 'interpolate on the bar', 'spacer', 'option pages', 'settings bar', 'more options']) {
      const [editor] = searchSettings(query)
      expect(editor?.id).toBe('edit-player-layout')
      expect(settingsSearchHref(editor!)).toBe('/settings?section=player&setting=edit-player-layout')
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
    expect(searchSettings('bilingual')[0]?.id).toBe('captions-second-language')
    expect(searchSettings('skip automatic captions')[0]?.id).toBe('captions-skip-languages')
    expect(settingsSearchHref(captions[0]!)).toBe('/settings?section=subtitles&setting=captions-enabled')

    const sleep = searchSettings('sleep')
    expect(sleep.map(item => item.id)).toEqual(expect.arrayContaining([
      'sleep-timer-enabled',
      'sleep-timer-presets',
    ]))
    expect(sleep[0]!.id).toBe('sleep-timer-enabled')
    expect(settingsSearchHref(sleep[0]!)).toBe('/settings?section=playback&setting=sleep-timer-enabled')

    const accent = searchSettings('accent')
    expect(accent.map(item => item.id)).toEqual(expect.arrayContaining([
      'custom-theme-color',
      'theme-palette',
    ]))
    expect(accent[0]!.id).toBe('custom-theme-color')
    expect(settingsSearchHref(accent[0]!)).toBe('/settings?section=appearance&setting=custom-theme-color')

    const fullscreen = searchSettings('fullscreen')
    expect(fullscreen.map(item => item.id)).toContain('show-fullscreen-actions')
    const actionItem = fullscreen.find(item => item.id === 'show-fullscreen-actions')!
    expect(settingsSearchHref(actionItem)).toBe('/settings?section=player&setting=show-fullscreen-actions')
  })

  it('matches common synonyms, multi-word queries, and case-insensitive input', () => {
    expect(searchSettings('  SUBTITLES  ').map(item => item.id)).toContain('captions-language')
    expect(searchSettings('heatmap').map(item => item.id)).toContain('show-most-replayed')
    expect(searchSettings('60 fps')[0]?.id).toBe('frame-generation')
    expect(searchSettings('interpolation').map(item => item.id)).toContain('frame-generation')
    expect(searchSettings('frame rate').map(item => item.id)).toContain('frame-generation')
    expect(searchSettings('sponsorblock').map(item => item.id)).toContain('skip-sponsors')
    expect(searchSettings('segment colors')[0]?.id).toBe('sponsor-segments')
    expect(searchSettings('dearrow feed')[0]?.id).toBe('dearrow')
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

  it('finds the layout editor when asked to reorder it', () => {
    expect(searchSettings('reorder gear')[0]?.id).toBe('edit-player-layout')
    expect(searchSettings('gear menu order').map(item => item.id)).toContain('edit-player-layout')
  })

  it('finds the language of the sound', () => {
    for (const query of ['audio language', 'audio track', 'dub', 'original voice']) expect(searchSettings(query)[0]?.id, query).toBe('audio-language')
  })

  it('returns empty results for blank or non-matching queries', () => {
    expect(searchSettings('')).toEqual([])
    expect(searchSettings('   ')).toEqual([])
    expect(searchSettings('zzzz-unknown-setting')).toEqual([])
  })

  it('filters conditional settings based on runtime availability', () => {
    expect(searchSettings('channel handle', { hasChannelHandle: false }).map(item => item.id)).not.toContain('channel-handle')
    expect(searchSettings('channel handle', { hasChannelHandle: true }).map(item => item.id)).toContain('channel-handle')
  })

  it('finds the way out with what is kept here, and the button that deletes it', () => {
    const found = (query: string, signedIn = false) => searchSettings(query, { signedIn }).map(item => item.id)
    for (const query of ['export', 'import']) {
      expect(found(query)[0], query).toBe('move-subscriptions')
      expect(found(query, true), query).not.toContain('move-subscriptions')
    }
    expect(found('backup')).toEqual(expect.arrayContaining(['settings-sync', 'move-subscriptions']))
    for (const query of ['delete', 'clear data']) expect(found(query, true)[0], query).toBe('delete-everything')
    expect(found('reset')).toContain('delete-everything')
  })

  it('finds the header switch by its new name and its old purpose', () => {
    for (const query of ['tips', 'header features', 'offer extension']) {
      expect(searchSettings(query).map(item => item.id)).toContain('offer-extension')
    }
  })

  it('finds Open YouTube links in FTube under Browser extension regardless of extension exposure', () => {
    for (const query of ['open youtube links', 'youtube redirect', 'youtube.com']) {
      const hit = searchSettings(query).find(item => item.id === 'open-youtube-links')
      expect(hit?.section, query).toBe('extension')
      expect(settingsSearchHref(hit!), query).toBe('/settings?section=extension&setting=open-youtube-links')
    }
  })

  it('finds the close miniplayer on navigation setting by miniplayer, navigating, pip, and logo', () => {
    expect(searchSettings('miniplayer')[0]!.id).toBe('logo-closes-miniplayer')
    expect(searchSettings('navigating')[0]!.id).toBe('logo-closes-miniplayer')
    expect(searchSettings('pip').map(item => item.id)).toContain('logo-closes-miniplayer')
    expect(searchSettings('channel').map(item => item.id)).toContain('logo-closes-miniplayer')
    const logo = searchSettings('logo')
    expect(logo.map(item => item.id)).toContain('logo-closes-miniplayer')
    expect(logo.map(item => item.id)).toContain('web-app-icon')
    expect(settingsSearchHref(searchSettings('miniplayer')[0]!)).toBe('/settings?section=playback&setting=logo-closes-miniplayer')
  })

  it('finds the video preview on hover setting under Home & feeds', () => {
    expect(searchSettings('hover preview')[0]?.id).toBe('hover-preview')
    expect(searchSettings('video preview').map(item => item.id)).toContain('hover-preview')
    expect(settingsSearchHref(searchSettings('hover preview')[0]!)).toBe('/settings?section=home&setting=hover-preview')
  })

  it('finds the automatic chapters setting under playback', () => {
    expect(searchSettings('automatic chapters')[0]?.id).toBe('auto-chapters')
    expect(searchSettings('chapters').map(item => item.id)).toContain('auto-chapters')
    expect(settingsSearchHref(searchSettings('automatic chapters')[0]!)).toBe('/settings?section=playback&setting=auto-chapters')
  })

  it('finds granular Discord Rich Presence settings under Privacy with master fallback', () => {
    const shorts = searchSettings('rich presence shorts')
    expect(shorts[0]?.id).toBe('live-activity-shorts')
    expect(shorts[0]?.fallbackSelector).toBe('[data-setting-target="share-live-activity"]')
    expect(settingsSearchHref(shorts[0]!)).toBe('/settings?section=privacy&setting=live-activity-shorts')

    const paused = searchSettings('rich presence paused')
    expect(paused[0]?.id).toBe('live-activity-paused')
    expect(paused[0]?.fallbackSelector).toBe('[data-setting-target="share-live-activity"]')

    const status = searchSettings('discord status text')
    expect(status[0]?.id).toBe('live-activity-status-display')
    expect(status[0]?.fallbackSelector).toBe('[data-setting-target="share-live-activity"]')

    for (const query of ['watch together rich presence', 'auto-start watch together', 'discord watch together']) {
      const watchTogether = searchSettings(query)
      expect(watchTogether[0]?.id, query).toBe('live-activity-watch-together')
      expect(watchTogether[0]?.fallbackSelector, query).toBe('[data-setting-target="share-live-activity"]')
      expect(settingsSearchHref(watchTogether[0]!), query).toBe('/settings?section=privacy&setting=live-activity-watch-together')
    }
  })

  it('finds each place activity goes to, the Discord one by its old words too', () => {
    expect(searchSettings('finished videos')[0]?.id).toBe('post-finished-videos')
    expect(searchSettings('fkn social')[0]?.id).toBe('post-finished-videos')
    expect(searchSettings('share what i watch on discord')[0]?.id).toBe('share-live-activity')
    expect(settingsSearchHref(searchSettings('finished videos')[0]!)).toBe('/settings?section=privacy&setting=post-finished-videos')
  })

  it('uses unique item ids and valid existing settings URLs for every catalog entry', () => {
    const ids = new Set(SETTINGS_SEARCH_ITEMS.map(item => item.id))
    expect(ids.size).toBe(SETTINGS_SEARCH_ITEMS.length)
    for (const item of SETTINGS_SEARCH_ITEMS) {
      expect(settingsSearchHref(item)).toMatch(/^\/settings\?section=[a-z-]+&setting=[a-z0-9-]+$/)
    }
  })
})

it('finds the seek bar color under Player controls', () => {
  for (const query of ['seekbar color', 'seek bar colour', 'progress bar color']) {
    expect(searchSettings(query)[0]?.id).toBe('seek-bar-color')
  }
})
