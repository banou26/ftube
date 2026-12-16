import { expect, it } from 'vite-plus/test'

import { CUSTOMIZATION_TABS, readCustomizationTab, readSettingsSection, SETTINGS_SECTIONS, settingsTopicHref, settingsTopics } from '../../../src/routes/settings-sections'

it('makes every settings topic addressable and leaves the existing unfiltered links intact', () => {
  const links = new Set<string>()
  for (const { id: section } of SETTINGS_SECTIONS) {
    for (const { id: tab } of section === 'customization' ? CUSTOMIZATION_TABS : CUSTOMIZATION_TABS.slice(0, 1)) {
      const all = settingsTopicHref(section, undefined, tab)
      expect(all).not.toContain('group=')
      for (const [id, label] of settingsTopics('', section, tab).topics) {
        expect(label).toBeTruthy()
        const href = settingsTopicHref(section, id, tab)
        expect(links.has(href)).toBe(false)
        links.add(href)
        const search = new URL(href, 'https://ftube.fkn.app').search
        expect(readSettingsSection(search, '')).toBe(section)
        expect(readCustomizationTab(search, '')).toBe(tab)
        expect(settingsTopics(search, section, tab).active).toBe(id)
      }
    }
  }
  expect(settingsTopicHref('general')).toBe('/settings')
  expect(settingsTopicHref('customization', 'menu', 'player')).toBe('/settings?section=customization&tab=player&group=menu')
  expect(settingsTopicHref('customization', undefined, 'appearance')).toBe('/settings?section=customization')
  expect(settingsTopics('?group=menu', 'customization', 'appearance').active).toBeUndefined()
  expect(settingsTopics('?group=%22%5D', 'general', 'player').active).toBeUndefined()
  expect(settingsTopics('?group=captions', 'advanced', 'player').topics).toEqual([])
})
