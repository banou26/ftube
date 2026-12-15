type Bounds = Pick<DOMRect, 'top' | 'height' | 'left' | 'width'>

/** Match a visible gap in the original toolbar order, even when a group wraps across rows. */
export const toolbarGap = (items: readonly Bounds[], x: number, y: number) => {
  let bestRow = Infinity
  let bestGap = Infinity
  let index = 0
  let edge: 'before' | 'after' = 'before'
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
