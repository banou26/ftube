import type { TargetedEvent } from 'preact'
import type { PlayerSettingsMenuItemId as Item } from '../player/control-layout'
import type { PlayerCustomization } from '../player/control-profiles'
import type { ToolbarDrop } from './player-toolbar-drop'
import type { MenuDestination, MenuLayout, MenuPageId, MenuRow, MenuRowId } from '../player/menu-layout'

import { css } from '@emotion/react'
import { ArrowDown, ArrowLeft, ArrowUp, ChevronRight, EyeOff, GripVertical, Pencil, Plus, RotateCcw, Settings, SlidersHorizontal, Trash2, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'

import {
  barControlForSetting, cloneDefaultPlayerMenuHidden, DEFAULT_PLAYER_MENU_ORDER, isBarControlVisible, isPlayerMenuHiddenDefault,
  moveVisibleBarControlToSide, toggleBarControlVisibility,
} from '../player/control-layout'
import {
  cleanPageName, isMenuPageId, MENU_PAGE_NAME_LIMIT, menuItemOrder, menuPages, menuRowId,
  moveMenuRow, pageNameError, playerMenuLayout, removeMenuPage, visiblePlayerMenu,
} from '../player/menu-layout'
import { MENU_ICONS, MENU_LABELS } from './player-control-icons'
import { useMenuDrag, type MenuDrop } from './player-menu-drag'

const style = css`
  position: relative;
  min-width: 0;
  padding-left: 1.8rem;
  border-inline-start: 1px solid var(--border-subtle);
  font-size: 1.35rem;
  user-select: none;
  -webkit-user-select: none;

  .gear-heading, .page-title, .row, .menu-name, .arrange, .hidden-items, form {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
  }

  .gear-heading { margin-bottom: 0.8rem; }
  .gear-heading strong { margin-right: auto; font-size: 1.5rem; }
  .grow { min-width: 0; flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  svg { flex: none; }
  button, select, input { font: inherit; min-width: 0; color: inherit; }
  button {
    cursor: pointer;
    border: 0;
    background: none;
    border-radius: 0.8rem;
    padding: 0.6rem;
    min-width: 3.2rem;
    min-height: 3.2rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
  }
  button:disabled { opacity: .4; cursor: default; }
  .add, .hidden-items button { border-radius: 2rem; background: var(--bg-chip); padding-inline: 1rem; }
  button:enabled:hover, .hidden-items button:hover { background: var(--bg-chip-hover); }
  button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--accent-focus); outline-offset: -2px; }
  .add { font-weight: 500; }
  .add svg { margin-left: -0.2rem; }
  .menu-surface {
    color: #fff;
    background: #1b1b1b;
    border: 1px solid #404040;
    border-radius: 1.2rem;
    padding: 0.4rem;
  }
  .menu-surface button:enabled:hover, .row:hover, .row[data-active] { background: #353535; }
  .menu-surface button:focus-visible { outline-color: #70bbff; }
  .page-title {
    padding: 0.2rem 0.4rem 0.6rem;
    border-bottom: 1px solid #404040;
    font-weight: 500;
  }
  .menu-list {
    max-height: clamp(18rem, 34dvh, 34rem);
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    padding: 0.4rem 0;
    min-height: 5.2rem;
  }
  .row { position: relative; gap: 0; border-radius: 0.7rem; min-height: 4.2rem; }
  .menu-name { flex: 1; text-align: left; gap: 1rem; padding-right: 1rem; min-height: 4.2rem; }
  .menu-name small {
    font-size: 1.2rem;
    color: #bdbdbd;
    white-space: nowrap;
    max-width: 42%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .grip, .hidden-items button { cursor: grab; touch-action: none; }
  .grip { color: #aeaeae; min-height: 4rem; }
  .grip:hover { color: #fff; }
  .row[data-dragging], .hidden-items [data-dragging] { opacity: 0.45; }
  .row[data-edge='before'] { box-shadow: inset 0 2px #70bbff; }
  .row[data-edge='after'] { box-shadow: inset 0 -2px #70bbff; }
  .row[data-edge='inside'], [data-drop] { background: #1b3e60; outline: 2px solid #70bbff; outline-offset: -2px; }
  .empty { font-size: 1.25rem; color: #ccc; padding: 1.2rem; text-align: center; }
  .arrange { padding: 0.5rem 0.3rem; flex-wrap: wrap; border-top: 1px solid #404040; }
  .arrange .pin { color: #9ed1ff; flex-basis: 100%; }
  .arrange select { flex: 1 1 9rem; border: 1px solid #555; background: #282828; border-radius: 0.6rem; height: 3.4rem; padding: 0 0.6rem; }
  .arrange .danger, .page-title .danger { color: #ffa69e; }
  .hidden-items {
    flex-wrap: wrap;
    margin-top: 0.6rem;
    min-height: 4.4rem;
    padding: 0.6rem;
    border: 1px dashed transparent;
    border-radius: 1rem;
  }
  .hidden-items[data-drop] { color: white; background: color-mix(in srgb, var(--danger) 10%, var(--bg-menu)); outline-color: var(--danger); }
  .hidden-items .hint { width: 100%; color: var(--text-secondary); font-size: 1.2rem; }
  .hidden-items button { font-size: 1.2rem; color: var(--text-primary); }
  .destinations {
    display: flex;
    flex-wrap: wrap;
    max-height: 8rem;
    overflow-y: auto;
    gap: 0.4rem;
    padding: 0 0.6rem;
  }
  .destinations button { max-width: 100%; color: var(--accent); }
  .destinations [data-drop] { color: white; }
  form { flex-wrap: wrap; margin: 0 0 0.8rem; }
  form input { flex: 1; border-radius: 0.7rem; border: 1px solid var(--border-strong); background: var(--bg-input); padding: 0.8rem; }
  form [role='alert'] { width: 100%; color: var(--danger); }
  .drag-label {
    position: absolute;
    z-index: 4;
    pointer-events: none;
    transform: translate(-50%, -50%);
    background: #24354c;
    color: white;
    border-radius: 1rem;
    padding: 0.8rem 1.2rem;
    border: 1px solid #70bbff;
    box-shadow: var(--shadow-menu);
    white-space: nowrap;
    max-width: 80%;
    text-overflow: ellipsis;
    overflow: hidden;
  }
  @media (max-width: 999px) {
    padding: 1.4rem 0 0;
    border-inline-start: none;
    border-top: 1px solid var(--border-subtle);
    .menu-list { max-height: clamp(18rem, 42dvh, 36rem); }
    input { font-size: 1.6rem; }
    button { min-height: 3.8rem; }
  }
`

/** Display values from the current video. The editor never changes playback. */
export type MenuDetails = Partial<Record<Item, string>>
const pickers = new Set<Item>(['quality', 'playbackSpeed', 'subtitles', 'sleepTimer', 'audioTrack', 'audioChannel', 'repeat'])

/** Save the ordered membership and the equivalent flat order for older app versions. */
export type MenuPatch = Pick<PlayerCustomization, 'playerMenuLayout' | 'playerMenuHidden' | 'playerMenuOrder'>
  | Pick<PlayerCustomization, 'playerBarLayout'>

/** The open gear in Customize player edits the same draft as the control bar. */
export const PlayerMenuCanvas = ({ draft, details, onChange, onNaming, onBarDrag }: {
  onBarDrag: (drop?: ToolbarDrop) => void
  draft: PlayerCustomization
  details: MenuDetails
  onChange: (patch: MenuPatch) => void
  onNaming: (busy: boolean) => void
}) => {
  const ref = useRef<HTMLElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const pendingFocus = useRef<MenuRowId | 'back' | 'new' | undefined>(undefined)
  const [destination, setDestination] = useState<MenuDestination>('root')
  const [selected, setSelected] = useState<MenuRowId>()
  const [naming, setNaming] = useState<MenuPageId | 'create'>()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [announcement, announce] = useState('')
  const layout = playerMenuLayout(draft)
  const pages = menuPages(layout)
  const hidden = draft.playerMenuHidden
  const available = visiblePlayerMenu(layout, id => !hidden.includes(id), true)
  const page = menuPages(available).find(group => group.id === destination)
  const rows = page?.items ?? available
  const current = page?.id ?? 'root'
  const keys = rows.map(menuRowId)
  const active = selected && keys.includes(selected) ? selected : undefined
  const position = active ? keys.indexOf(active) : -1
  const label = (id: MenuRowId) => isMenuPageId(id) ? pages.find(item => item.id === id)?.name ?? '' : MENU_LABELS[id]
  const isDefault = !draft.playerMenuLayout && isPlayerMenuHiddenDefault(hidden)
    && draft.playerMenuOrder.every((id, i) => id === DEFAULT_PLAYER_MENU_ORDER[i])

  useLayoutEffect(() => {
    onNaming(!!naming)
    if (naming) input.current?.select()
    return () => onNaming(false)
  }, [naming, onNaming])

  useLayoutEffect(() => {
    const target = pendingFocus.current
    if (!target) return
    pendingFocus.current = undefined
    const button = ref.current?.querySelector<HTMLButtonElement>(`[data-menu-focus="${target}"]`)
    button?.focus({ preventScroll: true })
    button?.scrollIntoView({ block: 'nearest' })
  })

  const show = (next: MenuDestination) => {
    pendingFocus.current = next === 'root' ? page?.id : 'back'
    setSelected(undefined)
    setDestination(next)
  }
  const change = (next: MenuLayout, playerMenuHidden = hidden) => {
    setSelected(undefined)
    onChange({ playerMenuLayout: next, playerMenuOrder: menuItemOrder(next), playerMenuHidden })
  }
  const pinned = (id: Item) => isBarControlVisible(draft.playerBarLayout, barControlForSetting(id))
  const changeBar = (id: Item, drop?: ToolbarDrop) => {
    const control = barControlForSetting(id)
    const playerBarLayout = drop
      ? moveVisibleBarControlToSide(draft.playerBarLayout, control, drop.side, drop.index)
      : toggleBarControlVisibility(draft.playerBarLayout, control)
    onChange({ playerBarLayout })
    announce(`${label(id)} ${isBarControlVisible(playerBarLayout, control) ? 'on the bar' : 'removed from the bar'}.`)
  }
  const place = (id: MenuRowId, drop: MenuDrop) => {
    if (drop.destination === 'bar') {
      if (!isMenuPageId(id)) changeBar(id, drop.bar)
      return
    }
    const { destination: to, before } = drop
    if (to === 'hidden') {
      if (isMenuPageId(id) || hidden.includes(id)) return
      pendingFocus.current = id
      change(layout, [...hidden, id])
      announce(`${label(id)} hidden.`)
      return
    }
    const next = moveMenuRow(layout, id, to, before)
    if (next === layout) return
    pendingFocus.current = to === current ? id : to === 'root' ? 'back' : to
    change(next, hidden.filter(item => item !== id))
    const items = to === 'root' ? next : menuPages(next).find(item => item.id === to)?.items ?? []
    const index = items.filter(item => typeof item !== 'string' || item === id || !hidden.includes(item)).map(menuRowId).indexOf(id)
    announce(`${label(id)} moved to ${to === 'root' ? 'Main menu' : label(to)}, position ${index + 1}.`)
  }

  const { drag, button, handlers } = useMenuDrag(ref, place, onBarDrag)
  const beginName = (id: MenuPageId | 'create') => {
    setName(id === 'create' ? '' : label(id))
    setSelected(undefined)
    setError('')
    setNaming(id)
  }
  const finishName = (event: Event) => {
    event.preventDefault()
    if (!naming) return
    const reason = pageNameError(layout, name, naming === 'create' ? undefined : naming)
    if (reason) {
      setError(reason)
      input.current?.focus()
      return
    }
    const title = cleanPageName(name)
    if (naming === 'create') {
      const id: MenuPageId = `page:${crypto.randomUUID()}`
      change([...layout, { id, name: title, items: [] }])
      setDestination('root')
      pendingFocus.current = id
      announce(`${title} added to Main menu.`)
    } else {
      change(layout.map(row => typeof row !== 'string' && row.id === naming ? { ...row, name: title } : row))
      pendingFocus.current = page ? 'back' : naming
      announce(`Page renamed to ${title}.`)
    }
    setNaming(undefined)
  }
  const remove = (id: MenuPageId) => {
    change(removeMenuPage(layout, id))
    setDestination('root')
    pendingFocus.current = 'new'
    announce(`${label(id)} removed. Its settings moved to Main menu.`)
  }
  const reset = () => {
    setSelected(undefined)
    setDestination('root')
    onChange({ playerMenuLayout: undefined, playerMenuOrder: [...DEFAULT_PLAYER_MENU_ORDER], playerMenuHidden: cloneDefaultPlayerMenuHidden() })
    announce('Settings menu reset.')
  }

  const moveBy = (index: number, step: -1 | 1) => {
    const id = keys[index]
    if (!id || !keys[index + step]) return
    place(id, { destination: current, before: keys[index + (step === -1 ? -1 : 2)] })
  }
  const rowView = (row: MenuRow, index: number) => {
    const id = menuRowId(row)
    const text = label(id)
    const Icon = isMenuPageId(id) ? SlidersHorizontal : MENU_ICONS[id]
    const arrange = () => setSelected(active === id ? undefined : id)
    const detail = !isMenuPageId(id) && details[id]
    return (
      <div className='row' key={id} data-menu-row={id} data-active={active === id ? '' : undefined}
        data-dragging={drag?.id === id ? '' : undefined} data-edge={drag?.drop?.target === id ? drag.drop.edge : undefined}
        onKeyDown={(event: KeyboardEvent) => {
          if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
          event.preventDefault()
          moveBy(index, event.key === 'ArrowUp' ? -1 : 1)
        }}>
        <button type='button' className='grip' aria-label={`Arrange ${text}`} title={`Arrange ${text}`} aria-expanded={active === id}
          data-menu-focus={id} {...button(id, arrange)}>
          <GripVertical size={16} aria-hidden='true' />
        </button>
        <button type='button' className='menu-name' aria-label={isMenuPageId(id) ? `Open ${text}` : text}
          {...button(id, isMenuPageId(id) ? () => show(id) : arrange)}>
          <Icon size={17} strokeWidth={1.7} aria-hidden='true' />
          <span className='grow' title={text}>{text}</span>
          {detail && <small title={detail}>{detail}</small>}
          {(isMenuPageId(id) || pickers.has(id)) && <ChevronRight size={17} aria-hidden='true' />}
        </button>
      </div>
    )
  }
  const pageTools = (id: MenuPageId) => (
    <>
      <button type='button' aria-label={`Rename ${label(id)} page`} title='Rename page' onClick={() => beginName(id)}>
        <Pencil size={15} aria-hidden='true' />
      </button>
      <button type='button' className='danger' aria-label={`Delete ${label(id)} page`} title='Move items back to Main menu and delete page' onClick={() => remove(id)}>
        <Trash2 size={15} aria-hidden='true' />
      </button>
    </>
  )
  return (
    <section ref={ref} css={style} data-menu-canvas='' aria-label='Settings menu editor'
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key !== 'Escape' || (!naming && !active && !page)) return
        event.preventDefault()
        if (naming) setNaming(undefined)
        else if (active) setSelected(undefined)
        else show('root')
      }} {...handlers}>
      <div className='gear-heading'>
        <Settings size={17} aria-hidden='true' />
        <strong>Settings menu</strong>
        <button type='button' className='add' data-menu-focus='new' onClick={() => beginName('create')} disabled={!!naming}>
          <Plus size={16} aria-hidden='true' /> New page
        </button>
        <button type='button' disabled={isDefault || !!naming} title='Reset menu' aria-label='Reset menu' onClick={reset}>
          <RotateCcw size={16} aria-hidden='true' />
        </button>
      </div>
      {naming && (
        <form onSubmit={finishName}>
          <input ref={input} placeholder='Page name' aria-label='Page name' value={name} maxLength={MENU_PAGE_NAME_LIMIT}
            aria-invalid={!!error} onInput={(event: TargetedEvent<HTMLInputElement>) => { setName(event.currentTarget.value); setError('') }} />
          <button type='submit' className='add'>{naming === 'create' ? 'Create page' : 'Rename page'}</button>
          <button type='button' aria-label='Cancel page edit' onClick={() => setNaming(undefined)}><X size={17} aria-hidden='true' /></button>
          {error && <div role='alert'>{error}</div>}
        </form>
      )}
      <div inert={!!naming}>
        <div className='menu-surface'>
          {page && (
            <div className='page-title' data-menu-back='' data-drop={drag?.drop?.destination === 'root' ? '' : undefined}>
              <button type='button' className='grow' aria-label='Back to main menu' data-menu-focus='back'
                onClick={() => show('root')}>
                <ArrowLeft size={17} aria-hidden='true' /><span className='grow'>{page.name}</span>
              </button>
              {pageTools(page.id)}
            </div>
          )}
          <div className='menu-list' role='group' data-menu-list={current} aria-label={page?.name ?? 'Main menu'}
            data-drop={drag?.drop?.destination === current && !rows.length ? '' : undefined}>
            {rows.map(rowView)}
            {!rows.length && <p className='empty'>Drop settings here</p>}
          </div>
          {active && (
            <div className='arrange' role='group' aria-label={`Arrange ${label(active)}`}>
              <button type='button' aria-label='Move up' disabled={position === 0} onClick={() => moveBy(position, -1)}>
                <ArrowUp size={17} aria-hidden='true' />
              </button>
              <button type='button' aria-label='Move down' disabled={position === rows.length - 1} onClick={() => moveBy(position, 1)}>
                <ArrowDown size={17} aria-hidden='true' />
              </button>
              {isMenuPageId(active) ? pageTools(active) : (
                <>
                  <select aria-label={`Move ${label(active)} to page`} value={current}
                    onChange={(event: TargetedEvent<HTMLSelectElement>) => place(active, { destination: event.currentTarget.value as MenuDestination })}>
                    <option value='root'>Main menu</option>
                    {pages.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
                  </select>
                  <button type='button' className='danger' aria-label={`Hide ${label(active)}`} title='Hide' onClick={() => place(active, { destination: 'hidden' })}>
                    <EyeOff size={17} aria-hidden='true' />
                  </button>
                </>
              )}
              <button type='button' aria-label='Close menu actions' onClick={() => setSelected(undefined)}><X size={17} aria-hidden='true' /></button>
              {!isMenuPageId(active) && (
                <button className='pin' type='button' onClick={() => changeBar(active)}>
                  {pinned(active) ? 'Remove from player bar' : 'Add to player bar'}
                </button>
              )}
            </div>
          )}
        </div>
        {page && pages.length > 1 && (
          <div className='destinations' role='group' aria-label='Other pages'>
            {pages.filter(group => group.id !== page.id).map(group => (
              <button key={group.id} type='button' data-menu-destination={group.id} data-menu-focus={group.id}
                data-drop={drag?.drop?.destination === group.id ? '' : undefined}
                onClick={() => show(group.id)}>
                <span className='grow'>{group.name}</span><ChevronRight size={14} aria-hidden='true' />
              </button>
            ))}
          </div>
        )}
        <div className='hidden-items' role='group' aria-label='Hidden settings' data-menu-hidden=''
          data-drop={drag?.drop?.destination === 'hidden' ? '' : undefined}>
          <span className='hint'>Hidden · select to add</span>
          {hidden.map(id => (
            <button className='hidden-item' type='button' key={id} data-menu-hidden-item={id} data-menu-focus={id}
              data-dragging={drag?.id === id ? '' : undefined} aria-label={`Add ${MENU_LABELS[id]} to ${page?.name ?? 'Main menu'}`}
              {...button(id, () => place(id, { destination: current }))}>
              <Plus size={14} aria-hidden='true' /> {MENU_LABELS[id]}
            </button>
          ))}
        </div>
      </div>
      {drag && <span aria-hidden='true' className='drag-label' style={{ left: drag.x, top: drag.y }}>{label(drag.id)}</span>}
      <span className='sr-only' role='status'>{announcement}</span>
    </section>
  )
}
