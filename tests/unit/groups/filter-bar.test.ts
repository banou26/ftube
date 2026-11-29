import type { Group } from '../../../src/groups/store'

import { describe, expect, it } from 'vite-plus/test'

import {
  buildTopLevelGroupItems,
  computeHorizontalScrollTarget,
  resolveActiveGroupChip,
} from '../../../src/groups/filter-bar'

const group = (id: string, name: string, emoji: string, parentId?: string): Group => ({
  id,
  name,
  emoji,
  channels: [],
  updatedAt: 1,
  ...(parentId ? { parentId } : {}),
})

describe('subscriptions group filter bar helpers', () => {
  const sample: Group[] = [
    group('g-music', 'Music', '🎵'),
    group('g-gaming', 'Gaming', '🎮'),
    group('g-tests', 'Tests et critiques', '🕹️', 'g-gaming'),
    group('g-retro', 'Retro', '👾', 'g-gaming'),
    group('g-snes', 'SNES', '📺', 'g-retro'),
    group('g-tech', 'Tech', '💻'),
    group('g-orphan', 'Orphaned', '📦', 'missing-parent'),
  ]

  it('groups descendants depth-first beneath their top-level root and lifts orphans safely', () => {
    const items = buildTopLevelGroupItems(sample)
    expect(items.map((item) => item.root.id)).toEqual(['g-music', 'g-gaming', 'g-tech', 'g-orphan'])
    expect(items[0]!.descendants).toEqual([])
    expect(items[1]!.descendants.map((entry) => ({
      id: entry.group.id,
      depth: entry.depth,
      path: entry.pathFromRoot.map((g) => g.name),
    }))).toEqual([
      { id: 'g-tests', depth: 1, path: ['Tests et critiques'] },
      { id: 'g-retro', depth: 1, path: ['Retro'] },
      { id: 'g-snes', depth: 2, path: ['Retro', 'SNES'] },
    ])
    expect(items[2]!.descendants).toEqual([])
    expect(items[3]!.descendants).toEqual([])
  })

  it('resolves top-level, child, and grandchild active chips with ancestor labels', () => {
    expect(resolveActiveGroupChip(sample, undefined)).toBeUndefined()
    expect(resolveActiveGroupChip(sample, 'unknown')).toBeUndefined()

    expect(resolveActiveGroupChip(sample, 'g-gaming')).toEqual({
      rootId: 'g-gaming',
      activeGroup: sample[1],
      trail: [],
      label: 'Gaming',
    })

    expect(resolveActiveGroupChip(sample, 'g-tests')).toEqual({
      rootId: 'g-gaming',
      activeGroup: sample[2],
      trail: [sample[2]],
      label: 'Gaming › Tests et critiques',
    })

    expect(resolveActiveGroupChip(sample, 'g-snes')).toEqual({
      rootId: 'g-gaming',
      activeGroup: sample[4],
      trail: [sample[3], sample[4]],
      label: 'Gaming › Retro › SNES',
    })

    const cyclic: Group[] = [
      group('g-a', 'Loop A', '🔁', 'g-b'),
      group('g-b', 'Loop B', '🔁', 'g-a'),
    ]
    expect(buildTopLevelGroupItems(cyclic).map((item) => item.root.id)).toEqual(['g-a', 'g-b'])
    expect(resolveActiveGroupChip(cyclic, 'g-a')).toEqual({
      rootId: 'g-a',
      activeGroup: cyclic[0],
      trail: [],
      label: 'Loop A',
    })
    expect(resolveActiveGroupChip(cyclic, 'g-b')).toEqual({
      rootId: 'g-b',
      activeGroup: cyclic[1],
      trail: [],
      label: 'Loop B',
    })
  })

  it('computes minimal horizontal scroll targets that clear directional arrows', () => {
    // Already comfortably visible -> unchanged.
    expect(computeHorizontalScrollTarget({
      scrollLeft: 100,
      clientWidth: 400,
      scrollWidth: 900,
      itemLeft: 180,
      itemWidth: 100,
      edgeClearance: 36,
    })).toBe(100)

    // Off to the right -> scrolls right with edge clearance inside [0, maxScroll].
    expect(computeHorizontalScrollTarget({
      scrollLeft: 0,
      clientWidth: 400,
      scrollWidth: 700,
      itemLeft: 360,
      itemWidth: 100,
      edgeClearance: 36,
    })).toBe(96)

    // Clipped behind left arrow -> scrolls left with edge clearance.
    expect(computeHorizontalScrollTarget({
      scrollLeft: 200,
      clientWidth: 400,
      scrollWidth: 900,
      itemLeft: 210,
      itemWidth: 90,
      edgeClearance: 36,
    })).toBe(174)

    // Near start edge -> clamps cleanly at 0.
    expect(computeHorizontalScrollTarget({
      scrollLeft: 40,
      clientWidth: 400,
      scrollWidth: 900,
      itemLeft: 12,
      itemWidth: 90,
      edgeClearance: 36,
    })).toBe(0)

    // Oversized item wider than safe inner viewport -> centers inside maxScroll bounds.
    expect(computeHorizontalScrollTarget({
      scrollLeft: 0,
      clientWidth: 220,
      scrollWidth: 600,
      itemLeft: 180,
      itemWidth: 200,
      edgeClearance: 36,
    })).toBe(170)
  })
})
