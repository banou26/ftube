import { describe, expect, it } from 'vite-plus/test'

import { readSettingsSection, SETTINGS_SECTIONS, settingsHref } from '../../../src/routes/settings-sections'

describe('Settings destinations', () => {
  it('has a single address for each task, with no catch-all tabs', () => {
    const ids = SETTINGS_SECTIONS.map(section => section.id)
    expect(ids).toEqual([
      'home', 'appearance', 'comments', 'extension', 'playback', 'player', 'subtitles', 'addons', 'account', 'notifications', 'privacy',
    ])
    for (const id of ids) {
      const url = new URL(settingsHref(id), 'https://ftube.fkn.app')
      expect(url.searchParams.size).toBe(1)
      expect(readSettingsSection(url.search, '')).toBe(id)
      expect(readSettingsSection('', '#' + id)).toBe(id)
    }
  })

  it('does not accept unknown sections, inherited property names or selector text', () => {
    for (const value of ['', 'constructor', 'toString', '__proto__', 'missing', 'a"]']) {
      expect(readSettingsSection('?section=' + value, '#' + value)).toBe('home')
    }
  })
})
