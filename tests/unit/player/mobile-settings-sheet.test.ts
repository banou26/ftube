import { describe, expect, it } from 'vite-plus/test'

import { MOBILE_SETTINGS_MAX_WIDTH, shouldUseMobileSettingsSheet } from '../../../src/player/mobile-settings-sheet'

describe('shouldUseMobileSettingsSheet', () => {
  it('uses the bottom sheet up through the mobile breakpoint on main players', () => {
    expect(shouldUseMobileSettingsSheet({ viewportWidth: 390, inDocumentPip: false, miniplayer: false })).toBe(true)
    expect(shouldUseMobileSettingsSheet({ viewportWidth: MOBILE_SETTINGS_MAX_WIDTH, inDocumentPip: false, miniplayer: false })).toBe(true)
  })

  it('uses the anchored popup on wider viewports and invalid widths', () => {
    expect(shouldUseMobileSettingsSheet({ viewportWidth: MOBILE_SETTINGS_MAX_WIDTH + 1, inDocumentPip: false, miniplayer: false })).toBe(false)
    expect(shouldUseMobileSettingsSheet({ viewportWidth: 1280, inDocumentPip: false, miniplayer: false })).toBe(false)
    expect(shouldUseMobileSettingsSheet({ viewportWidth: 0, inDocumentPip: false, miniplayer: false })).toBe(false)
  })

  it('keeps miniplayer and Document PiP using the compact popup even on narrow viewports', () => {
    expect(shouldUseMobileSettingsSheet({ viewportWidth: 390, inDocumentPip: false, miniplayer: true })).toBe(false)
    expect(shouldUseMobileSettingsSheet({ viewportWidth: 390, inDocumentPip: true, miniplayer: false })).toBe(false)
  })
})
