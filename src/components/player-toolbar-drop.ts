import type { PlayerBarSide } from '../player/control-layout'

type Gap = { index: number, edge: 'before' | 'after' }

type Bounds = Pick<DOMRect, 'top' | 'height' | 'left' | 'width'>

/** Match a visible gap in the original toolbar order, even when a group wraps across rows. */
export const toolbarGap = (items: readonly Bounds[], x: number, y: number): Gap => {
  let bestRow = Infinity
  let bestGap = Infinity
  let index = 0
  let edge: Gap['edge'] = 'before'
  items.forEach(({ top, height, left, width }, i) => {
    const row = Math.abs(y - top - height / 2)
    const before = x < left + width / 2
    const gap = Math.abs(x - (before ? left : left + width))
    if (row > bestRow || (row === bestRow && gap >= bestGap)) return
    bestRow = row
    bestGap = gap
    index = before ? i : i + 1
    edge = before ? 'before' : 'after'
  })
  return { index, edge }
}

/** The palette and gear menu share the same insertion points on the toolbar. */
export const toolbarDropAt = (target: Element, x: number, y: number) => {
  const zone = target.closest<HTMLElement>('[data-toolbar-zone]')
  if (!zone) return
  const side = zone.dataset.toolbarZone as PlayerBarSide
  const boxes = Array.from(zone.querySelectorAll('[data-placed-control]'), item => item.getBoundingClientRect())
  return { side, ...toolbarGap(boxes, x, y) }
}

export type ToolbarDrop = NonNullable<ReturnType<typeof toolbarDropAt>>
