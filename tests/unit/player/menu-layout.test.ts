import { describe, expect, it } from 'vite-plus/test'

import type { MenuLayout } from '../../../src/player/menu-layout'

import { DEFAULT_PLAYER_MENU_ORDER } from '../../../src/player/control-layout'
import { createPlayerProfile, playerProfileDraft, resetPlayerProfile, switchPlayerProfile } from '../../../src/player/control-profiles'
import {
  coerceMenuLayout, menuItemOrder, menuPages, menuParent, moveMenuRow, moveMenuSettingByIndex, pageNameError, playerMenuLayout, removeMenuPage,
  visiblePlayerMenu,
} from '../../../src/player/menu-layout'

const stock = () => playerMenuLayout(playerProfileDraft())
const split = (): MenuLayout => [
  ...stock(),
  { id: 'page:sound', name: 'Sound', items: [] },
  { id: 'page:image', name: 'Picture', items: [] },
]

describe('player option pages', () => {
  it('opens the original More options and leaves an existing custom order flat', () => {
    const [more, ...main] = stock()
    expect(more).toMatchObject({ id: 'page:more', name: 'More options' })
    expect(main).toEqual(['sleepTimer', 'subtitles', 'audioTrack', 'playbackSpeed', 'quality'])
    const order = [...DEFAULT_PLAYER_MENU_ORDER].reverse()
    expect(playerMenuLayout({ playerMenuOrder: order })).toEqual(order)
    expect(playerProfileDraft().playerMenuLayout).toBeUndefined()
  })

  it('moves a setting between pages, within a page and back to the main menu without duplicates', () => {
    const original = split()
    let layout = moveMenuRow(original, 'audioTrack', 'page:sound')
    layout = moveMenuRow(layout, 'audioChannel', 'page:sound', 'audioTrack')
    expect(menuPages(layout)[1]?.items).toEqual(['audioChannel', 'audioTrack'])
    layout = moveMenuRow(layout, 'audioTrack', 'page:sound', 'audioChannel')
    expect(menuPages(layout)[1]?.items).toEqual(['audioTrack', 'audioChannel'])
    layout = moveMenuRow(layout, 'audioChannel', 'root', 'quality')
    expect(menuParent(layout, 'audioChannel')).toBe('root')
    expect(layout.slice(4, 6)).toEqual(['audioChannel', 'quality'])
    layout = moveMenuRow(layout, 'page:sound', 'root', 'page:more')
    expect(layout[0]).toMatchObject({ id: 'page:sound', items: ['audioTrack'] })
    expect(moveMenuRow(layout, 'page:sound', 'page:more')).toBe(layout)
    expect(moveMenuRow(layout, 'quality', 'page:missing')).toBe(layout)
    expect(moveMenuRow(layout, 'quality', 'page:sound', 'sleepTimer')).toBe(layout)
    expect(menuItemOrder(layout).sort()).toEqual([...DEFAULT_PLAYER_MENU_ORDER].sort())
    expect(original).toEqual(split())
  })

  it('omits empty or unavailable pages from playback, and restores page contents in place when deleted', () => {
    const layout = moveMenuRow(split(), 'quality', 'page:image')
    expect(visiblePlayerMenu(layout, id => id === 'quality')).toEqual([{ id: 'page:image', name: 'Picture', items: ['quality'] }])
    expect(visiblePlayerMenu(layout, () => false)).toEqual([])
    expect(visiblePlayerMenu(layout, () => false, true)).toHaveLength(3)
    expect(removeMenuPage(layout, 'page:image').at(-1)).toBe('quality')
    expect(menuItemOrder(removeMenuPage(layout, 'page:more'))).toEqual(menuItemOrder(layout))
  })

  it('keeps the compact settings list and the editor in sync when moving across page boundaries', () => {
    const layout = moveMenuRow(split(), 'quality', 'page:image')
    const target = menuItemOrder(layout).indexOf('stableVolume')
    const first = moveMenuSettingByIndex(layout, 'quality', target)
    expect(menuParent(first, 'quality')).toBe('page:more')
    expect(menuItemOrder(first)[target]).toBe('quality')
    const last = moveMenuSettingByIndex(first, 'quality', DEFAULT_PLAYER_MENU_ORDER.length - 1)
    expect(menuParent(last, 'quality')).toBe('root')
    expect(menuItemOrder(last).at(-1)).toBe('quality')
    expect(menuPages(last).map(page => page.name)).toEqual(['More options', 'Sound', 'Picture'])
  })

  it('validates names, rejects injected page IDs, keeps unknown settings out and repairs duplicate choices', () => {
    const layout = coerceMenuLayout([
      'quality', 'quality', false, null, 'unrecognized',
      { id: 'page:more', name: '  More   options  ', items: ['quality', 'pip', 'pip', 'page:more', {}] },
      { id: 'page:2', name: 'More OPTIONS', items: ['ambientMode'] },
      { id: 'page:more', name: 'Copy', items: [] },
      { id: 'page:"]', name: 'Bad ID', items: ['stableVolume'] },
    ])!
    expect(layout.slice(0, 2)).toEqual(['quality', { id: 'page:more', name: 'More options', items: ['pip'] }])
    expect(menuPages(layout)).toHaveLength(1)
    expect(menuItemOrder(layout).sort()).toEqual([...DEFAULT_PLAYER_MENU_ORDER].sort())
    expect(coerceMenuLayout(['unrecognized'])).toBeUndefined()
    expect(pageNameError(layout, 'more  OPTIONS')).toMatch(/exists/)
    expect(pageNameError(layout, 'More options', 'page:more')).toBeUndefined()
    expect(pageNameError(layout, ' \u200b ')).toBeDefined()
    expect(pageNameError(layout, 'Main menu')).toBeDefined()
  })

  it('saves independent option pages in named profiles and resets only the active one', () => {
    const original = playerProfileDraft({ playerMenuLayout: moveMenuRow(split(), 'quality', 'page:image') })
    expect(menuParent(playerMenuLayout(original), 'quality')).toBe('page:image')
    const cinema = createPlayerProfile(original, 'Cinema')
    cinema.playerMenuLayout = moveMenuRow(playerMenuLayout(cinema), 'quality', 'root', 'page:more')
    const first = switchPlayerProfile(playerProfileDraft(JSON.parse(JSON.stringify(cinema))), 'default')
    expect(menuParent(playerMenuLayout(first), 'quality')).toBe('page:image')
    const reset = resetPlayerProfile(first)
    expect(playerMenuLayout(reset)).toEqual(stock())
    expect(playerMenuLayout(switchPlayerProfile(reset, cinema.playerProfiles.activeId))[0]).toBe('quality')
  })
})
