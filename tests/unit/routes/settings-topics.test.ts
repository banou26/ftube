import { expect, it } from 'vite-plus/test'

import { SETTINGS_SEARCH_ITEMS, searchSettings, settingsSearchHref } from '../../../src/routes/settings-search'
import { readSettingsSection, readSettingsTarget } from '../../../src/routes/settings-sections'

it('keeps one result for each setting, including the editor, DeArrow and recommendations reset', () => {
  const targets = SETTINGS_SEARCH_ITEMS.map(item => item.targetSelector)
  expect(new Set(targets).size).toBe(targets.length)
  expect(SETTINGS_SEARCH_ITEMS.some(item => ['feed-dearrow', 'privacy-reset-recommendations', 'player-menu-items', 'player-bar-controls'].includes(item.id))).toBe(false)
  for (const term of ['player layout', 'player bar', 'reorder gear', 'add a control', 'option pages', 'settings bar']) {
    expect(searchSettings(term)[0]?.id, term).toBe('edit-player-layout')
  }
})

it('links every search result to its own control on a single page', () => {
  for (const item of SETTINGS_SEARCH_ITEMS) {
    const query = new URL(settingsSearchHref(item), 'https://ftube.fkn.app').search
    expect(readSettingsSection(query, '')).toBe(item.section)
    expect(readSettingsTarget(query, '')).toBe(item.id)
  }
  expect(readSettingsTarget('?section=playback&group=ambient', '')).toBe('ambient-mode')
  expect(readSettingsTarget('?section=customization&tab=player&group=bar', '')).toBe('edit-player-layout')
  expect(readSettingsTarget('?section=advanced&setting=%22%5D', '')).toBeUndefined()
})
