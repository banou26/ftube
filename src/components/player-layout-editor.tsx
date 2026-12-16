import type { TargetedEvent } from 'preact'
import type { PlayerBarLayout } from '../player/control-layout'
import type { PlayerProfileDraft } from '../player/control-profiles'

import { css, Global } from '@emotion/react'
import { Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import { createPortal } from 'preact/compat'
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'

import { cloneDefaultPlayerBarLayout, isPlayerBarLayoutDefault } from '../player/control-layout'
import {
  createPlayerProfile,
  DEFAULT_PLAYER_PROFILE_ID,
  deletePlayerProfile,
  MAX_PLAYER_PROFILE_NAME_LENGTH,
  playerProfileDraft,
  playerProfileNameError,
  renamePlayerProfile,
  switchPlayerProfile,
} from '../player/control-profiles'
import { PlayerToolbarCanvas } from './player-toolbar-canvas'
import { PlayerMenuCanvas, type MenuDetails, type MenuPatch } from './player-menu-canvas'

// The mobile gear sheet releases its inline lock after the editor mounts.
// Use an independent rule so that close never restores a stale sheet lock.
const lockScroll = css`
  html, body { overflow: hidden; }
`

const style = css`
  position: fixed;
  inset: var(--fkn-inset-top, 0px) 0 0;
  margin: auto;
  width: min(130rem, 100vw - 3.2rem);
  max-width: none;
  max-height: calc(100dvh - var(--fkn-inset-top, 0px) - 3.2rem);
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 1.8rem;
  background: var(--bg-menu);
  color: var(--text-primary);
  box-shadow: var(--shadow-menu);
  font: inherit;
  overflow: hidden;

  &[open] {
    display: flex;
    flex-direction: column;
  }

  &::backdrop { background: var(--bg-scrim); }

  .editor-header, .editor-actions, .profile-row {
    display: flex;
    align-items: center;
    gap: 0.8rem;
  }

  .editor-header, .editor-actions {
    padding: 1.6rem 2.4rem;
    flex: none;
  }

  .editor-header { padding-bottom: 0; }
  .editor-header h2 {
    margin: 0 auto 0 0;
    font-size: 2.1rem;
    line-height: 1.25;
    font-weight: 600;
    letter-spacing: -0.03rem;
  }

  .editor-body {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0 2.4rem;
  }

  .workbench {
    display: grid;
    grid-template-columns: minmax(0, 1fr) clamp(31rem, 27vw, 36rem);
    gap: 1.8rem;
    align-items: start;
    margin-top: 1.2rem;
  }

  .editor-btn.jump { display: none; }

  @media (max-width: 999px) {
    .workbench { grid-template-columns: minmax(0, 1fr); }
    .editor-btn.jump { display: inline-flex; }
  }

  .gesture-hint {
    margin: 0.4rem 0 1.6rem;
    font-size: 1.4rem;
    color: var(--text-secondary);
    line-height: 1.45;
  }

  .profile-row {
    flex-wrap: wrap;
    padding: 1.2rem 0;
    margin: 0 0 0.6rem;
    border-block: 1px solid var(--border-subtle);
    font-size: 1.4rem;
  }

  .profile-row label { font-weight: 500; margin-right: 0.4rem; }
  .profile-name, .profile-select {
    min-width: 0;
    height: 3.8rem;
    max-width: 100%;
    padding: 0 1rem;
    color: var(--text-primary);
    border: 1px solid var(--border-strong);
    border-radius: 0.8rem;
    background: var(--bg-input);
    font-size: 1.4rem;
    font-family: inherit;
    text-overflow: ellipsis;
  }

  .profile-name { flex: 1 1 18rem; }
  .profile-select { width: min(22rem, 48%); }
  .profile-row p { margin: 0 auto 0 0; overflow-wrap: anywhere; }
  .edit-error { color: var(--danger); margin: 0; font-size: 1.3rem; flex-basis: 100%; }

  .editor-actions {
    margin-top: 1.2rem;
    border-top: 1px solid var(--border-subtle);
    justify-content: flex-end;
  }

  .editor-btn {
    line-height: 1.3;
    font-family: inherit;
    font-size: 1.4rem;
    font-weight: 500;
    white-space: nowrap;
    color: var(--text-primary);
    border: 0;
    border-radius: 2rem;
    padding: 0 1.6rem;
    min-height: 3.8rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.7rem;
    cursor: pointer;
    background: transparent;
  }

  .editor-btn.icon { padding: 0; width: 3.8rem; }
  .editor-btn:hover { background: var(--bg-hover); }
  .editor-btn.secondary { background: var(--bg-chip); }
  .editor-btn.secondary:hover { background: var(--bg-chip-hover); }
  .editor-btn.reset { margin-right: auto; padding: 0 1rem; }
  .editor-btn.danger { color: var(--danger); }
  .editor-btn.save { background: var(--text-primary); color: var(--text-inverse); min-width: 7rem; }
  .editor-btn.save:enabled:hover { opacity: .87; }
  .editor-btn:disabled { opacity: .45; cursor: default; }
  .editor-btn:focus-visible, input:focus-visible, select:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  @media (min-width: 1000px) and (max-height: 760px) {
    .editor-header { padding-top: 0.8rem; }
    .profile-row { padding-block: 0.8rem; }
    .editor-actions { padding-block: 1rem; margin-top: 0.8rem; }
    .gesture-hint { margin-bottom: 0.8rem; }
  }

  @media (max-width: 600px) {
    width: calc(100vw - 1.6rem);
    max-height: calc(100dvh - var(--fkn-inset-top, 0px) - 1.6rem);
    .editor-header, .editor-body, .editor-actions { padding-inline: 1.2rem; }
    .editor-header { padding-top: 0.8rem; }
    .editor-header h2 { font-size: 1.8rem; }
    .editor-actions { gap: 0.4rem; padding-block: 0.9rem; }
    .profile-row { gap: 0.6rem; }
    .profile-row label { flex-basis: 100%; }
    .profile-row:has(.profile-select) label { flex-basis: auto; }
    .profile-select { flex: 1 1 52%; width: 0; }
    .profile-select + button { margin-right: auto; }
    .profile-name { flex-basis: 100%; font-size: 1.6rem; }
    .editor-btn { padding-inline: 1rem; font-size: 1.3rem; min-height: 4rem; }
    .editor-btn.save { min-width: 5.6rem; }
    .editor-btn.reset { padding-inline: 0.6rem; }
    .gesture-hint { font-size: 1.3rem; margin-bottom: 0.9rem; }
  }
`

type ProfileAction = 'new' | 'rename' | 'delete'

/** Edit a private copy of the toolbar, settings menu and profiles until the viewer saves. */
export const PlayerLayoutEditor = ({ settings, menuDetails, newProfile, focusMenu, onSave, onClose }: {
  settings: PlayerProfileDraft
  menuDetails: MenuDetails
  newProfile?: boolean
  focusMenu?: boolean
  onSave: (patch: PlayerProfileDraft) => void
  onClose: () => void
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const profileRef = useRef<HTMLSelectElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const backRef = useRef<HTMLButtonElement>(null)
  const [initial, setInitial] = useState(() => playerProfileDraft(settings))
  const [draft, setDraft] = useState(initial)
  const [action, setAction] = useState<ProfileAction | undefined>(newProfile ? 'new' : undefined)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [namingPage, setNamingPage] = useState(false)
  const { activeId, items } = draft.playerProfiles
  const current = items.find(item => item.id === activeId)!
  // A playing video updates frequently, even while the user is arranging
  // controls. Compare snapshots only when the underlying choices change.
  const original = useMemo(() => JSON.stringify(initial), [initial])
  const changed = useMemo(() => JSON.stringify(draft) !== original, [draft, original])
  const stale = useMemo(() => JSON.stringify(playerProfileDraft(settings)) !== original, [settings, original])

  useLayoutEffect(() => {
    const dialog = dialogRef.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])

  useLayoutEffect(() => {
    if (action === 'delete') backRef.current?.focus()
    else if (action) nameRef.current?.select()
    else if (focusMenu) {
      const menu = dialogRef.current?.querySelector<HTMLElement>('[data-menu-canvas]')
      menu?.scrollIntoView({ block: 'nearest' })
      menu?.querySelector<HTMLElement>('[data-menu-focus="new"]')?.focus({ preventScroll: true })
    }
    else profileRef.current?.focus({ preventScroll: true })
  }, [action, focusMenu])

  const edit = (mode?: ProfileAction) => {
    setError('')
    setName(mode === 'rename' ? current.name : '')
    setAction(mode)
  }

  const applyName = (event: Event) => {
    event.preventDefault()
    const reason = playerProfileNameError(draft, name, action === 'rename' ? activeId : undefined)
    if (reason) {
      setError(reason)
      nameRef.current?.focus()
      return
    }
    setDraft(action === 'rename' ? renamePlayerProfile(draft, activeId, name) : createPlayerProfile(draft, name))
    edit()
  }

  // A profile switched by another tab while this draft was open must not be overwritten on Save.
  const reload = () => {
    const latest = playerProfileDraft(settings)
    setInitial(latest)
    setDraft(latest)
    edit()
  }

  return createPortal(
    <dialog
      ref={dialogRef}
      css={style}
      role='dialog'
      aria-modal='true'
      onKeyDown={(event: KeyboardEvent) => event.stopPropagation()}
      onClick={(event: MouseEvent) => event.stopPropagation()}
      aria-labelledby='layout-editor-title'
      aria-describedby='layout-editor-hint'
      onCancel={(event: Event) => {
        event.preventDefault()
        if (action) edit()
        else onClose()
      }}
    >
      <Global styles={lockScroll} />
      <div className='editor-header'>
        <h2 id='layout-editor-title'>Customize player</h2>
        <button type='button' className='editor-btn icon' aria-label='Close' onClick={onClose}>
          <X aria-hidden='true' size={21} />
        </button>
      </div>
      <div className='editor-body'>
        <p className='gesture-hint' id='layout-editor-hint'>Drag controls onto the bar or settings into a menu page. Select an item for more options.</p>
        {stale ? (
          <div className='profile-row' role='alert'>
            <p>Player preferences changed elsewhere. Reload to edit the latest version.</p>
            <button type='button' className='editor-btn secondary' onClick={reload}>Reload</button>
          </div>
        ) : action === 'delete' ? (
          <div className='profile-row'>
            <p>Delete “{current.name}” and switch to Default?</p>
            <button ref={backRef} type='button' className='editor-btn secondary' onClick={() => edit()}>Back</button>
            <button type='button' className='editor-btn danger' onClick={() => {
              setDraft(deletePlayerProfile(draft, activeId))
              edit()
            }}>Delete</button>
          </div>
        ) : action ? (
          <form className='profile-row' onSubmit={applyName}>
            <label htmlFor='layout-editor-name'>{action === 'new' ? 'New profile' : 'Rename profile'}</label>
            <input
              ref={nameRef}
              id='layout-editor-name'
              className='profile-name'
              placeholder='Profile name'
              autoComplete='off'
              maxLength={MAX_PLAYER_PROFILE_NAME_LENGTH}
              aria-invalid={!!error}
              aria-describedby={error ? 'layout-name-error' : undefined}
              value={name}
              onInput={(event: TargetedEvent<HTMLInputElement>) => {
                setName(event.currentTarget.value)
                setError('')
              }}
            />
            <button type='submit' className='editor-btn secondary'>{action === 'new' ? 'Create' : 'Rename'}</button>
            <button type='button' className='editor-btn' onClick={() => edit()}>Back</button>
            {error && <span className='edit-error' id='layout-name-error' role='alert'>{error}</span>}
          </form>
        ) : (
          <div className='profile-row'>
            <label htmlFor='layout-editor-profile'>Player profile</label>
            <select
              ref={profileRef}
              className='profile-select'
              id='layout-editor-profile'
              value={activeId}
              onChange={(event: TargetedEvent<HTMLSelectElement>) => setDraft(switchPlayerProfile(draft, event.currentTarget.value))}
            >
              {items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <button type='button' className='editor-btn secondary' onClick={() => edit('new')}>
              <Plus size={16} aria-hidden='true' /> New profile
            </button>
            {activeId !== DEFAULT_PLAYER_PROFILE_ID && (
              <>
                <button type='button' className='editor-btn icon' aria-label='Rename profile' title='Rename profile' onClick={() => edit('rename')}>
                  <Pencil size={16} aria-hidden='true' />
                </button>
                <button type='button' className='editor-btn icon danger' aria-label='Delete profile' title='Delete profile' onClick={() => edit('delete')}>
                  <Trash2 size={16} aria-hidden='true' />
                </button>
              </>
            )}
            <button type='button' className='editor-btn secondary jump' onClick={() => {
              dialogRef.current?.querySelector<HTMLElement>('[data-menu-canvas]')?.scrollIntoView({ block: 'start' })
            }}>Settings menu ↓</button>
          </div>
        )}
        <div key={activeId} className='workbench' inert={stale || !!action}>
          <PlayerToolbarCanvas
            layout={draft.playerBarLayout}
            onChange={(playerBarLayout: PlayerBarLayout) => setDraft(previous => ({ ...previous, playerBarLayout }))}
          />
          <PlayerMenuCanvas
            draft={draft}
            details={menuDetails}
            onNaming={setNamingPage}
            onChange={(patch: MenuPatch) => setDraft(previous => ({ ...previous, ...patch }))}
          />
        </div>
      </div>
      <div className='editor-actions'>
        <button
          type='button'
          className='editor-btn reset'
          disabled={isPlayerBarLayoutDefault(draft.playerBarLayout) || !!action || stale}
          onClick={() => setDraft({ ...draft, playerBarLayout: cloneDefaultPlayerBarLayout() })}
        >
          <RotateCcw size={15} aria-hidden='true' /> Reset bar
        </button>
        <button type='button' className='editor-btn' onClick={onClose}>Cancel</button>
        <button type='button' className='editor-btn save' disabled={!changed || !!action || namingPage || stale} onClick={() => onSave(draft)}>Save</button>
      </div>
    </dialog>,
    document.body,
  )
}
