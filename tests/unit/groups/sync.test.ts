import { describe, expect, it } from 'vite-plus/test'

import { mergeGroups } from '../../../src/groups/sync'

const group = (id: string, updatedAt: number, name = id) => ({ id, name, emoji: '📁', channels: [], updatedAt })

describe('mergeGroups', () => {
  it('keeps the later copy of each group, the account\'s on a tie', () => {
    const merged = mergeGroups(
      { groups: [group('a', 5, 'a theirs'), group('b', 5, 'b theirs'), group('c', 7, 'c theirs')], follows: [], deleted: {} },
      { groups: [group('a', 6, 'a ours'), group('b', 5, 'b ours'), group('c', 6, 'c ours')], follows: [], deleted: {} },
    )
    expect(merged.groups.map(kept => kept.name)).toEqual(['a ours', 'b theirs', 'c theirs'])
  })

  it('drops a group deleted after its last edit, keeps one edited after its deletion, and keeps the later deletion', () => {
    const merged = mergeGroups(
      { groups: [group('a', 5), group('b', 9)], follows: [], deleted: { a: 7, c: 2 } },
      { groups: [group('a', 5)], follows: [], deleted: { a: 3, b: 8, c: 4 } },
    )
    expect(merged.groups.map(kept => kept.id)).toEqual(['b'])
    expect(merged.deleted).toEqual({ a: 7, c: 4, b: 8 })
  })

  it('keeps the picture that either copy has of a channel, whichever copy of its group or follow is the later one', () => {
    const channel = { id: 'UCaaaaaaaaaaaaaaaaaaaaaa', name: 'Alpha' }
    const pictured = { ...channel, avatar: 'https://yt3.ggpht.com/alpha' }
    const later = { groups: [{ ...group('a', 6), channels: [channel] }], follows: [{ ...channel, updatedAt: 6 }], deleted: {} }
    const earlier = { groups: [{ ...group('a', 5), channels: [pictured] }], follows: [], deleted: {} }
    for (const merged of [mergeGroups(later, earlier), mergeGroups(earlier, later)]) {
      expect(merged.groups[0]?.channels).toEqual([pictured])
      expect(merged.follows).toEqual([{ ...pictured, updatedAt: 6 }])
    }
  })

  it('keeps the account\'s order and puts groups only this browser holds after it', () => {
    const merged = mergeGroups(
      { groups: [group('b', 1), group('a', 1)], follows: [], deleted: {} },
      { groups: [group('c', 1), group('a', 2)], follows: [], deleted: {} },
    )
    expect(merged.groups.map(kept => kept.id)).toEqual(['b', 'a', 'c'])
  })
})
