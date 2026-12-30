import { describe, expect, it } from 'vite-plus/test'

import {
  barControlForSetting,
  cloneDefaultPlayerBarLayout,
  coercePlayerBarLayout,
  coercePlayerMenuHidden,
  coercePlayerMenuOrder,
  DEFAULT_PLAYER_BAR_LAYOUT,
  DEFAULT_PLAYER_MENU_HIDDEN,
  DEFAULT_PLAYER_MENU_ORDER,
  isBarControlVisible,
  isPlayerBarLayoutDefault,
  isPlayerMenuHiddenDefault,
  moveBarControlByStep,
  moveBarControlToSide,
  movePlayerMenuItem,
  moveVisibleBarControlByStep,
  moveVisibleBarControlToSide,
  PLAYER_BAR_CONTROL_META,
  PLAYER_SETTINGS_MENU_ITEMS,
  playerMenuSections,
  playerBarSideOf,
  toggleBarControlVisibility,
  toggleSettingsMenuItem,
} from '../../../src/player/control-layout'

describe('player control layout', () => {
  it('returns a fresh default layout clone on invalid stored input', () => {
    const first = coercePlayerBarLayout(undefined)
    expect(first).toEqual(DEFAULT_PLAYER_BAR_LAYOUT)
    expect(first).not.toBe(DEFAULT_PLAYER_BAR_LAYOUT)
    first.left.push('fullscreen')
    expect(DEFAULT_PLAYER_BAR_LAYOUT.left).not.toContain('fullscreen')

    expect(coercePlayerBarLayout('bad')).toEqual(DEFAULT_PLAYER_BAR_LAYOUT)
    expect(coercePlayerBarLayout(null)).toEqual(DEFAULT_PLAYER_BAR_LAYOUT)
  })

  it('deduplicates across left and right sides and restores missing controls on default sides', () => {
    const coerced = coercePlayerBarLayout({
      left: ['time', 'time', 'bogus', 'fullscreen'],
      right: ['fullscreen', 'play'],
      hidden: ['autoplay', 'autoplay', 'nope'],
    })
    expect(coerced.left).toEqual(['time', 'fullscreen', 'next', 'volume', 'chapter'])
    expect(coerced.right).toEqual(['play', 'autoplay', 'repeat', 'captions', 'settings', 'miniplayer', 'pip', 'theater'])
    expect(coerced.hidden).toEqual(['autoplay'])
  })

  it('upgrades both previous default bars while preserving custom placement and hidden controls', () => {
    const previous = {
      left: ['play', 'next', 'volume', 'time', 'chapter'],
      right: ['autoplay', 'repeat', 'captions', 'quality', 'settings', 'miniplayer', 'pip', 'theater', 'fullscreen'],
      hidden: [],
    }
    const original = { ...previous, right: previous.right.filter(id => id !== 'quality') }
    for (const saved of [original, previous]) {
      expect(coercePlayerBarLayout(saved)).toEqual(DEFAULT_PLAYER_BAR_LAYOUT)
      for (const custom of [
        { ...saved, left: ['time', 'play', 'next', 'volume', 'chapter'] },
        { ...saved, center: ['speed'] },
        { ...saved, right: [...saved.right].reverse() },
        { ...saved, hidden: ['repeat'] },
      ]) expect(coercePlayerBarLayout(custom)).toEqual(custom)
    }
    for (const id of ['quality', 'identifySong'] as const) {
      const hidden = toggleBarControlVisibility(cloneDefaultPlayerBarLayout(), id)
      expect(isBarControlVisible(coercePlayerBarLayout(hidden), id)).toBe(false)
    }
  })

  it('places Identify song between Repeat and captions and keeps its position when hidden and restored', () => {
    const fresh = coercePlayerBarLayout(undefined)
    expect(fresh.right.slice(1, 6)).toEqual(['repeat', 'identifySong', 'captions', 'quality', 'settings'])
    expect(PLAYER_BAR_CONTROL_META.identifySong).toEqual({ label: 'Identify song', defaultSide: 'right', optional: true })
    for (const side of ['left', 'center', 'right'] as const) {
      const placed = moveVisibleBarControlToSide(fresh, 'identifySong', side, 0)
      expect(placed[side]?.[0]).toBe('identifySong')
      const hidden = toggleBarControlVisibility(placed, 'identifySong')
      const saved = coercePlayerBarLayout(JSON.parse(JSON.stringify(hidden)))
      expect(playerBarSideOf(saved, 'identifySong')).toBe(side)
      expect(isBarControlVisible(saved, 'identifySong')).toBe(false)
      expect(toggleBarControlVisibility(saved, 'identifySong')).toEqual(placed)
      expect(coercePlayerBarLayout({ ...placed, right: [...placed.right, 'identifySong'] })).toEqual(placed)
    }
  })

  it('keeps the Quality control movable on a customized bar', () => {
    const fresh = cloneDefaultPlayerBarLayout()
    const legacy = { ...fresh, right: fresh.right.filter(id => id !== 'quality'), hidden: ['repeat'] }
    const loaded = coercePlayerBarLayout(legacy)
    expect(loaded).toEqual(legacy)
    expect(isBarControlVisible(loaded, 'quality')).toBe(false)
    const placed = moveVisibleBarControlToSide(loaded, 'quality', 'center')
    expect(placed.center).toEqual(['quality'])
    const hidden = toggleBarControlVisibility(placed, 'quality')
    expect(isBarControlVisible(hidden, 'quality')).toBe(false)
    const restored = toggleBarControlVisibility(coercePlayerBarLayout(hidden), 'quality')
    expect(restored).toEqual(placed)
    const duplicate = coercePlayerBarLayout({ ...restored, right: fresh.right })
    expect(duplicate).toEqual(placed)
  })

  it('keeps optional controls off legacy bars and omits an empty center', () => {
    const legacy = {
      ...cloneDefaultPlayerBarLayout(), hidden: ['chapter'],
      right: DEFAULT_PLAYER_BAR_LAYOUT.right.filter(id => id !== 'quality' && id !== 'identifySong'),
    }
    const bar = coercePlayerBarLayout({ ...legacy, center: ['unknown', 'play'] })
    expect(bar).toEqual(legacy)
    expect(bar).not.toHaveProperty('center')
    for (const id of ['identifySong', 'quality', 'back10', 'forward10', 'back15', 'forward15', 'speed', 'spacer', 'divider', 'title'] as const) {
      expect(PLAYER_BAR_CONTROL_META[id].optional).toBe(true)
      expect(isBarControlVisible(bar, id)).toBe(false)
      expect(playerBarSideOf(bar, id)).toBeUndefined()
      const added = toggleBarControlVisibility(bar, id)
      expect(playerBarSideOf(added, id)).toBe(PLAYER_BAR_CONTROL_META[id].defaultSide)
      expect(isBarControlVisible(added, id)).toBe(true)
      expect(toggleBarControlVisibility(toggleBarControlVisibility(added, id), id)).toEqual(added)
    }
  })

  it('every gear setting has a unique toolbar control that round trips in any group', () => {
    const controls = PLAYER_SETTINGS_MENU_ITEMS.map(({ id }) => barControlForSetting(id))
    expect(new Set(controls).size).toBe(controls.length)
    for (const side of ['left', 'center', 'right'] as const) {
      let layout = cloneDefaultPlayerBarLayout()
      for (const id of controls) {
        expect(PLAYER_BAR_CONTROL_META[id]).toBeDefined()
        layout = moveVisibleBarControlToSide(layout, id, side)
      }
      const saved = coercePlayerBarLayout(JSON.parse(JSON.stringify(layout)))
      for (const id of controls) {
        expect(playerBarSideOf(saved, id)).toBe(side)
        expect(isBarControlVisible(saved, id)).toBe(true)
      }
    }
    expect(controls.filter(id => isBarControlVisible(DEFAULT_PLAYER_BAR_LAYOUT, id))).toEqual(['pip', 'repeat', 'quality'])
  })

  it('round trips centered controls, deduplicates and restores their saved positions', () => {
    const bar = coercePlayerBarLayout({
      left: ['volume'],
      center: ['back10', 'play', 'forward10', 'play', 'volume', 'bad'],
      right: ['settings', 'forward10'],
      hidden: ['play'],
    })
    expect(bar.center).toEqual(['back10', 'play', 'forward10'])
    expect(bar.left).not.toContain('play')
    expect(bar.right).not.toContain('forward10')
    expect(coercePlayerBarLayout(JSON.parse(JSON.stringify(bar)))).toEqual(bar)
    expect(moveBarControlByStep(bar, 'forward10', -1).center).toEqual(['back10', 'forward10', 'play'])
    const stepped = moveVisibleBarControlByStep(bar, 'forward10', -1)
    expect(stepped.center).toEqual(['forward10', 'back10', 'play'])
    const restored = toggleBarControlVisibility(stepped, 'play')
    expect(isBarControlVisible(restored, 'play')).toBe(true)
    expect(playerBarSideOf(restored, 'play')).toBe('center')
    expect(moveVisibleBarControlByStep(bar, 'back15', 1)).toEqual(bar)
    expect(moveBarControlByStep(bar, 'speed', 1)).toEqual(bar)
  })

  it('places new and hidden controls at visible drop positions and removes empty center groups', () => {
    const base = cloneDefaultPlayerBarLayout()
    const centered = moveVisibleBarControlToSide(base, 'speed', 'center', 0)
    expect(centered.center).toEqual(['speed'])
    expect(isPlayerBarLayoutDefault(centered)).toBe(false)
    const hidden = toggleBarControlVisibility(centered, 'speed')
    const moved = moveVisibleBarControlToSide(hidden, 'speed', 'left', 1)
    expect(moved.left.slice(0, 3)).toEqual(['play', 'speed', 'next'])
    expect(moved).not.toHaveProperty('center')
    expect(moved.hidden).toEqual([])
    const dropped = moveVisibleBarControlToSide(toggleBarControlVisibility(moved, 'next'), 'next', 'center')
    expect(dropped.center).toEqual(['next'])
    expect(dropped.hidden).toEqual([])
    const again = moveBarControlToSide(dropped, 'next', 'left', 2)
    expect(again).toEqual(moved)
    expect(base).toEqual(DEFAULT_PLAYER_BAR_LAYOUT)
  })

  it('toggles visibility and reorders controls within a side without mutating inputs', () => {
    const base = cloneDefaultPlayerBarLayout()
    const hidden = toggleBarControlVisibility(base, 'theater')
    expect(isBarControlVisible(base, 'theater')).toBe(true)
    expect(isBarControlVisible(hidden, 'theater')).toBe(false)
    expect(toggleBarControlVisibility(hidden, 'theater').hidden).toEqual([])

    const movedRight = moveBarControlByStep(base, 'play', 1)
    expect(movedRight.left).toEqual(['next', 'play', 'volume', 'time', 'chapter'])
    expect(moveBarControlByStep(base, 'play', -1)).toEqual(base)
    expect(moveBarControlByStep(base, 'chapter', 1)).toEqual(base)
  })

  it('moves controls across sides and supports exact same-side index reordering', () => {
    const base = cloneDefaultPlayerBarLayout()
    const movedToLeft = moveBarControlToSide(base, 'settings', 'left', 1)
    expect(movedToLeft.left).toEqual(['play', 'settings', 'next', 'volume', 'time', 'chapter'])
    expect(movedToLeft.right).toEqual(['autoplay', 'repeat', 'identifySong', 'captions', 'quality', 'miniplayer', 'pip', 'theater', 'fullscreen'])

    // Same-side forward move shifts target index cleanly past removed item
    const movedLater = moveBarControlToSide(base, 'play', 'left', 3)
    expect(movedLater.left).toEqual(['next', 'volume', 'play', 'time', 'chapter'])

    const movedToEndOfRight = moveBarControlToSide(base, 'chapter', 'right')
    expect(movedToEndOfRight.right.at(-1)).toBe('chapter')
    expect(movedToEndOfRight.left).not.toContain('chapter')
  })

  it('reorders and moves visible controls without losing hidden control positions', () => {
    const withHidden = toggleBarControlVisibility(cloneDefaultPlayerBarLayout(), 'volume')

    // Moving Play down skips hidden Volume and lands past Next while keeping Volume at its saved side
    const stepped = moveVisibleBarControlByStep(withHidden, 'play', 1)
    expect(stepped.left.filter(id => id !== 'volume')).toEqual(['next', 'play', 'time', 'chapter'])
    expect(stepped.hidden).toEqual(['volume'])

    // Restoring Volume still places it on the left side in its preserved stored slot
    const restoredStep = toggleBarControlVisibility(stepped, 'volume')
    expect(restoredStep.left).toEqual(['next', 'play', 'volume', 'time', 'chapter'])
    expect(restoredStep.hidden).toEqual([])

    // When a visible neighbor before a hidden control moves past it, restoring places the hidden
    // control relative to the next visible neighbor left in place (['play', H:'next', 'volume'] -> step 'play' down)
    const middleHidden = toggleBarControlVisibility(
      { left: ['play', 'next', 'volume'], right: ['time', 'chapter', 'autoplay', 'repeat', 'captions', 'settings', 'miniplayer', 'pip', 'theater', 'fullscreen'], hidden: [] },
      'next',
    )
    const swapped = moveVisibleBarControlByStep(middleHidden, 'play', 1)
    expect(toggleBarControlVisibility(swapped, 'next').left).toEqual(['next', 'volume', 'play'])

    // Moving Settings onto the left side at visible index 2 skips hidden Volume and restores cleanly
    const crossMoved = moveVisibleBarControlToSide(withHidden, 'settings', 'left', 2)
    expect(crossMoved.left.filter(id => id !== 'volume')).toEqual(['play', 'next', 'settings', 'time', 'chapter'])
    expect(crossMoved.right).toEqual(['autoplay', 'repeat', 'identifySong', 'captions', 'quality', 'miniplayer', 'pip', 'theater', 'fullscreen'])

    // Same-side visible move earlier & later ignores hidden items
    const movedEarlier = moveVisibleBarControlToSide(withHidden, 'chapter', 'left', 1)
    expect(movedEarlier.left.filter(id => id !== 'volume')).toEqual(['play', 'chapter', 'next', 'time'])
    const movedLater = moveVisibleBarControlToSide(withHidden, 'play', 'left', 3)
    expect(movedLater.left.filter(id => id !== 'volume')).toEqual(['next', 'time', 'play', 'chapter'])

    const restoredCross = toggleBarControlVisibility(crossMoved, 'volume')
    expect(restoredCross.left).toEqual(['play', 'next', 'volume', 'settings', 'time', 'chapter'])
  })

  it('coerces and toggles settings menu items cleanly', () => {
    const nullHidden = coercePlayerMenuHidden(null)
    expect(nullHidden).toEqual(DEFAULT_PLAYER_MENU_HIDDEN)
    expect(coercePlayerMenuHidden(undefined)).toEqual(DEFAULT_PLAYER_MENU_HIDDEN)
    nullHidden.push('quality')
    expect(DEFAULT_PLAYER_MENU_HIDDEN).toEqual(['annotations', 'timedComments', 'pip', 'repeat'])

    expect(coercePlayerMenuHidden([])).toEqual([])
    expect(coercePlayerMenuHidden(['quality', 'quality', 'unknown', 42])).toEqual(['quality'])
    expect(PLAYER_SETTINGS_MENU_ITEMS.length).toBe(14)

    expect(isPlayerMenuHiddenDefault(DEFAULT_PLAYER_MENU_HIDDEN)).toBe(true)
    expect(isPlayerMenuHiddenDefault(['repeat', 'pip', 'annotations', 'timedComments'])).toBe(true)
    expect(isPlayerMenuHiddenDefault([])).toBe(false)

    const once = toggleSettingsMenuItem(DEFAULT_PLAYER_MENU_HIDDEN, 'ambientMode')
    expect(once).toEqual(['annotations', 'timedComments', 'pip', 'repeat', 'ambientMode'])
    expect(isPlayerMenuHiddenDefault(once)).toBe(false)
    const twice = toggleSettingsMenuItem(once, 'ambientMode')
    expect(twice).toEqual(DEFAULT_PLAYER_MENU_HIDDEN)
    expect(isPlayerMenuHiddenDefault(twice)).toBe(true)
    expect(isPlayerBarLayoutDefault(DEFAULT_PLAYER_BAR_LAYOUT)).toBe(true)
  })
})

describe('gear menu order', () => {
  it('splits stock settings after applying visibility and keeps every available action exactly once', () => {
    const shown = playerMenuSections(DEFAULT_PLAYER_MENU_ORDER, id => id !== 'timedComments')
    expect(shown.primary).toEqual(['sleepTimer', 'subtitles', 'audioTrack', 'playbackSpeed', 'quality'])
    expect(shown.more.slice(0, 3)).toEqual(['audioChannel', 'stickyOnScroll', 'annotations'])
    expect([...shown.primary, ...shown.more].sort()).toEqual(DEFAULT_PLAYER_MENU_ORDER.filter(id => id !== 'timedComments').sort())
    expect(playerMenuSections(DEFAULT_PLAYER_MENU_ORDER, id => id === 'quality')).toEqual({ primary: ['quality'], more: [] })
    expect(playerMenuSections(DEFAULT_PLAYER_MENU_ORDER, () => false)).toEqual({ primary: [], more: [] })
  })

  it('keeps custom order flat even if a moved item is hidden by the device or the profile', () => {
    const order = movePlayerMenuItem(DEFAULT_PLAYER_MENU_ORDER, 'audioTrack', 0)
    const sections = playerMenuSections(order, id => id !== 'audioTrack' && id !== 'stickyOnScroll')
    expect(sections.primary).toEqual(order.filter(id => id !== 'audioTrack' && id !== 'stickyOnScroll'))
    expect(sections.more).toEqual([])
  })

  it('defaults to the menu item order and hands out a fresh copy for missing or malformed input', () => {
    expect(DEFAULT_PLAYER_MENU_ORDER).toEqual(PLAYER_SETTINGS_MENU_ITEMS.map(item => item.id))
    const copy = coercePlayerMenuOrder(undefined)
    expect(copy).toEqual(DEFAULT_PLAYER_MENU_ORDER)
    expect(coercePlayerMenuOrder(null)).toEqual(DEFAULT_PLAYER_MENU_ORDER)
    copy.reverse()
    expect(DEFAULT_PLAYER_MENU_ORDER[0]).toBe('stableVolume')
    expect(coercePlayerMenuOrder('quality')).toEqual(DEFAULT_PLAYER_MENU_ORDER)
    expect(coercePlayerMenuOrder({ 0: 'quality' })).toEqual(DEFAULT_PLAYER_MENU_ORDER)
  })

  it('keeps known entries in stored order, drops unknown and repeated ones, and appends missing ones in default order', () => {
    expect(coercePlayerMenuOrder(['quality', 'bogus', 'quality', 42, 'sleepTimer'])).toEqual([
      'quality',
      'sleepTimer',
      'stableVolume',
      'ambientMode',
      'frameGeneration',
      'annotations',
      'stickyOnScroll',
      'timedComments',
      'pip',
      'repeat',
      'subtitles',
      'audioTrack',
      'audioChannel',
      'playbackSpeed',
    ])
  })

  it('puts an entry added after an order was saved between its neighbours, unless they were moved apart (APP-1443)', () => {
    const saved = ['stableVolume', 'ambientMode', 'annotations', 'timedComments', 'pip', 'repeat', 'subtitles', 'audioTrack', 'sleepTimer', 'playbackSpeed', 'quality']
    expect(coercePlayerMenuOrder(saved)).toEqual(DEFAULT_PLAYER_MENU_ORDER)
    const moved = ['quality', 'stableVolume', 'ambientMode', 'annotations', 'timedComments', 'pip', 'repeat', 'subtitles', 'audioTrack', 'sleepTimer', 'playbackSpeed']
    expect(coercePlayerMenuOrder(moved).slice(0, 4)).toEqual(['quality', 'stableVolume', 'ambientMode', 'frameGeneration'])
    const apart = ['ambientMode', 'quality', 'annotations', 'stableVolume', 'timedComments', 'pip', 'repeat', 'subtitles', 'audioTrack', 'sleepTimer', 'playbackSpeed']
    expect(coercePlayerMenuOrder(apart)).toEqual([
      'ambientMode', 'quality', 'annotations', 'stableVolume', 'timedComments', 'pip', 'repeat',
      'subtitles', 'audioTrack', 'audioChannel', 'sleepTimer', 'playbackSpeed', 'frameGeneration', 'stickyOnScroll',
    ])
  })

  it('moves an entry to a final, clamped index without changing the input', () => {
    const base = coercePlayerMenuOrder(undefined)
    const toTop = movePlayerMenuItem(base, 'quality', 0)
    expect(toTop.slice(0, 3)).toEqual(['quality', 'stableVolume', 'ambientMode'])
    expect(base).toEqual(DEFAULT_PLAYER_MENU_ORDER)
    expect(movePlayerMenuItem(base, 'stableVolume', 1).slice(0, 3)).toEqual(['ambientMode', 'stableVolume', 'frameGeneration'])
    expect(movePlayerMenuItem(base, 'ambientMode', 0).slice(0, 2)).toEqual(['ambientMode', 'stableVolume'])
    expect(movePlayerMenuItem(base, 'stableVolume', 99).at(-1)).toBe('stableVolume')
    expect(movePlayerMenuItem(base, 'quality', -5)[0]).toBe('quality')
    expect(movePlayerMenuItem(base, 'pip', base.indexOf('pip'))).toEqual(base)
    expect(new Set(movePlayerMenuItem(base, 'subtitles', 3)).size).toBe(base.length)
  })
})
