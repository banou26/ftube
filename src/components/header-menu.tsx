import type { ThemePreference } from '../settings'

import { css } from '@emotion/react'
import { Keyboard, LogOut, MonitorPlay, Moon } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { FriendsList, listStyle } from './friends-menu'
import { Account, Check, ChevronLeft, ChevronRight, Group, More, Settings, Unlock } from './symbols'
import { readSignedIn } from '../engine/signed-in'
import { checkGroups, fknLib, readFkn, signOutOfFkn } from '../groups/sync-live'
import { chordForRoute, GLOBAL_SHORTCUTS, hasOpenOverlay, isTypingElement } from '../navigation/spatial'
import { ShortcutsDialog } from '../player/shortcuts'
import { useSession } from '../session'
import { updateSettings, useSetting } from '../settings'
import { signIn } from '../sign-in'
import { useExtensionExposed } from './extension-notice'
import { FknMark } from './fkn-mark'
import { usePartyPanel } from './party-widget'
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

// login() and unlock() raise FKN's own card, so each is called straight from the click
const FknRows = ({ fkn: { lib, signedIn, locked } }: { fkn: FknState }) => {
  if (!signedIn) {
    return <MenuItem icon={FknMark} label='Sign in to FKN' onSelect={() => void lib.account.login().then(recheck, () => {})} />
  }
  return (
    <>
      {locked ? <MenuItem icon={Unlock} label='Unlock FKN storage' onSelect={() => void lib.fs.unlock().then(recheck, () => {})} /> : undefined}
      <MenuItem
        icon={LogOut}
        label='Sign out of FKN'
        onSelect={() => void signOutOfFkn(lib).then(recheck, () => showToast('Could not sign out of FKN. Try again.'))}
      />
    </>
  )
}

const HeaderMenuPanel = ({ compact, onShortcuts }: { compact: boolean, onShortcuts: () => void }) => {
  const [view, setView] = useState<'root' | 'appearance' | 'friends'>('root')
  useBackCloses(view !== 'root', () => setView('root'))
  const theme = useSetting('theme')
  const kbNav = useSetting('keyboardNavigation')
  const settingsChord = chordForRoute('/settings')
  const fkn = useFkn()
  const room = usePartyPanel()
  const session = useSession()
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

  if (view === 'friends') {
    return (
      <div css={[panelStyle, listStyle]} role='presentation' ref={panelRef}>
        <MenuItem icon={ChevronLeft} label='Friends on FTube' closeOnSelect={false} onSelect={() => setView('root')} />
        <MenuSeparator />
        <FriendsList />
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
      <MenuItem
        icon={MonitorPlay}
        label='Watch together'
        href='/party'
        onSelect={(event: MouseEvent) => {
          if (room.state.status !== 'idle') return
          event.preventDefault()
          room.show('more')
        }}
      />
      {compact && (
        <>
          <MenuItem
            icon={Group}
            label='Friends on FTube'
            trailingIcon={ChevronRight}
            closeOnSelect={false}
            onSelect={() => setView('friends')}
          />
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

/** The compact header keeps Settings and the friends in More when the search box collapses. */
export const HeaderMenu = ({ compact }: { compact: boolean }) => {
  const room = usePartyPanel()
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
        buttonRef={room.more}
        trigger={
          <button type='button' className='icon-button' aria-label='More'>
            <More size={24} />
          </button>
        }
      >
        <HeaderMenuPanel compact={compact} onShortcuts={() => setShortcuts(true)} />
      </Menu>
      {shortcuts ? <ShortcutsDialog onClose={closeShortcuts} /> : undefined}
    </>
  )
}

export default HeaderMenu
