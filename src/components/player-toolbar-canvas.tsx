import type { TargetedMouseEvent, TargetedPointerEvent } from 'preact'
import type { PlayerBarControlId, PlayerBarLayout, PlayerBarSide } from '../player/control-layout'

import { css } from '@emotion/react'
import { ArrowLeft, ArrowRight, Check, Plus, Trash2, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'

import {
  isBarControlVisible,
  moveVisibleBarControlByStep,
  moveVisibleBarControlToSide,
  PLAYER_BAR_CONTROL_META,
  playerBarSideOf,
  toggleBarControlVisibility,
} from '../player/control-layout'
import { CONTROL_ICONS } from './player-control-icons'
import { toolbarDropAt, type ToolbarDrop } from './player-toolbar-drop'

const ids = Object.keys(PLAYER_BAR_CONTROL_META) as PlayerBarControlId[]
const sides = ['left', 'center', 'right'] as const
const labels = { left: 'Left', center: 'Center', right: 'Right' }

const style = css`
  container-type: inline-size;
  position: relative;
  min-width: 0;
  color: var(--text-primary);
  user-select: none;
  -webkit-user-select: none;

  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 0;
    border: none;
    border-radius: 0.8rem;
    background: none;
    color: inherit;
    cursor: pointer;
  }

  button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }

  .palette {
    display: grid;
    grid-template-columns: repeat(8, minmax(0, 1fr));
    gap: 0.6rem;
    padding: 0.6rem;
    border: 1px dashed transparent;
    border-radius: 1.2rem;
  }

  @container (min-width: 78rem) {
    .palette { grid-template-columns: repeat(9, minmax(0, 1fr)); }
  }

  .palette[data-remove] {
    background: color-mix(in srgb, var(--danger) 8%, transparent);
    border-color: var(--danger);
  }

  .tile {
    flex-direction: column;
    justify-content: flex-start;
    gap: 0.6rem;
    padding: 0.8rem 0.2rem 0.4rem;
    font-size: 1.3rem;
    line-height: 1.6rem;
    text-wrap: balance;
    overflow-wrap: anywhere;
    scroll-margin-bottom: 14rem;
  }

  .symbol {
    position: relative;
    display: grid;
    place-items: center;
    width: 4.2rem;
    height: 4.2rem;
    border: 1px dashed color-mix(in srgb, var(--text-secondary) 70%, transparent);
    border-radius: 0.9rem;
  }

  .symbol, .item {
    touch-action: none;
    -webkit-touch-callout: none;
  }

  .tile, .item {
    cursor: grab;
  }

  .tile[data-placed] .symbol {
    border-color: var(--border-subtle);
    background: var(--bg-hover);
  }

  .tick {
    position: absolute;
    top: -0.5rem;
    right: -0.5rem;
    display: grid;
    place-items: center;
    width: 1.6rem;
    height: 1.6rem;
    border-radius: 50%;
    background: var(--accent);
    color: var(--text-inverse);
  }

  .tile:hover, .tile[aria-expanded='true'] {
    background: var(--accent-hover);
  }

  .tile:hover .symbol, .tile[aria-expanded='true'] .symbol {
    border-color: var(--accent);
    color: var(--accent);
  }

  .player {
    position: sticky;
    z-index: 1;
    bottom: 0;
    margin-top: 1.2rem;
    padding: 1.6rem 1.4rem 1.2rem;
    background: #141414;
    border: 1px solid var(--border-subtle);
    border-radius: 1.2rem;
    color: #fff;
    color-scheme: dark;
  }

  .player::before {
    content: '';
    position: absolute;
    bottom: 100%;
    inset-inline: 0;
    height: 1.3rem;
    background: linear-gradient(transparent, var(--bg-menu));
    pointer-events: none;
  }

  .progress {
    height: 0.4rem;
    border-radius: 1rem;
    margin: 0 0.4rem 2rem;
    background: linear-gradient(to right, #777 60%, #444 60%);
  }

  .played {
    position: relative;
    width: 38%;
    height: 100%;
    background: var(--seek-color);
    border-radius: inherit;
  }

  .played::after {
    content: '';
    position: absolute;
    right: 0;
    top: 50%;
    transform: translate(50%, -50%);
    width: 1.2rem;
    height: 1.2rem;
    background: inherit;
    border-radius: 50%;
  }

  .zones {
    display: grid;
    grid-template-columns: minmax(0, 1fr) clamp(9rem, var(--center-width), 48%) minmax(0, 1fr);
    gap: 0.8rem;
  }

  .zone {
    position: relative;
    min-width: 0;
    min-height: 5.2rem;
    padding: 0.8rem 0.5rem 0.4rem;
    display: flex;
    align-items: center;
    align-content: center;
    flex-wrap: wrap;
    gap: 0.2rem;
    border-radius: 0.8rem;
    border: 1px dashed #636363;
  }

  [data-toolbar-zone='center'], .zone[data-empty] { justify-content: center; }
  [data-toolbar-zone='right']:not([data-empty]) { justify-content: flex-end; }

  .zone-title {
    position: absolute;
    top: 0;
    left: 50%;
    transform: translate(-50%, -50%);
    padding: 0 0.6rem;
    background: #141414;
    color: #bbb;
    font-size: 1.2rem;
    line-height: 1.4rem;
  }

  .zone[data-drop] {
    border-color: #70bbff;
    background: rgba(62, 166, 255, 0.12);
  }

  .zone[data-drop] .zone-title, .zone[data-drop] .empty-icon { color: #9ed1ff; }
  .empty-icon { color: #aaa; }
  .player button:focus-visible { outline-color: #70bbff; }
  .player button:enabled:hover, .item[aria-expanded='true'] { background: #3f3f3f; }

  .item {
    flex: none;
    position: relative;
    height: 3.6rem;
    min-width: 3.6rem;
    padding: 0 0.6rem;
    font-size: 1.2rem;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .item[data-placed-control='play'] svg { fill: currentColor; }
  .item[data-placed-control='spacer'] { flex-grow: 1; color: #bbb; }
  .divider { width: 1px; height: 2.2rem; background: #bbb; }
  [data-lifted] > * { opacity: 0.35; }

  .item[data-edge]::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    width: 0.3rem;
    border-radius: 1rem;
    background: #70bbff;
  }

  .item[data-edge='before']::after { left: -0.25rem; }
  .item[data-edge='after']::after { right: -0.25rem; }

  .placement {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin: -0.6rem 0 1.6rem;
    font-size: 1.3rem;
  }

  .placement strong {
    margin-right: 0.8rem;
    font-weight: 500;
  }

  .placement button {
    min-width: 3.6rem;
    min-height: 3.6rem;
    padding: 0 0.9rem;
    background: #292929;
  }

  .placement button:disabled { color: #999; cursor: default; }
  .placement button[aria-pressed='true'] { color: #9ed1ff; background: #20354a; }
  .placement .remove { color: #ffaca8; }

  .ghost {
    position: absolute;
    z-index: 2;
    transform: translate(-50%, -50%);
    pointer-events: none;
    display: grid;
    place-items: center;
    width: 4.4rem;
    height: 4.4rem;
    border-radius: 0.9rem;
    color: var(--text-primary);
    background: var(--bg-menu);
    border: 1px solid var(--accent);
    box-shadow: var(--shadow-menu);
  }

  .ghost[data-remove] { border-color: var(--danger); color: var(--danger); }
  &[data-dragging], &[data-dragging] * { cursor: grabbing; }

  .announce {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  @media (min-width: 1000px) {
    .palette { padding: 0.4rem; row-gap: 0.4rem; }
    .tile { gap: 0.5rem; padding-block: 0.6rem 0.3rem; }
  }

  @media (min-width: 1000px) and (max-height: 800px) {
    .tile { gap: 0.4rem; padding-block: 0.5rem 0.2rem; font-size: 1.25rem; line-height: 1.5rem; }
    .symbol { width: 3.8rem; height: 3.8rem; }
    .player { padding-block: 1.2rem 0.8rem; }
    .progress { margin-bottom: 1.6rem; }
  }

  @container (min-width: 72rem) and (max-width: 86rem) {
    .item { min-width: 3.2rem; padding-inline: 0.4rem; }
    .zone { gap: 0.1rem; }
  }

  @container (max-width: 72rem) {
    .palette { grid-template-columns: repeat(6, minmax(0, 1fr)); }
  }

  @container (max-width: 58rem) {
    .palette { grid-template-columns: repeat(5, minmax(0, 1fr)); }
    .player { padding: 1.4rem 0.8rem 0.8rem; }
    .zones { grid-template-columns: minmax(0, 1fr); gap: 0.5rem; }
    .progress { margin-bottom: 1.2rem; }
    .tile { scroll-margin-bottom: 25rem; }
    .zone { min-height: 4.2rem; padding: 0.2rem 0.4rem 0.2rem 5.2rem; }
    .zone-title { left: 0; transform: translateY(-50%); top: 50%; background: none; }
    .placement strong { width: 100%; margin: 0; text-align: center; }
  }

  @container (max-width: 44rem) {
    .palette { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  }

  @container (max-width: 34rem) {
    .palette { grid-template-columns: repeat(3, minmax(0, 1fr)); padding: 0.2rem; }
    .tile { font-size: 1.2rem; }
    .item { min-width: 3.1rem; padding-inline: 0.3rem; }
    .zone { gap: 0.1rem; padding-left: 4.6rem; }
    .placement button { padding: 0 0.6rem; }
  }

  @media (max-height: 590px) {
    .player { position: relative; }
    .tile { scroll-margin-bottom: 0; }
  }
`

type Control = { id: PlayerBarControlId, bar: boolean }
type Drop = ToolbarDrop | 'remove' | undefined
type Drag = Control & { x: number, y: number, drop: Drop }
type Press = Control & { pointer: number, x: number, y: number, moved: boolean, scroller?: HTMLElement }

const visible = (layout: PlayerBarLayout, side: PlayerBarSide) =>
  (layout[side] ?? []).filter(id => isBarControlVisible(layout, id))

const scrollParent = (control: HTMLElement) => {
  for (let node = control.parentElement; node; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY)) return node
  }
}

const dropAt = (root: HTMLElement, x: number, y: number, bar: boolean): Drop => {
  const hit = document.elementFromPoint(x, y)
  if (!hit || !root.contains(hit)) return
  if (bar && hit.closest('[data-control-palette]')) return 'remove'
  return toolbarDropAt(hit, x, y)
}

const BarSymbol = ({ id }: { id: PlayerBarControlId }) => {
  if (id === 'time') return <span>1:23 / 3:38</span>
  if (id === 'title') return <span>Video title</span>
  if (id === 'divider') return <span className='divider' />
  const Icon = CONTROL_ICONS[id]
  return <Icon size={20} strokeWidth={1.8} aria-hidden='true' />
}

/** Edits the supplied draft only. A cancelled drag never calls onChange. */
export const PlayerToolbarCanvas = ({ layout, onChange, menuDrop }: {
  menuDrop?: ToolbarDrop
  layout: PlayerBarLayout
  onChange: (next: PlayerBarLayout) => void
}) => {
  const root = useRef<HTMLDivElement>(null)
  const pressed = useRef<Press | null>(null)
  const scrollFrame = useRef(0)
  const suppressClick = useRef(false)
  const focusAfter = useRef<(Control & { previousLayout?: PlayerBarLayout }) | null>(null)
  const [drag, setDrag] = useState<Drag>()
  const [selected, setSelected] = useState<Control>()
  const [announcement, setAnnouncement] = useState('')

  const dismiss = () => {
    if (selected) focusAfter.current = selected
    setSelected(undefined)
  }

  useLayoutEffect(() => {
    const container = root.current
    if (!container) return
    if (selected) {
      container.querySelector<HTMLButtonElement>('.placement button:enabled')?.focus()
    } else if (focusAfter.current && focusAfter.current.previousLayout !== layout) {
      const { id, bar } = focusAfter.current
      focusAfter.current = null
      container.querySelector<HTMLButtonElement>(`[data-${bar ? 'placed' : 'palette'}-control="${id}"]`)?.focus()
    }
  }, [selected, layout])

  const cancelDrag = () => {
    cancelAnimationFrame(scrollFrame.current)
    pressed.current = null
    setDrag(undefined)
  }

  useLayoutEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || (!pressed.current && !selected)) return
      event.preventDefault()
      event.stopPropagation()
      if (pressed.current) {
        suppressClick.current = true
        cancelDrag()
      } else {
        dismiss()
      }
    }
    const outside = (event: Event) => {
      if (!selected || !root.current) return
      // Clicking a button can move focus to its owning dialog between
      // pointerdown and click. Keep the action mounted through that transfer.
      if (event.type === 'focusin' && event.target === root.current.closest('dialog')) return
      if (!root.current.contains(event.target as Node)) setSelected(undefined)
    }
    window.addEventListener('blur', cancelDrag)
    window.addEventListener('keydown', escape, true)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    return () => {
      cancelAnimationFrame(scrollFrame.current)
      window.removeEventListener('blur', cancelDrag)
      window.removeEventListener('keydown', escape, true)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
    }
  }, [selected])

  const apply = (id: PlayerBarControlId, next: PlayerBarLayout) => {
    const bar = isBarControlVisible(next, id)
    const side = bar ? playerBarSideOf(next, id) : undefined
    const label = PLAYER_BAR_CONTROL_META[id].label
    const group = side ? visible(next, side) : []
    setAnnouncement(side
      ? `${label}, ${side}, position ${group.indexOf(id) + 1} of ${group.length}.`
      : `${label} removed from the bar.`)
    // The placement menu can close before the parent renders the new toolbar.
    // Focus the control after the destination has mounted.
    focusAfter.current = { id, bar, previousLayout: layout }
    setSelected(undefined)
    onChange(next)
  }

  const begin = (event: TargetedPointerEvent<HTMLButtonElement>, id: PlayerBarControlId, bar: boolean) => {
    if (!event.isPrimary || event.button !== 0 || pressed.current) return
    suppressClick.current = false
    pressed.current = {
      id,
      bar,
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      moved: false,
      scroller: scrollParent(event.currentTarget),
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const move = (event: PointerEvent) => {
    const press = pressed.current
    const container = root.current
    if (!press || !container || press.pointer !== event.pointerId) return
    const { clientX: x, clientY: y } = event
    if (!press.moved && Math.hypot(x - press.x, y - press.y) < 5) return
    press.moved = true
    suppressClick.current = true
    const rect = container.getBoundingClientRect()
    setDrag({
      id: press.id,
      bar: press.bar,
      x: Math.max(22, Math.min(x - rect.left, rect.width - 22)),
      y: Math.max(22, Math.min(y - rect.top - (event.pointerType === 'touch' ? 32 : 0), rect.height - 22)),
      drop: dropAt(container, x, y, press.bar),
    })
    // A captured pointer cannot pan the dialog to a drop zone outside the viewport.
    cancelAnimationFrame(scrollFrame.current)
    const panel = press.scroller
    if (!panel) return
    const bounds = panel.getBoundingClientRect()
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return
    // Stop once the placement area is visible so a held drag cannot scroll past it.
    const step = y < bounds.top + 26 ? -8
      : y > bounds.bottom - 26 ? Math.min(8, Math.max(0, rect.bottom - bounds.bottom)) : 0
    if (step) {
      scrollFrame.current = requestAnimationFrame(() => {
        const before = panel.scrollTop
        panel.scrollTop += step
        if (panel.scrollTop !== before) move(event)
      })
    }
  }

  const finish = (event: PointerEvent) => {
    const press = pressed.current
    if (!press || press.pointer !== event.pointerId) return
    cancelDrag()
    if (!press.moved || !root.current) return
    const { id, bar } = press
    const drop = dropAt(root.current, event.clientX, event.clientY, bar)
    if (!drop) return
    if (drop === 'remove') {
      apply(id, toggleBarControlVisibility(layout, id))
      return
    }
    const current = visible(layout, drop.side).indexOf(id)
    if (current >= 0 && (drop.index === current || drop.index === current + 1)) return
    apply(id, moveVisibleBarControlToSide(layout, id, drop.side, drop.index))
  }

  const controlProps = (id: PlayerBarControlId, bar: boolean) => ({
    'aria-expanded': selected?.id === id && selected.bar === bar,
    'data-lifted': drag?.id === id && drag.bar === bar ? '' : undefined,
    onPointerDown: (event: TargetedPointerEvent<HTMLButtonElement>) => begin(event, id, bar),
    onClick: (event: TargetedMouseEvent<HTMLButtonElement>) => {
      if (event.detail && suppressClick.current) return
      if (selected?.id === id && selected.bar === bar) dismiss()
      else setSelected({ id, bar })
    },
  })

  const savedSide = selected && playerBarSideOf(layout, selected.id)
  const selectedSide = selected && isBarControlVisible(layout, selected.id) ? savedSide : undefined
  const selectedGroup = selectedSide ? visible(layout, selectedSide) : []
  const center = visible(layout, 'center')
  const centerWidth = center.reduce((width, id) => width + (id === 'time' || id === 'title' ? 8 : 3.8), 1.6)
  const Ghost = drag && CONTROL_ICONS[drag.id]

  return (
    <div
      ref={root}
      css={style}
      data-dragging={drag ? '' : undefined}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={cancelDrag}
      onLostPointerCapture={cancelDrag}
    >
      <div className='palette' role='group' aria-label='Player control palette' data-control-palette='' data-remove={drag?.drop === 'remove' ? '' : undefined}>
        {ids.map(id => {
          const Icon = CONTROL_ICONS[id]
          const { label } = PLAYER_BAR_CONTROL_META[id]
          const side = isBarControlVisible(layout, id) ? playerBarSideOf(layout, id) : undefined
          return (
            <button
              key={id}
              className='tile'
              type='button'
              data-palette-control={id}
              data-placed={side}
              aria-label={side ? `${label}, ${side} controls` : `${label}, available`}
              {...controlProps(id, false)}
            >
              <span className='symbol' aria-hidden='true'>
                <Icon size={22} strokeWidth={1.7} />
                {side ? <span className='tick'><Check size={12} strokeWidth={3} /></span> : null}
              </span>
              {label}
            </button>
          )
        })}
      </div>
      <div className='player'>
        {selected && (
          <div role='group' aria-label={`${PLAYER_BAR_CONTROL_META[selected.id].label} placement`} className='placement'>
            <strong>{PLAYER_BAR_CONTROL_META[selected.id].label}</strong>
            {sides.map(side => (
              <button
                key={side}
                type='button'
                aria-label={`${selectedSide ? 'Move' : 'Add'} to ${side}`}
                aria-pressed={side === selectedSide}
                disabled={side === selectedSide}
                onClick={() => apply(selected.id, savedSide === side
                  ? toggleBarControlVisibility(layout, selected.id)
                  : moveVisibleBarControlToSide(layout, selected.id, side))}
              >
                {labels[side]}
              </button>
            ))}
            {selectedSide && (
              <>
                <button
                  type='button'
                  aria-label='Move earlier'
                  title='Move earlier'
                  disabled={selectedGroup[0] === selected.id}
                  onClick={() => apply(selected.id, moveVisibleBarControlByStep(layout, selected.id, -1))}
                >
                  <ArrowLeft size={17} />
                </button>
                <button
                  type='button'
                  aria-label='Move later'
                  title='Move later'
                  disabled={selectedGroup.at(-1) === selected.id}
                  onClick={() => apply(selected.id, moveVisibleBarControlByStep(layout, selected.id, 1))}
                >
                  <ArrowRight size={17} />
                </button>
                <button
                  type='button'
                  className='remove'
                  aria-label='Remove from bar'
                  title='Remove from bar'
                  onClick={() => apply(selected.id, toggleBarControlVisibility(layout, selected.id))}
                >
                  <Trash2 size={17} />
                </button>
              </>
            )}
            <button type='button' aria-label='Close placement controls' title='Close' onClick={dismiss}><X size={17} /></button>
          </div>
        )}
        <div className='progress' aria-hidden='true'><div className='played' /></div>
        <div className='zones' style={{ '--center-width': `${centerWidth}rem` }}>
          {sides.map(side => {
            const controls = visible(layout, side)
            const drop = drag?.drop ?? menuDrop
            const marker = drop && drop !== 'remove' && drop.side === side ? drop : undefined
            return (
              <div
                key={side}
                className='zone'
                role='group'
                aria-label={`${labels[side]} controls`}
                data-toolbar-zone={side}
                data-empty={!controls.length ? '' : undefined}
                data-drop={marker?.index}
              >
                <span className='zone-title' aria-hidden='true'>{labels[side]}</span>
                {!controls.length && <Plus className='empty-icon' size={19} aria-hidden='true' />}
                {controls.map((id, index) => (
                  <button
                    key={id}
                    type='button'
                    title={PLAYER_BAR_CONTROL_META[id].label}
                    aria-label={PLAYER_BAR_CONTROL_META[id].label}
                    className='item'
                    data-placed-control={id}
                    data-edge={marker?.index === index + (marker?.edge === 'after' ? 1 : 0) ? marker.edge : undefined}
                    {...controlProps(id, true)}
                  >
                    <BarSymbol id={id} />
                  </button>
                ))}
              </div>
            )
          })}
        </div>
      </div>
      {drag && Ghost && (
        <span className='ghost' aria-hidden='true' data-remove={drag.drop === 'remove' ? '' : undefined} style={{ left: drag.x, top: drag.y }}>
          {drag.drop === 'remove' ? <Trash2 size={21} /> : <Ghost size={23} />}
        </span>
      )}
      <span className='announce' role='status'>{announcement}</span>
    </div>
  )
}
