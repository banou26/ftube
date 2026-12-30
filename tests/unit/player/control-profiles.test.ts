import { describe, expect, it } from 'vite-plus/test'

import { DEFAULT_PLAYER_MENU_ORDER, playerMenuSections } from '../../../src/player/control-layout'

import {
  createPlayerProfile,
  DEFAULT_PLAYER_PROFILE_ID,
  deletePlayerProfile,
  MAX_PLAYER_PROFILE_NAME_LENGTH,
  playerCustomization,
  playerProfileDraft,
  playerProfileNameError,
  renamePlayerProfile,
  resetPlayerProfile,
  switchPlayerProfile,
} from '../../../src/player/control-profiles'
import { DEFAULT_SETTINGS } from '../../../src/settings'

const custom = playerCustomization({
  playerBarLayout: {
    left: ['volume', 'play'], center: ['back10', 'time', 'forward10'], right: ['fullscreen', 'settings'], hidden: ['next'],
  },
  playerMenuOrder: ['quality', 'ambientMode'],
  playerMenuHidden: ['subtitles'],
  showPlayerCustomizeShortcut: false,
  showMostReplayed: false,
  showFullscreenActions: false,
  repeatBarAction: 'menu',
  showRepeatStartMarker: false,
  sponsorColor: '#bada55',
  sponsorRules: { intro: { action: 'prompt', color: '#f56' } },
  frameGeneration: true,
})

describe('player profile drafts', () => {
  it('keeps a previous custom menu and a fully hidden setup intact while upgrading stock menus', () => {
    const old = DEFAULT_PLAYER_MENU_ORDER.filter(id => id !== 'audioChannel' && id !== 'stickyOnScroll')
    const stock = playerCustomization({ playerMenuOrder: old })
    expect(stock.playerMenuOrder).toEqual(DEFAULT_PLAYER_MENU_ORDER)
    expect(stock.playerMenuHidden).not.toContain('stickyOnScroll')
    expect(stock.playerMenuHidden).not.toContain('audioChannel')
    const previous = [...old].reverse()
    const draft = playerProfileDraft({
      playerProfiles: { activeId: 'default', items: [{ id: 'lectures', name: 'Lectures',
        snapshot: { playerMenuOrder: previous, playerMenuHidden: ['ambientMode'] } }] },
    })
    const loaded = switchPlayerProfile(draft, 'lectures')
    const visible = playerMenuSections(loaded.playerMenuOrder, id => !loaded.playerMenuHidden.includes(id))
    expect(visible).toEqual({ primary: previous.filter(id => id !== 'ambientMode'), more: [] })
    expect(playerCustomization({ playerMenuOrder: old, playerMenuHidden: old }).playerMenuHidden)
      .toEqual(expect.arrayContaining([...DEFAULT_PLAYER_MENU_ORDER]))
    loaded.playerMenuHidden = loaded.playerMenuHidden.filter(id => id !== 'audioChannel')
    expect(playerProfileDraft(loaded).playerMenuHidden).toEqual(['ambientMode', 'stickyOnScroll'])
  })

  it('retains old profile placements until a bar reset adds Identify song and Quality', () => {
    const loaded = playerProfileDraft({
      playerProfiles: {
        activeId: DEFAULT_PLAYER_PROFILE_ID,
        items: [{ id: 'old', name: 'Old layout', snapshot: custom }],
      },
    })
    expect(loaded.playerBarLayout.right).toContain('quality')
    expect(loaded.playerBarLayout.right).toContain('identifySong')
    const old = switchPlayerProfile(loaded, 'old')
    expect(old.playerBarLayout).toEqual(custom.playerBarLayout)
    expect(old.playerBarLayout.right).not.toContain('quality')
    expect(old.playerBarLayout.right).not.toContain('identifySong')
    const reset = resetPlayerProfile(old)
    expect(reset.playerBarLayout.right.slice(1, 6)).toEqual(['repeat', 'identifySong', 'captions', 'quality', 'settings'])
    expect(switchPlayerProfile(old, DEFAULT_PLAYER_PROFILE_ID)).toEqual(loaded)
  })

  it('returns only player fields even on a no-op with the full settings store', () => {
    const expected = playerProfileDraft()
    expect(switchPlayerProfile(DEFAULT_SETTINGS, 'default')).toEqual(expected)
    expect(createPlayerProfile(DEFAULT_SETTINGS, 'default')).toEqual(expected)
    expect(renamePlayerProfile(DEFAULT_SETTINGS, 'default', 'Other')).toEqual(expected)
    expect(deletePlayerProfile(DEFAULT_SETTINGS, 'missing')).toEqual(expected)
  })

  it('keeps the original layout as Default and saves all player fields independently', () => {
    const settings = { ...DEFAULT_SETTINGS, ...custom, volume: 0.25, captionsLanguage: 'fr' }
    const cinema = createPlayerProfile(settings, '  Cinema  ')
    const id = cinema.playerProfiles.activeId
    expect(cinema).toEqual({
      ...custom,
      playerProfiles: {
        activeId: id,
        items: [
          { id: DEFAULT_PLAYER_PROFILE_ID, name: 'Default', snapshot: custom },
          { id, name: 'Cinema' },
        ],
      },
    })
    expect(cinema.sponsorRules).toEqual({ intro: { action: 'prompt', color: '#ff5566' } })
    expect(cinema.sponsorRules.intro).not.toBe(cinema.playerProfiles.items[0]?.snapshot?.sponsorRules.intro)
    expect(cinema.playerBarLayout.left).not.toBe(settings.playerBarLayout.left)
    expect(cinema.playerMenuOrder).not.toBe(cinema.playerProfiles.items[0]?.snapshot?.playerMenuOrder)
    const reset = resetPlayerProfile(cinema)
    expect(reset.playerProfiles.activeId).toBe(id)
    expect(playerCustomization(reset)).toEqual(playerCustomization())
    const original = switchPlayerProfile(reset, DEFAULT_PLAYER_PROFILE_ID)
    expect(playerCustomization(original)).toEqual(custom)
    expect(original.playerBarLayout.center).toEqual(['back10', 'time', 'forward10'])
    expect(switchPlayerProfile(original, id)).toEqual(reset)
    expect(playerCustomization(cinema)).toEqual(custom)
  })

  it('protects Default, checks normalized names and keeps IDs stable across renames', () => {
    const draft = createPlayerProfile(playerProfileDraft(), 'Café  TV')
    const id = draft.playerProfiles.activeId
    expect(playerProfileNameError(draft, 'Café TV', id)).toBeUndefined()
    for (const invalid of ['  ', '\u200B', 'Default', 'ＤＥＦＡＵＬＴ', ' cafe\u0301 tv ', 'a\u202Eb', 'x'.repeat(MAX_PLAYER_PROFILE_NAME_LENGTH + 1)]) {
      expect(playerProfileNameError(draft, invalid)).toBeTruthy()
      expect(createPlayerProfile(draft, invalid)).toBe(draft)
    }
    expect(renamePlayerProfile(draft, id, 'default')).toBe(draft)
    expect(renamePlayerProfile(draft, 'default', 'Changed')).toBe(draft)
    expect(deletePlayerProfile(draft, 'default')).toBe(draft)
    expect(switchPlayerProfile(draft, 'missing')).toBe(draft)
    const renamed = renamePlayerProfile(draft, id, ' New   name ')
    expect(renamed.playerProfiles.items[1]).toEqual({ id, name: 'New name' })
    expect(draft.playerProfiles.items[1]?.name).toBe('Café TV')
  })

  it('deletes only the selected profile and restores Default when the active profile is removed', () => {
    const original = playerProfileDraft(custom)
    const first = createPlayerProfile(original, 'Cinema')
    const second = createPlayerProfile(resetPlayerProfile(first), 'Music')
    const kept = deletePlayerProfile(second, first.playerProfiles.activeId)
    expect(kept.playerProfiles.activeId).toBe(second.playerProfiles.activeId)
    expect(kept.playerProfiles.items.map(item => item.name)).toEqual(['Default', 'Music'])
    expect(deletePlayerProfile(kept, kept.playerProfiles.activeId)).toEqual(original)
    expect(second.playerProfiles.items).toHaveLength(3)
  })

  it('repairs stored profiles and keeps unrelated settings out of imported snapshots', () => {
    const draft = playerProfileDraft({
      ...custom,
      playerProfiles: {
        activeId: 'missing',
        items: [
          null, 4, { id: 'bad', name: '' },
          { id: 'default', name: 'renamed', snapshot: { sponsorColor: '#000' } },
          { id: 'one', name: 'Travel', snapshot: {
            playerBarLayout: { left: ['volume', 'volume', 'bad'] },
            playerMenuHidden: ['quality', 'quality', 'bad'],
            playerMenuOrder: ['subtitles', 'bad'],
            showFullscreenActions: 0, sponsorColor: '#FAB', frameGeneration: 'yes',
            playerProfiles: {}, volume: 0, extensionSeen: true, pageBackground: {}, historyPaused: true,
          } },
          { id: 'one', name: 'Other' },
        ],
      },
    })
    expect(draft.playerProfiles.activeId).toBe('default')
    expect(draft.playerProfiles.items.map(item => item.name)).toEqual(['Default', 'Travel'])
    expect(playerCustomization(draft)).toEqual(custom)
    expect(draft.playerProfiles.items[1]?.snapshot).toEqual(playerCustomization({
      playerBarLayout: { left: ['volume'] },
      playerMenuHidden: ['quality'],
      playerMenuOrder: ['subtitles'],
      sponsorColor: '#ffaabb',
    }))
    expect(playerProfileDraft(JSON.parse(JSON.stringify(draft)))).toEqual(draft)
  })
})

it('accepts only hex seek colors, including in saved profiles', () => {
  expect(playerCustomization({ seekBarColor: '#abc' }).seekBarColor).toBe('#aabbcc')
  expect(playerCustomization({ seekBarColor: 'transparent' }).seekBarColor).toBeUndefined()
  const settings = playerProfileDraft({ seekBarColor: '#334455' })
  const copy = createPlayerProfile(settings, 'Blue')
  copy.seekBarColor = '#0000ff'
  expect(switchPlayerProfile(copy, DEFAULT_PLAYER_PROFILE_ID).seekBarColor).toBe('#334455')
  expect(resetPlayerProfile(copy).seekBarColor).toBeUndefined()
})
