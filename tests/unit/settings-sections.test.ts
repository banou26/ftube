import { describe, expect, it } from 'vite-plus/test'

import { readSettingsSection } from '../../src/routes/settings-sections'

describe('links saved before Settings was reorganized', () => {
  it.each([
    ['?section=customization', 'appearance'],
    ['?section=customization&tab=player', 'player'],
    ['?section=customization&tab=player&group=menu', 'player'],
    ['?section=customization&tab=emoji-picker', 'comments'],
    ['?tab=emoji-picker', 'comments'],
    ['?tab=appearance', 'appearance'],
    ['?tab=player', 'player'],
    ['?section=general', 'home'],
    ['?group=recommendations', 'home'],
    ['?group=comments', 'comments'],
    ['?section=general&group=sharing', 'privacy'],
    ['?section=playback-and-performance&group=captions', 'subtitles'],
    ['?section=playback&group=addons', 'addons'],
    ['?section=time-management', 'playback'],
    ['?section=privacy&group=sync', 'account'],
    ['?section=advanced-settings', 'account'],
    ['?section=privacy&group=history', 'privacy'],
  ])('opens %s in %s', (query, id) => {
    expect(readSettingsSection(query, '')).toBe(id)
  })

  it('retains the original appearance anchor and section aliases', () => {
    expect(readSettingsSection('?section=customization&tab=player', '#custom-appearance')).toBe('appearance')
    expect(readSettingsSection('', '#custom-appearance')).toBe('appearance')
    expect(readSettingsSection('', '#time')).toBe('playback')
    expect(readSettingsSection('', '#advanced')).toBe('account')
    expect(readSettingsSection('', '#privacy')).toBe('privacy')
  })
})
