import type { FknLib } from '../groups/sync-live'
import type { ThemePreference } from '../settings'

import { css } from '@emotion/react'
import { Keyboard, LogIn, LogOut, Moon } from 'lucide-react'
import { createPortal } from 'preact/compat'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { Account, Check, ChevronLeft, ChevronRight, Groups, More, Settings, Unlock } from './symbols'
import { FKN_BOUND_MS, within } from '../account/sync'
import { readSignedIn } from '../engine/signed-in'
import { checkGroups, fknLib, readFkn } from '../groups/sync-live'
import { chordForRoute, GLOBAL_SHORTCUTS, hasOpenOverlay, isTypingElement } from '../navigation/spatial'
import { getFullscreenElement } from '../player/fullscreen'
import { ShortcutsDialog } from '../player/shortcuts'
import { useSession } from '../session'
import { updateSettings, useSetting } from '../settings'
import { signIn } from '../sign-in'
import { useExtensionExposed } from './extension-notice'
import { useBackCloses } from './ui/back-closes'
import { Menu, MenuItem, MenuSeparator } from './ui/menu'
import { showToast } from './ui/toast'

const THEME_LABELS: Record<ThemePreference, string> = {
  device: 'Device theme',
  dark: 'Dark theme',
  light: 'Light theme',
}

const THEME_ORDER: ThemePreference[] = ['device', 'dark', 'light']

const panelStyle = css`
  min-width: min(28rem, calc(100vw - 1.6rem));
  max-width: calc(100vw - 1.6rem);

  @media (pointer: coarse) {
    [role='menuitem'] {
      min-height: 4.4rem;
    }
  }
`

const Blank = ({ size = 20 }: { size?: number, strokeWidth?: number }) =>
  <span style={{ display: 'block', width: `${size}px`, height: `${size}px` }} aria-hidden='true' />

type FknState = NonNullable<Awaited<ReturnType<typeof readFkn>>>

/** Where this page stands with FKN, read when the menu opens; undefined until FKN answered. */
const useFkn = () => {
  const [state, setState] = useState<FknState>()
  useEffect(() => {
    let open = true
    void fknLib().then(readFkn).then((read) => {
      if (read && open) setState(read)
    }, () => {})
    return () => {
      open = false
    }
  }, [])
  return state
}

const recheck = () => void checkGroups().catch(() => {})

const signOut = async (lib: FknLib) => {
  // the account's lists leave this browser with it, so what is not on the account yet goes there first
  await within(FKN_BOUND_MS, checkGroups, () => {})
  await within(FKN_BOUND_MS, () => lib.account.logout()).then(recheck, () => showToast('Could not sign out of FKN. Try again.'))
}

// login() and unlock() raise FKN's own card, so each is called straight from the click
const FknRows = ({ fkn: { lib, signedIn, locked } }: { fkn: FknState }) => {
  if (!signedIn) {
    return <MenuItem icon={LogIn} label='Sign in to FKN' onSelect={() => void lib.account.login().then(recheck, () => {})} />
  }
  return (
    <>
      {locked ? <MenuItem icon={Unlock} label='Unlock FKN storage' onSelect={() => void lib.fs.unlock().then(recheck, () => {})} /> : undefined}
      <MenuItem
        icon={LogOut}
        label='Sign out of FKN'
        onSelect={() => void signOut(lib)}
      />
    </>
  )
}

const HeaderMenuPanel = ({ compact, onShortcuts }: { compact: boolean, onShortcuts: () => void }) => {
  const [view, setView] = useState<'root' | 'appearance'>('root')
  useBackCloses(view === 'appearance', () => setView('root'))
  const theme = useSetting('theme')
  const kbNav = useSetting('keyboardNavigation')
  const settingsChord = chordForRoute('/settings')
  const fkn = useFkn()
  const session = useSession()
  // the header has the button for the others (HeaderAccount)
  const signInHere = !useExtensionExposed() && !readSignedIn() && !session.signedIn
  const panelRef = useRef<HTMLDivElement>(null)
  const shown = useRef(view)

  // Menu focuses a row only when it opens, so swapping views has to move focus itself
  useLayoutEffect(() => {
    if (shown.current === view && document.activeElement !== document.body) return
    shown.current = view
    panelRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
  }, [view, compact])

  if (view === 'appearance') {
    return (
      <div css={panelStyle} role='presentation' ref={panelRef}>
        <MenuItem icon={ChevronLeft} label='Appearance' closeOnSelect={false} onSelect={() => setView('root')} />
        <MenuSeparator />
        {THEME_ORDER.map(option => (
          <MenuItem
            key={option}
            icon={option === theme ? Check : Blank}
            label={THEME_LABELS[option]}
            closeOnSelect={false}
            onSelect={() => { updateSettings({ theme: option }) }}
          />
        ))}
        <MenuSeparator />
        <MenuItem
          icon={Settings}
          label='Custom appearance'
          href='/settings?section=appearance'
        />
      </div>
    )
  }

  return (
    <div css={panelStyle} role='presentation' ref={panelRef}>
      <MenuItem
        icon={Moon}
        label={`Appearance: ${THEME_LABELS[theme]}`}
        trailingIcon={ChevronRight}
        closeOnSelect={false}
        onSelect={() => setView('appearance')}
      />
      <MenuItem
        icon={Keyboard}
        label='Keyboard shortcuts'
        shortcutKeys={kbNav ? GLOBAL_SHORTCUTS.shortcutsDialog.keys : undefined}
        shortcutHint={kbNav ? 'shortcuts' : undefined}
        ariaKeyShortcuts={kbNav ? GLOBAL_SHORTCUTS.shortcutsDialog.ariaKeyShortcuts : undefined}
        onSelect={onShortcuts}
      />
      <MenuItem icon={Groups} label='Watch together' href='/party' />
      {compact && (
        <>
          <MenuSeparator />
          <MenuItem
            icon={Settings}
            label='Settings'
            href='/settings'
            shortcutKeys={kbNav ? settingsChord?.keys : undefined}
            shortcutHint={kbNav ? settingsChord?.shortcut : undefined}
          />
        </>
      )}
      {signInHere || fkn ? <MenuSeparator /> : undefined}
      {signInHere ? <MenuItem icon={Account} label='Sign in to YouTube' onSelect={signIn} /> : undefined}
      {fkn ? <FknRows fkn={fkn} /> : undefined}
    </div>
  )
}

/** The compact header keeps Settings in More when the search box collapses. */
export const HeaderMenu = ({ compact }: { compact: boolean }) => {
  const [shortcuts, setShortcuts] = useState(false)
  const closeShortcuts = useCallback(() => setShortcuts(false), [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '?' || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
      if (isTypingElement(event.target) || hasOpenOverlay()) return
      event.preventDefault()
      setShortcuts(true)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <>
      <Menu
        label='More'
        trigger={
          <button type='button' className='icon-button' aria-label='More'>
            <More size={24} />
          </button>
        }
      >
        <HeaderMenuPanel compact={compact} onShortcuts={() => setShortcuts(true)} />
      </Menu>
      {shortcuts ? createPortal(<ShortcutsDialog onClose={closeShortcuts} />, getFullscreenElement() ?? document.body) : undefined}
    </>
  )
}

export default HeaderMenu
