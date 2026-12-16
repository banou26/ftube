import type { RefObject, TargetedMouseEvent, TargetedPointerEvent } from 'preact'
import type { MenuDestination, MenuRowId } from '../player/menu-layout'

import { useLayoutEffect, useRef, useState } from 'preact/hooks'

import { isMenuPageId } from '../player/menu-layout'
import { toolbarDropAt, type ToolbarDrop } from './player-toolbar-drop'

export type MenuDrop = {
  destination: MenuDestination | 'hidden'
  before?: MenuRowId
} | {
  destination: 'bar'
  bar: ToolbarDrop
}

type Drop = MenuDrop & {
  target?: MenuRowId
  edge?: 'before' | 'after' | 'inside'
}
type Position = { id: MenuRowId, x: number, y: number }
type Press = Position & { pointer: number, moved: boolean }

const dropAt = (root: HTMLElement, { id, x, y }: Position): Drop | undefined => {
  const hit = root.ownerDocument.elementFromPoint(x, y)
  if (!hit) return
  if (!root.contains(hit)) {
    if (isMenuPageId(id) || !root.parentElement?.contains(hit)) return
    const bar = toolbarDropAt(hit, x, y)
    return bar ? { destination: 'bar', bar } : undefined
  }
  if (!isMenuPageId(id)) {
    if (hit.closest('[data-menu-hidden]')) return { destination: 'hidden' }
    if (hit.closest('[data-menu-back]')) return { destination: 'root' }
    const page = hit.closest<HTMLElement>('[data-menu-destination]')?.dataset.menuDestination
    if (isMenuPageId(page)) return { destination: page }
  }
  const list = hit.closest<HTMLElement>('[data-menu-list]')
  if (!list) return
  const destination = list.dataset.menuList as MenuDestination
  if (isMenuPageId(id) && destination !== 'root') return
  const rows = [...list.querySelectorAll<HTMLElement>('[data-menu-row]')]
  const row = rows.find(node => node.getBoundingClientRect().bottom >= y) ?? rows.at(-1)
  if (!row) return { destination }
  const box = row.getBoundingClientRect()
  const target = row.dataset.menuRow as MenuRowId
  const ratio = (y - box.top) / box.height
  // The middle of a page link puts an item inside it. Both edges remain
  // insertion points, including the space before the very first link.
  if (!isMenuPageId(id) && isMenuPageId(target) && ratio >= 0.24 && ratio <= 0.76) {
    return { destination: target, edge: 'inside', target }
  }
  const after = ratio >= 0.5
  const before = after ? rows[rows.indexOf(row) + 1]?.dataset.menuRow as MenuRowId | undefined : target
  return { destination, before, target, edge: after ? 'after' : 'before' }
}

/** Pointer capture keeps drags within the open editor. Leaving it or pressing Escape cancels the placement. */
export const useMenuDrag = (
  root: RefObject<HTMLElement | null>,
  place: (id: MenuRowId, drop: MenuDrop) => void,
  onBarDrag: (drop?: ToolbarDrop) => void,
) => {
  const press = useRef<Press | null>(null)
  const suppress = useRef(false)
  const frame = useRef(0)
  const [drag, setDrag] = useState<(Position & { drop?: Drop })>()
  const cancel = () => {
    cancelAnimationFrame(frame.current)
    press.current = null
    onBarDrag(undefined)
    setDrag(undefined)
  }
  useLayoutEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (!press.current || event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      suppress.current = true
      cancel()
    }
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', escape, true)
    return () => {
      cancelAnimationFrame(frame.current)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', escape, true)
    }
  }, [])
  const button = (id: MenuRowId, choose: () => void) => ({
    onPointerDown: (event: TargetedPointerEvent<HTMLButtonElement>) => {
      if (!event.isPrimary || event.button || press.current) return
      suppress.current = false
      press.current = { id, x: event.clientX, y: event.clientY, moved: false, pointer: event.pointerId }
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    onClick: (event: TargetedMouseEvent<HTMLButtonElement>) => {
      if (!suppress.current || !event.detail) choose()
      suppress.current = false
    },
  })
  const move = (event: PointerEvent) => {
    const start = press.current
    const panel = root.current
    if (!start || !panel || start.pointer !== event.pointerId) return
    const { clientX: x, clientY: y } = event
    if (!start.moved && Math.hypot(start.x - x, start.y - y) < 5) return
    start.moved = true
    suppress.current = true
    const point = { id: start.id, x, y }
    const list = panel.querySelector<HTMLElement>('[data-menu-list]')
    cancelAnimationFrame(frame.current)
    const tick = () => {
      if (press.current !== start) return
      const drop = dropAt(panel, point)
      onBarDrag(drop?.destination === 'bar' ? drop.bar : undefined)
      const rect = panel.getBoundingClientRect()
      setDrag({ id: start.id, x: x - rect.left, y: y - rect.top, drop })
      if (!list || !drop || drop.destination !== list.dataset.menuList) return
      const bounds = list.getBoundingClientRect()
      const delta = y - bounds.top < 26 ? -6 : bounds.bottom - y < 26 ? 6 : 0
      const previous = list.scrollTop
      if (delta) list.scrollTop += delta
      if (list.scrollTop !== previous) frame.current = requestAnimationFrame(tick)
    }
    tick()
  }
  const up = (event: PointerEvent) => {
    const start = press.current
    if (!start || start.pointer !== event.pointerId) return
    cancel()
    if (!start.moved || !root.current) return
    const drop = dropAt(root.current, { id: start.id, x: event.clientX, y: event.clientY })
    if (drop) place(start.id, drop)
  }
  const lost = (event: PointerEvent) => {
    if (press.current?.pointer === event.pointerId) cancel()
  }
  return { drag, button, handlers: { onPointerMove: move, onPointerUp: up, onLostPointerCapture: lost, onPointerCancel: lost } }
}
