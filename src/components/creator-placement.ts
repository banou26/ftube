/** Prefer the side of the link with room. On a phone, stay above or below it when possible. */
export const creatorPlacement = (
  anchor: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>,
  card: { width: number, height: number },
  viewport: { width: number, height: number, inset: number },
) => {
  const edge = 8
  const gap = 12
  const topMin = viewport.inset + edge
  const below = viewport.height - anchor.bottom - edge - gap
  const above = anchor.top - topMin - gap
  const right = viewport.width - anchor.right - gap - edge
  const left = anchor.left - gap - edge
  const beside = Math.max(left, right) >= card.width
  const x = !beside ? anchor.left : right >= card.width ? anchor.right + gap : anchor.left - card.width - gap
  const y = beside ? anchor.top - gap
    : below >= card.height || below >= above ? anchor.bottom + gap : anchor.top - card.height - gap
  return {
    left: Math.max(edge, Math.min(x, viewport.width - card.width - edge)),
    top: Math.max(topMin, Math.min(y, viewport.height - card.height - edge)),
  }
}
