import type { TargetedPointerEvent } from 'preact'
import type { FullscreenAction as Action } from '../player/action-layout'
import type { PlayerCustomization } from '../player/control-profiles'

import { css } from '@emotion/react'
import { ArrowDown, ArrowUp, EyeOff, GripVertical, Plus, RotateCcw } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'

import { coerceActionLayout, FULLSCREEN_ACTIONS, moveAction, toggleActionRow, visibleActions } from '../player/action-layout'
import { Comments, Dislike, Like, Playlists, Save, Share } from './symbols'

const icons = { like: Like, dislike: Dislike, suggestions: Playlists, comments: Comments, share: Share, save: Save }
const labels = {
  like: 'Like', dislike: 'Dislike', suggestions: 'Chat and suggestions', comments: 'Comments', share: 'Share', save: 'Save',
}

type ActionSettings = Pick<PlayerCustomization, 'fullscreenActionLayout' | 'showFullscreenActions'>

const strip = css`
  display: inline-flex;
  align-items: center;
  justify-content: space-evenly;
  padding: 0.4rem;
  max-width: 100%;
  border-radius: 2.8rem;
  color: #fff;
  background: #0006;
  span { width: 4.4rem; min-width: 0; height: 3.2rem; display: grid; place-items: center; }
`

/** Non-interactive sample above the timeline, including actions that need a particular video. */
export const ActionPreview = ({ settings }: { settings: ActionSettings }) => {
  const visible = visibleActions(settings.fullscreenActionLayout)
  if (!settings.showFullscreenActions || !visible.length) return null
  return (
    <span css={strip} data-preview-actions='' aria-hidden='true'>
      {visible.map(id => {
        const Icon = icons[id]
        return <span key={id} data-preview-action={id}><Icon size={20} /></span>
      })}
    </span>
  )
}

const style = css`
  position: relative;
  min-width: 0;
  font-size: 1.35rem;
  user-select: none;
  -webkit-user-select: none;
  .action-heading, .action-item, .action-grip, .restore-actions, label, button {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .action-heading { justify-content: space-between; margin-bottom: 0.8rem; }
  label { font-weight: 500; font-size: 1.5rem; cursor: pointer; gap: 1rem; }
  input { margin: 0; width: 1.7rem; height: 1.7rem; accent-color: var(--accent); }
  button {
    background: transparent;
    color: inherit;
    cursor: pointer;
    border: none;
    border-radius: 50%;
    min-width: 3.4rem;
    min-height: 3.4rem;
    padding: 0;
    justify-content: center;
    font: inherit;
  }
  button:disabled { opacity: 0.32; cursor: default; }
  button:enabled:hover { background: var(--bg-chip-hover); }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent-focus); outline-offset: -2px; }
  .sample {
    background: #303030;
    color-scheme: dark;
    padding: 1rem 1.2rem;
    border-radius: 1.2rem;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
  }
  .sample::after {
    content: '';
    width: 100%;
    margin-top: 1rem;
    height: 0.4rem;
    background: linear-gradient(to right, var(--seek-color) 38%, #999 38%, #999 60%, #666 60%);
    border-radius: 0.4rem;
  }
  .actions-list { margin-block: 0.8rem; }
  .action-item { min-height: 4.7rem; gap: 0; }
  .action-item[data-dragging] { opacity: 0.5; }
  .action-item[data-edge='before'] { box-shadow: inset 0 2px var(--accent); }
  .action-item[data-edge='after'] { box-shadow: inset 0 -2px var(--accent); }
  .action-grip {
    flex: 1;
    cursor: grab;
    touch-action: none;
    padding-block: 0.8rem;
    gap: 0.9rem;
  }
  .action-grip svg { flex: none; }
  .action-grip svg:first-of-type { color: var(--text-secondary); }
  .restore-actions { flex-wrap: wrap; border-top: 1px solid var(--border-subtle); padding-top: 1rem; }
  .restore-actions button { padding: 0.4rem 1rem; background: var(--bg-chip); border-radius: 2rem; }
  .announce { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  @media (max-width: 999px) {
    button { min-width: 4rem; min-height: 4rem; }
    .action-item { min-height: 5rem; }
  }
  @media (max-width: 999px) and (max-height: 720px) {
    .action-heading { margin-bottom: 0.4rem; }
    .sample { padding: 0.6rem 0.8rem; }
    .sample::after { margin-top: 0.6rem; }
    .actions-list { margin-block: 0.4rem 0; }
    .action-item { min-height: 4.2rem; }
    .action-grip { padding-block: 0.4rem; }
  }
`

type Drag = { id: Action, pointer: number, index: number }

/** Reorders the floating buttons without editing the main bar or opening any video action. */
export const PlayerActionCanvas = ({ draft, onChange }: {
  draft: ActionSettings
  onChange: (patch: ActionSettings) => void
}) => {
  const root = useRef<HTMLElement>(null)
  const focus = useRef<{ id: Action, direction?: string } | undefined>(undefined)
  const [drag, setDrag] = useState<Drag>()
  const [announcement, announce] = useState('')
  const { fullscreenActionLayout: layout, showFullscreenActions: enabled } = draft
  const visible = visibleActions(layout)
  const standard = enabled && FULLSCREEN_ACTIONS.every((id, i) => visible[i] === id)

  useLayoutEffect(() => {
    if (!focus.current) return
    const { id, direction } = focus.current
    focus.current = undefined
    const row = root.current?.querySelector(`[data-action-row="${id}"]`)
    const arrow = direction && row?.querySelector<HTMLButtonElement>(`[data-move="${direction}"]:enabled`)
    const toggle = root.current?.querySelector<HTMLButtonElement>(`[data-toggle-action="${id}"]`)
    // Repeated Enter presses must not hide the item after it reaches an edge.
    const target = direction ? arrow || row?.querySelector<HTMLButtonElement>('[data-move]:enabled') : toggle
    target?.focus()
  }, [layout])

  useLayoutEffect(() => {
    if (!drag) return
    const cancel = () => setDrag(undefined)
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      cancel()
    }
    window.addEventListener('keydown', escape, true)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', cancel)
    }
  }, [drag?.pointer])

  const move = (id: Action, index: number) => {
    const next = moveAction(layout, id, index)
    if (next === layout) return
    const active = root.current?.ownerDocument.activeElement
    focus.current = { id, direction: active?.getAttribute('data-move') ?? undefined }
    onChange({ showFullscreenActions: enabled, fullscreenActionLayout: next })
    announce(`${labels[id]}, position ${index + 1} of ${visible.length}.`)
  }
  const toggle = (id: Action, show: boolean) => {
    const hidden = show ? layout.hidden.filter(item => item !== id) : [...layout.hidden, id]
    focus.current = { id }
    onChange({ showFullscreenActions: hidden.length < FULLSCREEN_ACTIONS.length, fullscreenActionLayout: { ...layout, hidden } })
    announce(`${labels[id]} ${show ? 'shown' : 'hidden'}.`)
  }
  const target = ({ clientX: x, clientY: y }: PointerEvent) => {
    const item = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-action-row]')
    return item && root.current?.contains(item) ? visible.indexOf(item.dataset.actionRow as Action) : -1
  }

  return (
    <section css={style} ref={root} data-action-canvas='' role='group' aria-label='Fullscreen actions'>
      <div className='action-heading'>
        <label>
          <input type='checkbox' checked={enabled} onChange={() => onChange(toggleActionRow(layout, enabled))} />
          Show actions
        </label>
        <button type='button' title='Reset actions' aria-label='Reset actions' disabled={standard}
          onClick={() => onChange({ showFullscreenActions: true, fullscreenActionLayout: coerceActionLayout() })}>
          <RotateCcw size={16} aria-hidden='true' />
        </button>
      </div>
      {enabled && <div className='sample'><ActionPreview settings={draft} /></div>}
      <div className='actions-list' inert={!enabled && visible.length > 0} style={{ opacity: enabled ? 1 : 0.5 }}>
        {visible.map((id, index) => {
          const Icon = icons[id]
          const name = labels[id]
          const edge = drag && drag.index === index && drag.id !== id
            ? visible.indexOf(drag.id) < index ? 'after' : 'before' : undefined
          return (
            <div key={id} className='action-item' data-action-row={id} data-dragging={drag?.id === id ? '' : undefined} data-edge={edge}
              onKeyDown={(event: KeyboardEvent) => {
                if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
                event.preventDefault()
                move(id, index + (event.key === 'ArrowUp' ? -1 : 1))
              }}>
              <span className='action-grip'
                onPointerDown={(event: TargetedPointerEvent<HTMLSpanElement>) => {
                  if (!event.isPrimary || event.button !== 0 || drag) return
                  event.currentTarget.setPointerCapture(event.pointerId)
                  setDrag({ id, pointer: event.pointerId, index })
                }}
                onPointerMove={(event: PointerEvent) => {
                  if (drag?.pointer === event.pointerId) setDrag({ ...drag, index: target(event) })
                }}
                onPointerUp={(event: PointerEvent) => {
                  if (drag?.pointer !== event.pointerId) return
                  setDrag(undefined)
                  move(id, target(event))
                }}
                onLostPointerCapture={() => setDrag(undefined)}
                onPointerCancel={() => setDrag(undefined)}>
                <GripVertical size={16} aria-hidden='true' /><Icon size={19} />{name}
              </span>
              <button type='button' aria-label={`Move ${name} earlier`} title='Move earlier' data-move='earlier' disabled={!index} onClick={() => move(id, index - 1)}>
                <ArrowUp size={16} aria-hidden='true' />
              </button>
              <button type='button' aria-label={`Move ${name} later`} title='Move later' data-move='later' disabled={index === visible.length - 1} onClick={() => move(id, index + 1)}>
                <ArrowDown size={16} aria-hidden='true' />
              </button>
              <button type='button' aria-label={`Hide ${name}`} title={`Hide ${name}`} data-toggle-action={id} onClick={() => toggle(id, false)}>
                <EyeOff size={16} aria-hidden='true' />
              </button>
            </div>
          )
        })}
      </div>
      {layout.hidden.length > 0 && (
        <div className='restore-actions'>
          {layout.hidden.map(id => (
            <button key={id} type='button' aria-label={`Show ${labels[id]}`} data-toggle-action={id} onClick={() => toggle(id, true)}>
              <Plus size={15} aria-hidden='true' />{labels[id]}
            </button>
          ))}
        </div>
      )}
      <span role='status' className='announce'>{announcement}</span>
    </section>
  )
}
