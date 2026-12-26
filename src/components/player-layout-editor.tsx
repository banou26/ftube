import type { TargetedEvent } from 'preact'
import type { ToolbarDrop } from './player-toolbar-drop'
import type { PlayerBarLayout } from '../player/control-layout'
import type { PlayerCustomization, PlayerProfileDraft } from '../player/control-profiles'

import { css, Global } from '@emotion/react'
import { Maximize, PanelBottom, Pencil, Plus, RotateCcw, Settings, Trash2, X } from 'lucide-react'
import { createPortal } from 'preact/compat'
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'

import { useMediaQuery } from '../app'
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
import { PlayerActionCanvas } from './player-action-canvas'
import { PlayerToolbarCanvas } from './player-toolbar-canvas'
import { PlayerMenuCanvas, type MenuDetails } from './player-menu-canvas'
import { SeekBarColor } from './seek-bar-color'
import { useBackCloses } from './ui/back-closes'

// The mobile gear sheet releases its inline lock after the editor mounts.
// Use an independent rule so that close never restores a stale sheet lock.
const lockScroll = css`
  html, body { overflow: hidden; }
`

const style = css`
  position: fixed;
  inset: var(--fkn-inset-top, 0px) 0 0;
  margin: auto;
  width: min(130rem, 100vw - 3.2rem - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px));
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

  .workbench > section {
    padding-left: 1.8rem;
    border-inline-start: 1px solid var(--border-subtle);
  }

  .editor-views {
    margin-left: auto;
    display: flex;
    padding: 0.3rem;
    background: var(--bg-chip);
    border-radius: 2.4rem;
  }

  @media (max-width: 999px) {
    height: min(96rem, 100dvh);
    .editor-body { flex: 1; }
    .workbench { grid-template-columns: minmax(0, 1fr); }
    .workbench > section { padding: 0; border: none; }
    .editor-views { margin: 1rem 2.4rem; flex: none; }
    .editor-views .editor-btn { flex: 1; }
    .profile-row { padding-block: 0.8rem; }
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

  .editor-views .editor-btn { font-size: 1.3rem; min-height: 3.4rem; padding-inline: 1.4rem; }
  .editor-views .editor-btn[aria-pressed='true'] { background: var(--text-primary); color: var(--text-inverse); }
  .editor-views .editor-btn:not([aria-pressed='true']):hover { background: var(--bg-chip-hover); }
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
    .profile-row { gap: 0.4rem; }
    .editor-views { margin: 0.8rem 1.2rem; }
    .editor-views .editor-btn { flex: 1 1 auto; padding-inline: 0.6rem; min-height: 3.8rem; }
    .profile-row label { flex-basis: 100%; }
    .profile-row label[for=layout-editor-profile] { position: absolute; clip-path: inset(50%); }
    .profile-select { flex: 1 1 8rem; width: 0; }
    .profile-select + button { padding-inline: 0.6rem; }
    .profile-name { flex-basis: 100%; }
    .editor-btn { padding-inline: 1rem; font-size: 1.3rem; min-height: 4rem; }
    .editor-btn.save { min-width: 5.6rem; }
    .editor-btn.reset { padding-inline: 0.6rem; }
  }

  @media (max-width: 375px) {
    .editor-views svg { display: none; }
  }
`

type ProfileAction = 'new' | 'rename' | 'delete'

/** Keep the toolbar, menu pages and fullscreen actions in the same private profile draft until Save. */
export const PlayerLayoutEditor = ({ settings, menuDetails, newProfile, onSave, onClose }: {
  settings: PlayerProfileDraft
  menuDetails: MenuDetails
  newProfile?: boolean
  onSave: (patch: PlayerProfileDraft) => void
  onClose: () => void
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const profileRef = useRef<HTMLSelectElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const backRef = useRef<HTMLButtonElement>(null)
  const [initial, setInitial] = useState(() => playerProfileDraft(settings))
  const [draft, setDraft] = useState(initial)
  const compact = useMediaQuery('(max-width: 999px)')
  const [view, setView] = useState<'bar' | 'menu' | 'actions'>('bar')
  const showBar = !compact || view === 'bar'
  const showMenu = view === 'menu' || (!compact && view === 'bar')
  const [menuDrop, setMenuDrop] = useState<ToolbarDrop>()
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
    else profileRef.current?.focus({ preventScroll: true })
  }, [action])

  const edit = (mode?: ProfileAction) => {
    setError('')
    setName(mode === 'rename' ? current.name : '')
    setAction(mode)
  }

  const goBack = () => {
    if (action) edit()
    else onClose()
  }
  useBackCloses(action ? 2 : 1, goBack)

  const applyLayout = (patch: Partial<PlayerCustomization>) => setDraft(previous => ({ ...previous, ...patch }))

  const selectPanel = (next: typeof view) => {
    setView(next)
    const body = dialogRef.current?.querySelector('.editor-body')
    if (body) body.scrollTop = 0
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

  const views = (
    <div className='editor-views' role='group' aria-label='Player layout sections' inert={stale || !!action}>
      {compact && (
        <button type='button' className='editor-btn' aria-pressed={showBar} disabled={namingPage} onClick={() => selectPanel('bar')}>
          <PanelBottom size={16} aria-hidden='true' /> Toolbar
        </button>
      )}
      <button type='button' className='editor-btn' aria-pressed={showMenu} aria-label='Settings menu' onClick={() => selectPanel('menu')}>
        <Settings size={16} aria-hidden='true' />{compact ? 'Menu' : 'Settings menu'}
      </button>
      <button type='button' className='editor-btn' aria-pressed={view === 'actions'} aria-label='Fullscreen actions'
        disabled={namingPage} onClick={() => selectPanel('actions')}>
        <Maximize size={16} aria-hidden='true' />{compact ? 'Actions' : 'Fullscreen actions'}
      </button>
    </div>
  )

  return createPortal(
    <dialog
      ref={dialogRef}
      css={style}
      role='dialog'
      aria-modal='true'
      onKeyDown={(event: KeyboardEvent) => event.stopPropagation()}
      onClick={(event: MouseEvent) => event.stopPropagation()}
      aria-labelledby='layout-editor-title'
      aria-describedby={compact ? undefined : 'layout-editor-hint'}
      onCancel={(event: Event) => {
        event.preventDefault()
        goBack()
      }}
    >
      <Global styles={lockScroll} />
      <div className='editor-header'>
        <h2 id='layout-editor-title'>Customize player</h2>
        <button type='button' className='editor-btn icon' aria-label='Close' onClick={onClose}>
          <X aria-hidden='true' size={21} />
        </button>
      </div>
      {compact && views}
      <div className='editor-body'>
        {!compact && (
          <p className='gesture-hint' id='layout-editor-hint'>
            {view === 'actions' ? 'Drag actions to reorder them, or use the arrows.'
              : 'Drag a control or menu item onto the bar, or select it to choose a position.'}
          </p>
        )}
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
            {!compact && views}
          </div>
        )}
        <div key={activeId} className='workbench' inert={stale || !!action}
          style={{ '--seek-color': draft.seekBarColor ?? 'var(--automatic-seek-color)' }}>
          {showBar && (
            <div>
              <SeekBarColor editor value={draft.seekBarColor} onChange={(seekBarColor?: string) => applyLayout({ seekBarColor })} />
              <PlayerToolbarCanvas
                layout={draft.playerBarLayout}
                menuDrop={menuDrop}
                onChange={(playerBarLayout: PlayerBarLayout) => applyLayout({ playerBarLayout })}
              />
            </div>
          )}
          {view === 'actions' && (
            <PlayerActionCanvas draft={draft} onChange={applyLayout} />
          )}
          {showMenu && (
            <PlayerMenuCanvas
              draft={draft}
              details={menuDetails}
              onNaming={setNamingPage}
              onBarDrag={setMenuDrop}
              onChange={applyLayout}
            />
          )}
        </div>
      </div>
      <div className='editor-actions'>
        {showBar && (
          <button
            type='button'
            className='editor-btn reset'
            disabled={(isPlayerBarLayoutDefault(draft.playerBarLayout) && !draft.seekBarColor) || !!action || stale}
            onClick={() => applyLayout({ playerBarLayout: cloneDefaultPlayerBarLayout(), seekBarColor: undefined })}
          >
            <RotateCcw size={15} aria-hidden='true' /> Reset bar
          </button>
        )}
        <button type='button' className='editor-btn' onClick={onClose}>Cancel</button>
        <button type='button' className='editor-btn save' disabled={!changed || !!action || namingPage || stale} onClick={() => onSave(draft)}>Save</button>
      </div>
    </dialog>,
    document.body,
  )
}
