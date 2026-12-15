import { describe, expect, it } from 'vite-plus/test'

import { toolbarGap } from '../../../src/components/player-toolbar-drop'
import { cloneDefaultPlayerBarLayout, moveVisibleBarControlToSide } from '../../../src/player/control-layout'

const box = (left: number, top: number, width = 36) => ({ left, top, height: 36, width })

describe('player toolbar insertion', () => {
  it('uses the first gap for an empty group', () => {
    expect(toolbarGap([], 124, 18)).toEqual({ index: 0, edge: 'before' })
  })

  it('pins the marker to the nearer edge of a wide time or title control', () => {
    const items = [box(0, 0), box(38, 0, 90), box(130, 0)]
    expect(toolbarGap(items, 43, 14)).toEqual({ index: 1, edge: 'before' })
    expect(toolbarGap(items, 115, 14)).toEqual({ index: 2, edge: 'after' })
    expect(toolbarGap(items, 142, 14)).toEqual({ index: 2, edge: 'before' })
  })

  it('resolves a wrapped row before horizontal distance, including trailing space', () => {
    const items = [box(0, 0), box(38, 0), box(76, 0), box(0, 38)]
    expect(toolbarGap(items, 110, 18)).toEqual({ index: 3, edge: 'after' })
    expect(toolbarGap(items, 9, 47)).toEqual({ index: 3, edge: 'before' })
    expect(toolbarGap(items, 110, 47)).toEqual({ index: 4, edge: 'after' })
  })

  it('counts original visible gaps during same-side moves with hidden items', () => {
    const layout = cloneDefaultPlayerBarLayout()
    layout.hidden.push('next')
    const items = [box(0, 0), box(38, 0), box(76, 0, 78), box(156, 0)]
    const gap = toolbarGap(items, 143, 18)
    const moved = moveVisibleBarControlToSide(layout, 'play', 'left', gap.index)
    expect(moved.left).toEqual(['next', 'volume', 'time', 'play', 'chapter'])
    expect(moved.hidden).toEqual(['next'])
  })
})
