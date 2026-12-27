import type { SerializedStyles } from '@emotion/react'
import type { ComponentChildren, FunctionComponent, RefObject, VNode } from 'preact'

import type { Point } from './popup'

import { css } from '@emotion/react'
import { Check, Square, SquareCheck } from 'lucide-react'
import { cloneElement, createContext } from 'preact'
import { useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Link } from 'wouter'

import Keycaps from '../../navigation/keycaps'
import { consumeCardMenuReturnTarget, restoreFocusToCardStop } from '../../navigation/spatial'
import { Popup, useDismiss } from './popup'

type IconComponent = FunctionComponent<{ size?: number, strokeWidth?: number }>

// Widened past role=menuitem deliberately: whichever role a row picks it still has to be found by the navigation query.
const ITEM_SELECTOR = '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]'

const TYPEAHEAD_RESET_MS = 500

const itemsOf = (panel: HTMLElement | null) => [...(panel?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? [])]

const searchInputOf = (panel: HTMLElement | null) =>
  panel?.querySelector<HTMLInputElement>('input[type="search"]') ?? null

/** Focus a row by position. Negative positions count from the end of the menu. */
export const focusMenuItem = (panel: HTMLElement | null, index: number) => {
  const list = itemsOf(panel)
  if (list.length === 0) return
  list[((index % list.length) + list.length) % list.length]?.focus()
}

const step = (panel: HTMLElement | null, delta: number) => {
  const list = itemsOf(panel)
  const from = list.indexOf(document.activeElement as HTMLElement)
  focusMenuItem(panel, from === -1 ? (delta > 0 ? 0 : -1) : from + delta)
}

// the keys an open panel answers: the arrows, Home and End, Tab, and typeahead on the rows' labels
const navigate = (panel: HTMLElement | null, event: KeyboardEvent, typeahead: { buffer: string, at: number }) => {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    const list = itemsOf(panel)
    const from = list.indexOf(document.activeElement as HTMLElement)
    const search = searchInputOf(panel)
    if (event.key === 'ArrowUp' && from === 0 && search) {
      event.preventDefault()
      search.focus()
      return
    }
    event.preventDefault()
    step(panel, event.key === 'ArrowDown' ? 1 : -1)
    return
  }
  if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault()
    focusMenuItem(panel, event.key === 'Home' ? 0 : -1)
    return
  }
  if (event.key === 'Tab') {
    const list = itemsOf(panel)
    if (list.length === 0) return
    const from = list.indexOf(document.activeElement as HTMLElement)
    const search = searchInputOf(panel)
    if (search && ((event.shiftKey && from === 0) || (!event.shiftKey && from === list.length - 1))) {
      event.preventDefault()
      search.focus()
      return
    }
    event.preventDefault()
    step(panel, event.shiftKey ? -1 : 1)
    return
  }
  /* Enter and Space are absent on purpose: every row is a real <button> or <Link>, and Space on a link is handled on MenuItem so neither fires twice. */
  if (event.key.length !== 1 || event.key === ' ' || event.ctrlKey || event.metaKey || event.altKey) return
  const now = Date.now()
  typeahead.buffer = now - typeahead.at > TYPEAHEAD_RESET_MS
    ? event.key.toLowerCase()
    : typeahead.buffer + event.key.toLowerCase()
  typeahead.at = now
  const list = itemsOf(panel)
  if (list.length === 0) return
  const buffer = typeahead.buffer
  const from = list.indexOf(document.activeElement as HTMLElement)
  const start = buffer.length === 1 ? from + 1 : Math.max(from, 0)
  const match = list
    .map((_, offset) => list[(start + offset + list.length) % list.length]!)
    .find(item => (item.dataset.menuLabel ?? item.textContent ?? '').trim().toLowerCase().startsWith(buffer))
  if (!match) return
  event.preventDefault()
  match.focus()
}

type MenuControls = {
  /**
   * Closes the panel and puts focus back on the trigger. Selecting a row is a
   * keyboard round trip: the row unmounts on the same tick, so without this
   * focus falls to <body> and tab order restarts from the top of the document.
   */
  close: () => void
}

const MenuContext = createContext<MenuControls | undefined>(undefined)

/** The menu around the caller, for a panel that closes by something other than a press on a row. */
export const useMenu = () => useContext(MenuContext)

/** A menu inside a panel that already owns its popup and its Escape action. */
export const InlineMenu = ({ label, close, children }: { label: string, close: () => void, children: ComponentChildren }) => {
  const typeahead = useRef({ buffer: '', at: 0 })
  const onKeyDown = (event: KeyboardEvent) => {
    const panel = event.currentTarget as HTMLElement
    // Shift+Tab from the first row goes back to the control above the menu.
    if (event.key === 'Tab' && event.shiftKey && itemsOf(panel)[0] === document.activeElement) return
    navigate(panel, event, typeahead.current)
  }
  return (
    <MenuContext.Provider value={{ close }}>
      <div role='menu' aria-label={label} onKeyDown={onKeyDown}>{children}</div>
    </MenuContext.Provider>
  )
}

/**
 * Everything the trigger must carry. It is injected into the caller's own
 * markup rather than wrapped in a button of our own: the five triggers this has
 * to serve (two card overflow buttons, the comments sort pill, the watch action
 * button, the header settings ellipsis) share no styling at all.
 *
 * `ref` is what anchors the panel and what Escape returns focus to, so it
 * cannot be dropped.
 */
export type MenuTriggerProps = {
  ref: RefObject<HTMLButtonElement | null>
  'aria-haspopup': 'menu'
  'aria-expanded': boolean
  onClick: () => void
}

/**
 * Pass the trigger element itself and the props above are cloned onto it:
 *
 *   trigger={<button type='button' className='more' aria-label='More actions'>…</button>}
 *
 * A `css` prop on that element is fine: emotion wraps it in a forwardRef
 * component, and the injected ref reaches the button either way.
 *
 * The render-prop form stays available for a trigger that has to compose the
 * props itself, but it costs an annotation at the call site
 * (`(props: MenuTriggerProps) => …`): this project's JSX factory does not
 * contextually type a function passed as a component prop, so an unannotated
 * parameter trips noImplicitAny. Element form for anything that does not need
 * it. A trigger that wants to look different while the panel is up can style
 * off its own `aria-expanded` attribute or off the wrapper's `data-open`.
 */
type MenuTrigger = VNode | ((props: MenuTriggerProps) => ComponentChildren)

const rootStyle = css`
  position: relative;
  display: flex;
  align-items: center;
  flex: none;
`

export const Menu = (
  { trigger, buttonRef, children, label, align = 'end', side, class: className, panelClass, panelCss, onOpenChange, suspendDismiss }: {
    trigger: MenuTrigger
    buttonRef?: RefObject<HTMLButtonElement | null>
    children: ComponentChildren
    label: string
    align?: 'start' | 'end'
    side?: 'below' | 'above'
    class?: string
    panelClass?: string
    panelCss?: SerializedStyles
    onOpenChange?: (open: boolean) => void
    /** Keep the panel behind an action dialog until that dialog returns focus. */
    suspendDismiss?: boolean
  },
) => {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const ownRef = useRef<HTMLButtonElement>(null)
  const triggerRef = buttonRef ?? ownRef
  const entry = useRef<'first' | 'last'>('first')
  const typeahead = useRef({ buffer: '', at: 0 })
  const notify = useRef(onOpenChange)
  notify.current = onOpenChange

  const change = useCallback((next: boolean) => {
    setOpen(next)
    notify.current?.(next)
  }, [])

  const onClose = useCallback(() => change(false), [change])
  useDismiss({ open, suspended: suspendDismiss, onClose, rootRef, panelRef, triggerRef })

  const close = useCallback(() => {
    change(false)
    const cardTarget = consumeCardMenuReturnTarget(triggerRef.current)
    if (cardTarget) restoreFocusToCardStop(cardTarget)
    else triggerRef.current?.focus()
  }, [change])

  // When a loading row disappears, use the same focus order as on entry. The first button can dismiss every notification.
  const byKey = useRef<boolean | undefined>(undefined)
  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!open || !panel) {
      byKey.current = undefined
      return
    }
    if (byKey.current === undefined) {
      byKey.current = triggerRef.current?.matches(':focus-visible') ?? false
    } else if (!byKey.current || suspendDismiss || panel.ownerDocument.activeElement !== panel.ownerDocument.body) {
      return
    }
    if (entry.current === 'last') return focusMenuItem(panel, -1)
    const preferred = searchInputOf(panel) ?? panel.querySelector<HTMLElement>('[data-menu-initial-focus="true"]')
    if (preferred) preferred.focus()
    else focusMenuItem(panel, 0)
  })

  const onKeyDown = (event: KeyboardEvent) => {
    const tag = (event.target as HTMLElement | null)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
    if (open) {
      navigate(panelRef.current, event, typeahead.current)
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    entry.current = event.key === 'ArrowUp' ? 'last' : 'first'
    change(true)
  }

  const controls = useMemo(() => ({ close }), [close])
  const triggerProps: MenuTriggerProps = {
    ref: triggerRef,
    'aria-haspopup': 'menu',
    'aria-expanded': open,
    onClick: () => {
      entry.current = 'first'
      change(!open)
    },
  }

  return (
    /* The wrapper MUST contain the trigger: useDismiss bails on a pointerdown inside this subtree, and a trigger outside it would close the panel and reopen it on the same click. */
    <div
      css={rootStyle}
      className={className}
      ref={rootRef}
      data-open={open ? 'true' : undefined}
      onKeyDown={onKeyDown}
    >
      {typeof trigger === 'function' ? trigger(triggerProps) : cloneElement(trigger, triggerProps)}
      {open
        ? (
          <MenuContext.Provider value={controls}>
            <Popup label={label} align={align} side={side} class={panelClass} panelCss={panelCss} anchor={triggerRef} panelRef={panelRef} onKeyDown={onKeyDown}>
              {children}
            </Popup>
          </MenuContext.Provider>
        )
        : undefined}
    </div>
  )
}

/**
 * A menu opened at a viewport point rather than from a trigger, as a right-click opens youtube.com's player menu: `at`
 * is read as Popup reads it. It takes the focus onto its first row, answers the same keys as Menu, and calls `onClose`
 * on Escape, on a press outside it and on a row's select. With no trigger to go back to, the focus is left to the page.
 */
export const ContextMenu = (
  { at, label, media, targetDocument, onClose, children }: {
    at: () => Point
    label: string
    media?: boolean
    targetDocument?: Document
    onClose: () => void
    children: ComponentChildren
  },
) => {
  const panelRef = useRef<HTMLDivElement>(null)
  const typeahead = useRef({ buffer: '', at: 0 })
  useDismiss({ open: true, onClose, rootRef: panelRef, targetDocument })
  useLayoutEffect(() => focusMenuItem(panelRef.current, 0), [])
  const controls = useMemo(() => ({ close: onClose }), [onClose])
  const onKeyDown = (event: KeyboardEvent) => navigate(panelRef.current, event, typeahead.current)

  return (
    <MenuContext.Provider value={controls}>
      <Popup label={label} at={at} media={media} targetDocument={targetDocument} panelRef={panelRef} onKeyDown={onKeyDown}>
        {children}
      </Popup>
    </MenuContext.Provider>
  )
}

const itemStyle = css`
  width: 100%;
  min-height: 4rem;
  display: flex;
  align-items: center;
  gap: 1.6rem;
  padding: 0 1.6rem;
  border: none;
  background: transparent;
  color: var(--text-primary);
  font-size: 1.4rem;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
  transition: background 0.15s ease;

  > svg {
    flex: none;
  }

  &:hover:not([aria-disabled='true']),
  &:focus-visible {
    background: var(--bg-hover);
  }

  &[aria-disabled='true'] {
    opacity: 0.5;
    cursor: default;
  }

  .label {
    flex: 1;
    min-width: 0;
  }

  .detail {
    color: var(--text-secondary);
    white-space: nowrap;
  }
`

/**
 * One row. A row with `checked` is a checkbox: with an `icon` it keeps the icon and shows a check mark at its end while
 * checked, as youtube.com's player menu draws Loop, and without one its box is the icon.
 */
export const MenuItem = (
  { icon: Icon, label, detail, shortcutKeys, shortcutHint, ariaKeyShortcuts, checked, role, disabled, initialFocus, trailingIcon: TrailingIcon, closeOnSelect, onSelect, href, ariaLabel }: {
    icon?: IconComponent
    label: ComponentChildren
    detail?: string
    shortcutKeys?: readonly string[]
    shortcutHint?: string
    ariaKeyShortcuts?: string
    checked?: boolean
    role?: 'menuitem' | 'menuitemcheckbox' | 'menuitemradio'
    disabled?: boolean
    initialFocus?: boolean
    trailingIcon?: IconComponent
    closeOnSelect?: boolean
    onSelect?: (event: MouseEvent) => void
    href?: string
    ariaLabel?: string
  },
) => {
  const menu = useContext(MenuContext)
  const resolvedRole = role ?? (checked === undefined ? 'menuitem' : 'menuitemcheckbox')
  const isRadio = resolvedRole === 'menuitemradio'
  const showLeadingCheck = checked !== undefined && !isRadio
  const showTrailingCheck = (Boolean(Icon) || isRadio) && Boolean(checked)
  const dismisses = closeOnSelect ?? (checked === undefined || isRadio)
  const body = (
    <>
      {Icon
        ? <Icon size={20} strokeWidth={1.5} />
        : showLeadingCheck
          ? (checked ? <SquareCheck size={20} strokeWidth={1.5} /> : <Square size={20} strokeWidth={1.5} />)
          : undefined}
      <span className='label'>{label}</span>
      {detail ? <span className='detail'>{detail}</span> : undefined}
      {shortcutKeys?.length ? <Keycaps keys={shortcutKeys} dataHint={shortcutHint} /> : undefined}
      {TrailingIcon ? <TrailingIcon size={16} strokeWidth={1.5} /> : undefined}
      {!TrailingIcon && showTrailingCheck ? <Check size={isRadio ? 16 : 20} strokeWidth={isRadio ? 2 : 1.5} /> : undefined}
    </>
  )
  const accessibleLabel = typeof label === 'string' ? undefined : ariaLabel
  const menuLabel = typeof label === 'string' ? label : ariaLabel

  if (href && !disabled) {
    return (
      <Link
        href={href}
        css={itemStyle}
        role={resolvedRole}
        aria-checked={checked}
        tabIndex={-1}
        aria-label={accessibleLabel}
        aria-keyshortcuts={ariaKeyShortcuts}
        data-menu-label={menuLabel}
        data-menu-initial-focus={initialFocus ? 'true' : undefined}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === ' ') {
            event.preventDefault()
            ;(event.currentTarget as HTMLElement).click()
          }
        }}
        onClick={(event: MouseEvent) => {
          onSelect?.(event)
          if (dismisses) menu?.close()
        }}
      >
        {body}
      </Link>
    )
  }

  return (
    <button
      type='button'
      css={itemStyle}
      role={resolvedRole}
      aria-checked={checked}
      // aria-disabled rather than the disabled attribute: a disabled button cannot take focus, so the row would drop out of arrow-key navigation.
      aria-disabled={disabled ? 'true' : undefined}
      tabIndex={-1}
      aria-label={accessibleLabel}
      aria-keyshortcuts={ariaKeyShortcuts}
      data-menu-label={menuLabel}
      data-menu-initial-focus={initialFocus ? 'true' : undefined}
      onClick={(event: MouseEvent) => {
        if (disabled) return
        // before the select, which may move the focus on, as the sign-in dialog of an installed app does
        if (dismisses) menu?.close()
        onSelect?.(event)
      }}
    >
      {body}
    </button>
  )
}

const sectionStyle = css`
  .section-title {
    padding: 0.8rem 1.6rem 0.4rem;
    font-size: 1.2rem;
    font-weight: 500;
    color: var(--text-secondary);
  }
`

export const MenuSection = (
  { title, children }: { title: string, children: ComponentChildren },
) => {
  const id = useId()

  return (
    <div css={sectionStyle} role='group' aria-labelledby={id}>
      <div className='section-title' id={id}>{title}</div>
      {children}
    </div>
  )
}

const separatorStyle = css`
  height: 1px;
  margin: 0.8rem 0;
  background: var(--border-subtle);
`

export const MenuSeparator = () => <div css={separatorStyle} role='separator' />

export default Menu
