/** Stock order above the timeline. Suggestions becomes Chat and suggestions on live videos. */
export const FULLSCREEN_ACTIONS = ['like', 'dislike', 'suggestions', 'comments', 'share', 'save'] as const

export type FullscreenAction = typeof FULLSCREEN_ACTIONS[number]

/** Hidden actions keep their position when restored or when switching player profiles. */
export type ActionLayout = { order: FullscreenAction[], hidden: FullscreenAction[] }

const readActions = (value: unknown): FullscreenAction[] =>
  Array.isArray(value) ? [...new Set(value.filter(id => FULLSCREEN_ACTIONS.includes(id)))] : []

/** Accept older profiles and partial imports, keeping the first copy of each known action. */
export const coerceActionLayout = (value?: unknown): ActionLayout => {
  const stored = value && typeof value === 'object' ? value as Partial<ActionLayout> : {}
  const order = readActions(stored.order)
  return {
    order: [...order, ...FULLSCREEN_ACTIONS.filter(id => !order.includes(id))],
    hidden: readActions(stored.hidden),
  }
}

/** Visible order is independent of which actions the current video offers. */
export const visibleActions = ({ order, hidden }: ActionLayout) => order.filter(id => !hidden.includes(id))

/** Move one action to a visible index without changing the hidden slots. */
export const moveAction = (layout: ActionLayout, id: FullscreenAction, index: number): ActionLayout => {
  const visible = visibleActions(layout)
  const from = visible.indexOf(id)
  if (from < 0 || from === index || index < 0 || index >= visible.length) return layout
  visible.splice(from, 1)
  visible.splice(index, 0, id)
  let next = 0
  return { ...layout, order: layout.order.map(item => layout.hidden.includes(item) ? item : visible[next++]!) }
}

/** Turning the whole row off preserves the selection. If the last action was hidden, turning it back on restores all. */
export const toggleActionRow = (layout: ActionLayout, enabled: boolean) => ({
  showFullscreenActions: !enabled,
  fullscreenActionLayout: !enabled && !visibleActions(layout).length ? { ...layout, hidden: [] } : layout,
})
