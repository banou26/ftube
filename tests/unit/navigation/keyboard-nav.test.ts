import { describe, expect, it } from 'vite-plus/test'

import {
  availableChordsFor,
  chordForRoute,
  clearCardBackRestore,
  consumeCardMenuReturnTarget,
  findSpatialTarget,
  GLOBAL_SHORTCUTS,
  KEYBOARD_NAV_CHORDS,
  peekCardBackRestore,
  recordCardBackRestore,
  setCardMenuReturnTarget,
  spokenShortcut,
  type NavCandidate,
  type NavRect,
} from '../../../src/navigation/spatial'

const box = (id: string, left: number, top: number, width = 100, height = 60): NavCandidate<string> => ({
  item: id,
  rect: { left, top, right: left + width, bottom: top + height },
})

const grid: NavCandidate<string>[] = [
  box('a1', 0, 0),
  box('a2', 140, 0),
  box('a3', 280, 0),
  box('b1', 0, 100),
  box('b2', 140, 100),
  box('b3', 280, 100),
]

const rectOf = (id: string): NavRect => grid.find(item => item.item === id)!.rect

describe('findSpatialTarget', () => {
  it('navigates across a 2D card grid in all four cardinal directions', () => {
    const others = (skip: string) => grid.filter(item => item.item !== skip)

    expect(findSpatialTarget(rectOf('a1'), others('a1'), 'right')).toBe('a2')
    expect(findSpatialTarget(rectOf('a2'), others('a2'), 'down')).toBe('b2')
    expect(findSpatialTarget(rectOf('b2'), others('b2'), 'left')).toBe('b1')
    expect(findSpatialTarget(rectOf('b3'), others('b3'), 'up')).toBe('a3')
  })

  it('prefers aligned column items over nearer unaligned neighbors', () => {
    const skewed: NavCandidate<string>[] = [
      box('header', 100, 0, 120, 40),
      box('offset-right', 210, 75, 100, 40),
      box('aligned-below', 100, 90, 120, 40),
    ]
    const current = skewed[0]!.rect
    expect(findSpatialTarget(current, skewed.slice(1), 'down')).toBe('aligned-below')
  })

  it('does not drift sideways along the same ragged card row when pressing down/up', () => {
    const ragged: NavCandidate<string>[] = [
      box('row1-short', 0, 0, 120, 100),
      box('row1-tall', 160, 0, 120, 140),
      box('row2-left', 0, 160, 120, 100),
    ]
    expect(findSpatialTarget(ragged[0]!.rect, ragged.slice(1), 'down')).toBe('row2-left')
    expect(findSpatialTarget(ragged[1]!.rect, [ragged[0]!, ragged[2]!], 'down')).toBe('row2-left')
  })

  it('does not jump vertically in the same column when pressing left/right', () => {
    const column: NavCandidate<string>[] = [
      box('top-wide', 0, 0, 120, 80),
      box('below-offset', 10, 100, 120, 80),
    ]
    expect(findSpatialTarget(column[0]!.rect, [column[1]!], 'right')).toBeUndefined()
  })

  it('returns undefined at boundaries when no candidate sits in that half-plane', () => {
    expect(findSpatialTarget(rectOf('a1'), grid.filter(item => item.item !== 'a1'), 'up')).toBeUndefined()
    expect(findSpatialTarget(rectOf('a1'), grid.filter(item => item.item !== 'a1'), 'left')).toBeUndefined()
    expect(findSpatialTarget(rectOf('b3'), grid.filter(item => item.item !== 'b3'), 'down')).toBeUndefined()
    expect(findSpatialTarget(rectOf('b3'), grid.filter(item => item.item !== 'b3'), 'right')).toBeUndefined()
  })

  it('defines unique g chord keys, short labels, and keycaps for all destinations and actions', () => {
    const keys = KEYBOARD_NAV_CHORDS.map(chord => chord.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(KEYBOARD_NAV_CHORDS.find(chord => chord.key === 'h')?.route).toBe('/')
    expect(KEYBOARD_NAV_CHORDS.find(chord => chord.key === 's')?.route).toBe('/feed/subscriptions')
    expect(KEYBOARD_NAV_CHORDS.find(chord => chord.key === 'r')?.route).toBe('/shorts')
    expect(KEYBOARD_NAV_CHORDS.find(chord => chord.key === ',')?.route).toBe('/settings')
    for (const chord of KEYBOARD_NAV_CHORDS) {
      expect(chord.shortLabel.length).toBeGreaterThan(0)
      expect(chord.keys).toHaveLength(2)
      expect(chord.keys[0]).toBe('G')
      expect('ariaKeyShortcuts' in chord).toBe(false)
    }
    expect(chordForRoute('/settings')?.keys).toEqual(['G', ','])
    expect(spokenShortcut(['G', 'H'])).toBe('G then H')
    expect(GLOBAL_SHORTCUTS.search.shortcut).toBe('/')
    expect(GLOBAL_SHORTCUTS.search.ariaKeyShortcuts).toBe('/')
    expect(GLOBAL_SHORTCUTS.shortcutsDialog.shortcut).toBe('Shift+?')
    expect(GLOBAL_SHORTCUTS.shortcutsDialog.ariaKeyShortcuts).toBe('Shift+?')
    expect(GLOBAL_SHORTCUTS.cardActions.shortcut).toBe('o')
  })

  it('filters g destination entries honestly by hideShorts and player visibility', () => {
    const noShortsNoPlayer = availableChordsFor({ hideShorts: true, hasPlayer: false })
    expect(noShortsNoPlayer.some(item => item.route === '/shorts')).toBe(false)
    expect(noShortsNoPlayer.some(item => item.action === 'player')).toBe(false)
    expect(noShortsNoPlayer.some(item => item.route === '/')).toBe(true)

    const withPlayer = availableChordsFor({ hideShorts: false, hasPlayer: true })
    expect(withPlayer.some(item => item.route === '/shorts')).toBe(true)
    expect(withPlayer.some(item => item.action === 'player')).toBe(true)
  })

  it('tracks card menu return targets and back-navigation restore snapshots', () => {
    const trigger = { isConnected: true } as unknown as HTMLElement
    const card = { isConnected: true } as unknown as HTMLElement
    setCardMenuReturnTarget(trigger, card)
    expect(consumeCardMenuReturnTarget(trigger)).toBe(card)
    expect(consumeCardMenuReturnTarget(trigger)).toBeUndefined()

    const disconnectedCard = { isConnected: false } as unknown as HTMLElement
    setCardMenuReturnTarget(trigger, disconnectedCard)
    expect(consumeCardMenuReturnTarget(trigger)).toBeUndefined()

    recordCardBackRestore('/results?search_query=mock', { cardKey: 'video:srchvid02', scrollY: 420 })
    expect(peekCardBackRestore('/results?search_query=mock')).toEqual({ cardKey: 'video:srchvid02', scrollY: 420 })
    clearCardBackRestore('/results?search_query=mock')
    expect(peekCardBackRestore('/results?search_query=mock')).toBeUndefined()
  })
})
