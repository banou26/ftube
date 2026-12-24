import { describe, expect, it } from 'vite-plus/test'

import { SETTINGS_SEARCH_ITEMS } from '../../src/routes/settings-search'
import { readSettingsSection, readSettingsTarget } from '../../src/routes/settings-sections'

describe('links saved before Settings was reorganized', () => {
  it.each([
    ['?section=customization', 'appearance', undefined],
    ['?section=customization&tab=player', 'player', undefined],
    ['?section=customization&tab=player&group=menu', 'player', 'edit-player-layout'],
    ['?section=customization&tab=emoji-picker', 'comments', 'emoji-skin-tone'],
    ['?section=customization&tab=emoji-picker&group=behavior', 'comments', 'emoji-show-search'],
    ['?tab=emoji-picker', 'comments', 'emoji-skin-tone'],
    ['?tab=appearance', 'appearance', undefined],
    ['?tab=player', 'player', undefined],
    ['?section=general', 'home', undefined],
    ['?group=recommendations', 'home', 'home-missed'],
    ['?group=comments', 'comments', 'default-comment-view'],
    ['?section=general&group=sharing', 'privacy', 'quick-share-button'],
    ['?section=playback-and-performance&group=captions', 'subtitles', 'captions-enabled'],
    ['?section=playback&group=addons', 'addons', 'skip-sponsors'],
    ['?section=time-management', 'playback', 'sleep-timer-enabled'],
    ['?section=privacy&group=sync', 'account', 'settings-sync'],
    ['?section=advanced-settings', 'account', undefined],
    ['?section=privacy&group=history', 'privacy', 'watch-history'],
  ])('opens %s in %s at %s', (query, section, target) => {
    expect(readSettingsSection(query, '')).toBe(section)
    expect(readSettingsTarget(query, '')).toBe(target)
    // the page focuses only a control of its own section
    if (target) expect(SETTINGS_SEARCH_ITEMS.find(item => item.id === target)?.section).toBe(section)
  })

  it('retains the original appearance anchor and section aliases', () => {
    expect(readSettingsSection('?section=customization&tab=player', '#custom-appearance')).toBe('appearance')
    expect(readSettingsSection('', '#custom-appearance')).toBe('appearance')
    expect(readSettingsSection('', '#time')).toBe('playback')
    expect(readSettingsSection('', '#advanced')).toBe('account')
    expect(readSettingsSection('', '#privacy')).toBe('privacy')
  })
})
