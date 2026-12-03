export type ActivationKeyEvent = Pick<
  KeyboardEvent,
  'key' | 'defaultPrevented' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'repeat' | 'preventDefault' | 'stopPropagation'
>

export type SelectionSnapshot = {
  anchorNode: Node | null
  anchorOffset: number
  focusNode: Node | null
  focusOffset: number
  text: string
}

export type PointerPress = {
  x: number
  y: number
  selection: SelectionSnapshot | null
}

/** Whether `selection` currently spans non-empty text inside `container`. */
export const hasSelectionIn = (
  container: Pick<Node, 'contains'> | null,
  selection: Selection | null = globalThis.getSelection?.() ?? null,
): boolean => {
  if (!container || !selection || selection.isCollapsed || selection.toString().length === 0) return false
  if (selection.anchorNode && container.contains(selection.anchorNode)) return true
  if (selection.focusNode && container.contains(selection.focusNode)) return true
  if (typeof selection.getRangeAt === 'function' && selection.rangeCount > 0) {
    try {
      const range = selection.getRangeAt(0)
      if (typeof Node !== 'undefined' && typeof range.intersectsNode === 'function' && container instanceof Node) {
        return range.intersectsNode(container)
      }
      return container.contains(range.commonAncestorContainer)
    } catch {
      return false
    }
  }
  return false
}

/** Captures the non-empty selection inside `container`, or null when none is active. */
export const selectionSnapshotIn = (
  container: Pick<Node, 'contains'> | null,
  selection: Selection | null = globalThis.getSelection?.() ?? null,
): SelectionSnapshot | null => {
  if (!hasSelectionIn(container, selection) || !selection) return null
  return {
    anchorNode: selection.anchorNode,
    anchorOffset: selection.anchorOffset,
    focusNode: selection.focusNode,
    focusOffset: selection.focusOffset,
    text: selection.toString(),
  }
}

export const sameSelection = (a: SelectionSnapshot | null, b: SelectionSnapshot | null) =>
  a === b || (
    a !== null
    && b !== null
    && a.anchorNode === b.anchorNode
    && a.anchorOffset === b.anchorOffset
    && a.focusNode === b.focusNode
    && a.focusOffset === b.focusOffset
    && a.text === b.text
  )

/**
 * Ignores row click activation when the gesture created or changed a text selection inside `container`
 * (drag selection, double/triple-click selection, shift-click selection), while still allowing a plain
 * single click inside a pre-existing selection that Chromium did not collapse on pointerdown.
 */
export const shouldIgnoreRowClick = (
  press: PointerPress | null,
  event: Pick<MouseEvent, 'detail' | 'clientX' | 'clientY'>,
  container: Pick<Node, 'contains'> | null,
  selection: Selection | null = globalThis.getSelection?.() ?? null,
) => {
  if (event.detail === 0) return false
  const current = selectionSnapshotIn(container, selection)
  if (!current) return false
  if (!press) return true
  if (event.detail >= 2) return true
  if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 3) return true
  return !sameSelection(press.selection, current)
}

/** Runs `run` for unmodified Enter or Space on custom interactive transcript rows and stops Space playback toggling. */
export const onActivateKey = (event: ActivationKeyEvent, run: () => void) => {
  if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  event.stopPropagation()
  run()
}
