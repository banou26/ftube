import { describe, expect, it, vi } from 'vite-plus/test'

import { hasSelectionIn, onActivateKey, selectionSnapshotIn, shouldIgnoreRowClick } from '../../../src/components/transcript-selection'

const selectionOf = (fields: {
  isCollapsed?: boolean
  text?: string
  anchorNode?: Node | null
  anchorOffset?: number
  focusNode?: Node | null
  focusOffset?: number
  intersects?: boolean
  commonAncestorContainer?: Node
}): Selection => ({
  isCollapsed: fields.isCollapsed ?? false,
  anchorNode: fields.anchorNode ?? null,
  anchorOffset: fields.anchorOffset ?? 0,
  focusNode: fields.focusNode ?? null,
  focusOffset: fields.focusOffset ?? 0,
  rangeCount: fields.intersects !== undefined || fields.commonAncestorContainer ? 1 : 0,
  toString: () => fields.text ?? '',
  getRangeAt: () => ({
    intersectsNode: () => fields.intersects ?? false,
    commonAncestorContainer: fields.commonAncestorContainer,
  }) as unknown as Range,
}) as unknown as Selection

describe('hasSelectionIn', () => {
  it('returns false when there is no container, no selection, collapsed selection, or empty text', () => {
    const inside = {} as Node
    const container = { contains: (node: Node | null) => node === inside } as Node

    expect(hasSelectionIn(null, selectionOf({ text: 'hello', anchorNode: inside }))).toBe(false)
    expect(hasSelectionIn(container, null)).toBe(false)
    expect(hasSelectionIn(container, selectionOf({ isCollapsed: true, text: 'hello', anchorNode: inside }))).toBe(false)
    expect(hasSelectionIn(container, selectionOf({ isCollapsed: false, text: '', anchorNode: inside }))).toBe(false)
  })

  it('returns true only when a non-empty selection sits inside the container', () => {
    const inside = {} as Node
    const outside = {} as Node
    const container = { contains: (node: Node | null) => node === inside } as Node

    expect(hasSelectionIn(container, selectionOf({ text: 'selected', anchorNode: inside }))).toBe(true)
    expect(hasSelectionIn(container, selectionOf({ text: 'selected', focusNode: inside }))).toBe(true)
    expect(hasSelectionIn(container, selectionOf({ text: 'selected', anchorNode: outside, focusNode: outside }))).toBe(false)
  })
})

describe('shouldIgnoreRowClick', () => {
  const nodeA = {} as Node
  const nodeB = {} as Node
  const container = { contains: (node: Node | null) => node === nodeA || node === nodeB } as Node

  it('allows clicking when no selection is active inside the container', () => {
    const empty = selectionOf({ isCollapsed: true, text: '' })
    expect(shouldIgnoreRowClick({ x: 10, y: 10, selection: null }, { detail: 1, clientX: 10, clientY: 10 }, container, empty)).toBe(false)
    expect(shouldIgnoreRowClick(null, { detail: 1, clientX: 10, clientY: 10 }, container, empty)).toBe(false)
  })

  it('suppresses clicks that created, replaced, double-clicked, or shift-changed a selection', () => {
    const sel = selectionOf({ text: 'First transcript sentence', anchorNode: nodeA, anchorOffset: 0, focusNode: nodeA, focusOffset: 24 })
    const prevSel = selectionOf({ text: 'Other', anchorNode: nodeB, anchorOffset: 0, focusNode: nodeB, focusOffset: 5 })
    const prevSnap = selectionSnapshotIn(container, prevSel)

    // New drag selection
    expect(shouldIgnoreRowClick({ x: 10, y: 10, selection: null }, { detail: 1, clientX: 120, clientY: 10 }, container, sel)).toBe(true)
    // Missing press record with active selection
    expect(shouldIgnoreRowClick(null, { detail: 1, clientX: 10, clientY: 10 }, container, sel)).toBe(true)
    // Pointer moved > 3px even starting with same selection
    const snap = selectionSnapshotIn(container, sel)
    expect(shouldIgnoreRowClick({ x: 10, y: 10, selection: snap }, { detail: 1, clientX: 15, clientY: 10 }, container, sel)).toBe(true)
    // Double/triple click
    expect(shouldIgnoreRowClick({ x: 10, y: 10, selection: snap }, { detail: 2, clientX: 10, clientY: 10 }, container, sel)).toBe(true)
    // Shift-click changed selection without movement
    expect(shouldIgnoreRowClick({ x: 10, y: 10, selection: prevSnap }, { detail: 1, clientX: 10, clientY: 10 }, container, sel)).toBe(true)
  })

  it('allows a plain single click even if Chromium kept the pre-existing selection active through click', () => {
    const sel = selectionOf({ text: 'Chapter 1\nSecond transcript', anchorNode: nodeA, anchorOffset: 0, focusNode: nodeB, focusOffset: 17 })
    const press = { x: 158, y: 68, selection: selectionSnapshotIn(container, sel) }
    expect(shouldIgnoreRowClick(press, { detail: 1, clientX: 159, clientY: 69 }, container, sel)).toBe(false)
  })

  it('allows assistive-tech synthetic clicks (detail === 0) even when selection is active', () => {
    const sel = selectionOf({ text: 'First transcript sentence', anchorNode: nodeA, anchorOffset: 0, focusNode: nodeA, focusOffset: 24 })
    expect(shouldIgnoreRowClick(null, { detail: 0, clientX: 0, clientY: 0 }, container, sel)).toBe(false)
  })
})

describe('onActivateKey', () => {
  const keyEvent = (key: string, overrides: Partial<KeyboardEvent> = {}) => {
    const preventDefault = vi.fn()
    const stopPropagation = vi.fn()
    return {
      event: {
        key,
        defaultPrevented: false,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        repeat: false,
        preventDefault,
        stopPropagation,
        ...overrides,
      },
      preventDefault,
      stopPropagation,
    }
  }

  it('prevents default, stops propagation, and runs on unmodified Enter or Space', () => {
    for (const key of ['Enter', ' ']) {
      const run = vi.fn()
      const { event, preventDefault, stopPropagation } = keyEvent(key)
      onActivateKey(event, run)
      expect(preventDefault).toHaveBeenCalledOnce()
      expect(stopPropagation).toHaveBeenCalledOnce()
      expect(run).toHaveBeenCalledOnce()
    }
  })

  it('ignores non-activation keys, key repeat, modifier chords, and already-prevented events', () => {
    for (const { event, preventDefault, stopPropagation } of [
      keyEvent('Escape'),
      keyEvent('ArrowDown'),
      keyEvent('Enter', { repeat: true }),
      keyEvent(' ', { repeat: true }),
      keyEvent('Enter', { ctrlKey: true }),
      keyEvent(' ', { shiftKey: true }),
      keyEvent('Enter', { defaultPrevented: true }),
    ]) {
      const run = vi.fn()
      onActivateKey(event, run)
      expect(preventDefault).not.toHaveBeenCalled()
      expect(stopPropagation).not.toHaveBeenCalled()
      expect(run).not.toHaveBeenCalled()
    }
  })
})
