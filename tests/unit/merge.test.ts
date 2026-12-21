import { describe, expect, it } from 'vite-plus/test'

import { fill, keepUnknown, merge, mergeList, same } from '../../src/merge'

describe('merging what two tabs changed', () => {
  it('replays only the difference, inside groups too, and keeps what neither side knows', () => {
    const base = { a: 1, group: { x: 1, y: 1 }, list: [1, 2], gone: true }
    const current = { a: 1, group: { x: 2, y: 1 }, list: [2, 1] }
    expect(merge({ a: 5, group: { x: 1, y: 9, later: true }, list: [1, 2, 3], gone: true, newer: 'yes' }, base, current))
      .toEqual({ a: 5, group: { x: 2, y: 9, later: true }, list: [2, 1], newer: 'yes' })
    const target = { a: 5 }
    expect(merge(target, base, base)).toBe(target)
    expect(merge('text', { a: 1 }, { a: 2 })).toEqual({ a: 2 })
  })

  it('takes a setting whose parts belong together as one value', () => {
    const handle = (kind: string, value: string) => ({ settings: { seekHandle: { kind, value }, volume: 1 } })
    expect(merge(handle('icon', 'Star'), handle('emoji', '🚀'), handle('emoji', '🎈'))).toEqual(handle('emoji', '🎈'))
    expect(merge(handle('icon', 'Star'), handle('emoji', '🚀'), handle('emoji', '🚀'))).toEqual(handle('icon', 'Star'))
  })

  it('compares as JSON does', () => {
    expect([same({ a: undefined }, {}), same([1], [1]), same(null, {}), same(undefined, null), same(1, '1')]).toEqual([true, true, false, false, false])
  })

  it('adds and removes list entries by name, in the order of the list as it is now', () => {
    const entries = (names: string) => names.split('').map(id => ({ id }))
    const ids = (list: { id: string }[]) => list.map(({ id }) => id).join('')
    expect(ids(mergeList(entries('dabx'), entries('abc'), entries('bcy'), ({ id }) => id))).toBe('dbxy')
  })

  it('takes a list entry that was changed under its name, and leaves the others as they are now', () => {
    const [old, edited, elsewhere] = [{ id: 'a', name: 'Old' }, { id: 'a', name: 'New' }, { id: 'a', name: 'Renamed elsewhere' }]
    const merged = (target: typeof old, current: typeof old) => mergeList([target], [old], [current], ({ id }) => id)
    expect([merged(old, edited), merged(elsewhere, edited), merged(elsewhere, old)]).toEqual([[edited], [edited], [elsewhere]])
  })

  it('fills in what is missing and leaves the rest', () => {
    expect(fill({ a: null, group: { x: 5 }, later: 1 }, { a: 1, b: 2, group: { x: 1, y: 1 } })).toEqual({ a: null, b: 2, group: { x: 5, y: 1 }, later: 1 })
  })

  it('stores a change beside options this build does not know, and over anything unreadable', () => {
    const read = (raw: string) => {
      const { size, look } = JSON.parse(raw) as { size?: number, look?: { bold?: boolean } }
      return { size: size === 1 || size === 2 ? size : 1, look: { bold: look?.bold === true } }
    }
    expect(JSON.parse(keepUnknown('{"size":7,"look":{"bold":true,"slant":3},"later":1}', read, { size: 1, look: { bold: false } })))
      .toEqual({ size: 7, look: { bold: false, slant: 3 }, later: 1 })
    for (const raw of [null, undefined, '', '{broken', '[]']) expect(JSON.parse(keepUnknown(raw, read, { size: 2, look: { bold: true } }))).toEqual({ size: 2, look: { bold: true } })
  })
})
