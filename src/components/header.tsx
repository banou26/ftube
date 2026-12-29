import type { PartyStore } from '../party'
import type { TargetedClipboardEvent, TargetedEvent, TargetedKeyboardEvent, TargetedSubmitEvent } from 'preact'

import { css } from '@emotion/react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useQuery } from 'urql'
import { Link, useLocation, useSearch } from 'wouter'

import { Account, Back, Close, Menu, Search, Settings } from './symbols'
import { gql } from '../generated'
import { PAGE_BACKDROP_CHROME_BG } from './page-backdrop'
import { BrandMark } from './brand-mark'
import { AccountMenu } from './account-menu'
import { DownloadsMenu } from './downloads-menu'
import { ExtensionNotice, useExtensionExposed } from './extension-notice'
import { HeaderMenu } from './header-menu'
import { MOBILE_SEARCH_MAX_WIDTH, registerHeaderSearchFocus, setMobileSearchOpen, useMobileSearchOpen } from './mobile-search'
import { NotificationsMenu } from './notifications-menu'
import { failMessage, PartyPanelProvider, PartyWidget } from './party-widget'
import { PHONE_SIDEWAYS } from './phone-navigation'
import { readSavedSearchFilters, searchQueryHref } from './search-filters'
import { splitSuggestion } from './suggestion'
import { useBackCloses } from './ui/back-closes'
import { clearOfCamera } from './ui/clear-of-camera'
import { showToast } from './ui/toast'
import Keycaps from '../navigation/keycaps'
import { chordForRoute, GLOBAL_SHORTCUTS, spokenShortcut } from '../navigation/spatial'
import { isPlainHomeClick, requestHomeRefresh } from '../home-refresh'
import { joinParty, readPartyLink } from '../party/join'
import { pathOfLink } from '../player/links'
import { closeInPageMiniplayer } from '../player/session'
import {
  isEasterEggHeaderActive,
  registerEasterEggHeaderLogo,
  registerEasterEggSearchBox,
  useEasterEggHeaderActive,
} from '../easter-egg/header-bridge'
import { readSignedIn } from '../engine/signed-in'
import { useSession } from '../session'
import { getSettings, useSetting } from '../settings'
import { checkSignInReturn, signIn } from '../sign-in'

const SEARCH_SUGGESTIONS_QUERY = gql(`
  query SearchSuggestions($query: String!) {
    searchSuggestions(query: $query) { query name description photo channelId }
  }
`)

const SUGGEST_DEBOUNCE_MS = 60
const COMPACT_HEADER = `(max-width: ${MOBILE_SEARCH_MAX_WIDTH}px)`

const logoStyle = css`
  display: flex;
  align-items: center;
  gap: 0.5rem;
  color: var(--text-primary);

  .logo-body {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    transform-origin: 50% 85%;
  }

  .logo-body.ee-dancing::before,
  .logo-body.ee-dancing::after {
    content: '';
    position: absolute;
    top: 63%;
    width: 1.1rem;
    height: 0.6rem;
    border-bottom: 0.3rem solid #ff795c;
    border-radius: 0 0 0.4rem 0.4rem;
    pointer-events: none;
  }

  .logo-body.ee-dancing::before {
    right: 100%;
    border-left: 0.3rem solid #ff795c;
    transform-origin: 100% 0;
    transform: rotate(var(--ee-arm-left, 0deg));
  }

  .logo-body.ee-dancing::after {
    left: 100%;
    border-right: 0.3rem solid #ff795c;
    transform-origin: 0 0;
    transform: rotate(var(--ee-arm-right, 0deg));
  }

  .ee-shoe,
  .ee-spider {
    display: none;
    position: absolute;
    pointer-events: none;
  }

  .logo-body.ee-dancing .ee-shoe {
    display: block;
    left: 50%;
    top: 90%;
    width: 1.6rem;
    height: 0.7rem;
    border-left: 0.4rem solid #ff795c;
    border-bottom: 0.4rem solid #ff795c;
    border-radius: 0.2rem;
    transform-origin: 0 0;
    transform: var(--ee-kick, none);
  }

  .logo-body.ee-dancing .ee-spider {
    display: block;
    left: 50%;
    top: 85%;
    font-size: 1.3rem;
    line-height: 1;
    transform: var(--ee-scuttle, none);
  }

  .mark {
    display: block;
    flex: none;
  }

  .wordmark {
    font-size: 2rem;
    font-weight: 700;
    letter-spacing: -0.04em;
    line-height: 2.2rem;
    white-space: nowrap;
  }
`

const onLogoClick = (event: MouseEvent) => {
  if (getSettings().logoClosesMiniplayer) closeInPageMiniplayer()
  if (isPlainHomeClick(event, window.location.pathname) && !window.location.search) {
    event.preventDefault()
    requestHomeRefresh()
  }
}

/** The FTube home link, which also closes the in-page miniplayer when the navigation-closes-miniplayer setting is on. */
export const Logo = ({ danceable = false }: { danceable?: boolean }) => (
  <Link href='/' css={logoStyle} aria-label='FTube home' onClick={onLogoClick}>
    <span className='logo-body' ref={danceable ? registerEasterEggHeaderLogo : undefined}>
      <BrandMark className='mark' size={28} />
      <span className='wordmark'>FTube</span>
      {danceable
        ? (
          <>
            <span className='ee-shoe' aria-hidden='true' />
            <span className='ee-spider' aria-hidden='true'>🕷️</span>
          </>
        )
        : undefined}
    </span>
  </Link>
)

const style = css`
  position: fixed;
  top: var(--fkn-inset-top, 0px);
  left: 0;
  right: 0;
  height: var(--header-height);
  z-index: var(--z-header);
  /* Two equal outer tracks keep the search box on the page's centre line, which
     a flex row cannot do once the two ends differ in width. */
  display: grid;
  grid-template-columns: 1fr minmax(0, 68.4rem) 1fr;
  align-items: center;
  padding: 0 1.6rem;
  ${clearOfCamera}
  background: var(--bg-base);
  transition: background 0.2s ease;

  /* a video has the whole window there, and only a search that is being typed lies over it */
  @media ${PHONE_SIDEWAYS} {
    html:has([data-watch-player-stage], [data-short-id]) &:not(:has(input:focus)) { display: none; }
  }

  html[data-page-backdrop='true'] &:not(.transparent) {
    background: ${PAGE_BACKDROP_CHROME_BG};
    backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--border-subtle);
  }

  &.transparent {
    background: transparent;
    text-shadow: var(--ambient-glass-text-shadow, 0 1px 2px rgba(0, 0, 0, 0.55));
  }

  &.transparent .start svg,
  &.transparent .back svg,
  &.transparent .open-search svg,
  &.transparent .search svg,
  &.transparent .end svg {
    filter: var(--ambient-glass-icon-shadow, drop-shadow(0 1px 2px rgba(0, 0, 0, 0.5)));
  }

  &.transparent .search-box:not(:focus-within),
  &.transparent .sign-in {
    border-color: var(--ambient-glass-border, rgba(255, 255, 255, 0.24));
  }

  &.transparent .end .pill {
    background: transparent;
  }

  &.transparent .end .pill:hover {
    background: var(--bg-hover);
  }

  @media (min-width: 1916px) {
    &.transparent .end .pill {
      border: 1px solid var(--ambient-glass-border, rgba(255, 255, 255, 0.24));
    }
  }

  &.transparent .search-box input::placeholder {
    color: color-mix(in srgb, var(--text-primary) 72%, transparent);
  }

  &.transparent .suggestions,
  &.transparent [role='menu'],
  &.transparent [role='dialog'] {
    text-shadow: none;
  }

  &.transparent .suggestions svg,
  &.transparent [role='menu'] svg,
  &.transparent [role='dialog'] svg {
    filter: none;
  }

  .start {
    position: relative;
    justify-self: start;
    display: flex;
    align-items: center;
    gap: 1.6rem;
  }

  /* Holds Logo + Skip navigation at the 4rem start row height so focused Skip aligns 12px from top and 6px after Logo. */
  .brand {
    position: relative;
    align-self: stretch;
    display: flex;
    align-items: center;
  }

  /* youtube.com's, measured on 2026-11-10: off the page until focused, then a 40 px pill 6 px after the logo and 12 px
     from the top, over whatever is there */
  .skip {
    position: absolute;
    top: -1000px;
    left: calc(100% + 0.6rem);
    z-index: 1;
    height: 4rem;
    padding: 0 1.4rem;
    border: 2px solid var(--text-primary);
    border-radius: 2rem;
    background: var(--bg-base);
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    white-space: nowrap;
    outline: none;
    cursor: pointer;
  }

  .skip:focus {
    top: 0.4rem;
  }

  .icon-button {
    flex: none;
    width: 4rem;
    height: 4rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    text-decoration: none;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .icon-button:hover {
    background: var(--bg-hover);
  }

  .icon-button:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: -2px;
  }

  .settings-link {
    position: relative;
  }

  .settings-link .kb-nav-hints {
    position: absolute;
    top: 3.2rem;
    gap: 0.1rem;
  }

  .settings-link kbd {
    min-width: 1.4rem;
    height: 1.4rem;
    padding: 0 0.2rem;
  }

  .back,
  .open-search {
    display: none;
    position: relative;
  }

  .open-search-kbd {
    position: absolute;
    right: 0.25rem;
    bottom: 0.25rem;
    padding: 0 0.28rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.35rem;
    background: var(--bg-base);
    color: var(--text-secondary);
    font-family: inherit;
    font-size: 0.95rem;
    font-weight: 600;
    line-height: 1.25;
    pointer-events: none;
  }

  .search-shortcut {
    margin-right: 0.4rem;
  }

  .search {
    display: flex;
    align-items: center;
    margin: 0 1.6rem;
    min-width: 0;
  }

  .search-box {
    flex: 1;
    /* Anchors the suggestion list, which hangs below the box rather than
       participating in the header's own row layout. */
    position: relative;
    display: flex;
    align-items: center;
    min-width: 0;
    height: 4rem;
    background: transparent;
    border: 1px solid var(--border);
    border-radius: 4rem;
    padding: 0 0.4rem 0 1.6rem;
    transition: border-color 0.15s ease;
  }

  .search-box.ee-search-dancing {
    border-color: var(--brand);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--brand) 28%, transparent);
    will-change: transform;
  }

  .search-icon {
    display: none;
    flex: none;
    margin-right: 1.2rem;
    color: var(--text-primary);
  }

  .search-box:focus-within .search-icon {
    display: block;
  }

  .clear {
    flex: none;
    width: 4rem;
    height: 3.8rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
  }

  .clear:hover {
    background: var(--bg-hover);
  }

  .search-box input:placeholder-shown ~ .clear {
    display: none;
  }

  .suggestions {
    position: absolute;
    top: calc(100% + 0.4rem);
    left: -1px;
    right: -1px;
    z-index: var(--z-popup);
    margin: 0;
    padding: 0.8rem 0;
    list-style: none;
    border-radius: 1.2rem;
    background: var(--bg-menu);
    box-shadow: 0 4px 32px rgba(0, 0, 0, 0.3);
    max-height: 60vh;
    overflow-y: auto;
  }

  .suggestion {
    display: block;
    padding: 0;
  }

  .suggestion:hover,
  .suggestion.active {
    background: var(--bg-hover);
  }

  .suggestion-link {
    display: flex;
    align-items: center;
    gap: 1.2rem;
    width: 100%;
    box-sizing: border-box;
    padding: 0.6rem 1.6rem;
    color: var(--text-primary);
    font-size: 1.6rem;
    text-decoration: none;
    cursor: pointer;
  }

  .entity {
    display: flex;
    flex-direction: column;
  }

  .entity-description {
    font-size: 1.2rem;
    line-height: 1.8rem;
    color: var(--text-secondary);
  }

  /* youtube.com's, measured on 2026-11-10: 30 px, its right edge 48 px in from the list's, a channel's round and any
     other's with 4 px corners */
  .entity-photo {
    flex: none;
    width: 3rem;
    height: 3rem;
    margin: 0 3.2rem 0 auto;
    border-radius: 0.4rem;
    object-fit: cover;
  }

  .entity-photo.channel {
    border-radius: 50%;
  }

  .search-box:focus-within {
    border-color: var(--accent-focus);
  }

  .search-box input {
    flex: 1;
    min-width: 0;
    background: transparent;
    border: none;
    outline: none;
    color: var(--text-primary);
    font-size: 1.6rem;
  }

  .search-box input::placeholder {
    color: var(--text-placeholder);
  }

  .search-button {
    flex: none;
    width: 3.6rem;
    height: 3.6rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .search-button:hover,
  .search-button:focus-visible {
    background: var(--bg-hover);
  }

  .search-button:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: -2px;
  }

  .end {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.8rem;
  }

  .sign-in {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    height: 3.6rem;
    padding: 0 1.5rem;
    border: 1px solid var(--border-strong);
    border-radius: 1.8rem;
    background: transparent;
    color: var(--accent);
    font-size: 1.4rem;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }

  .sign-in:hover {
    background: var(--accent-hover);
    border-color: transparent;
  }

  @media (pointer: coarse) {
    .sign-in {
      min-height: 4.4rem;
      border-radius: 2.2rem;
    }
  }

  .pending-bell,
  .pending-avatar {
    flex: none;
    width: 3.2rem;
    height: 3.2rem;
    border-radius: 50%;
    background: var(--bg-chip);
  }

  /* the bell's button is 4rem wide */
  .pending-bell {
    margin: 0 0.4rem;
  }

  @media (min-width: 657px) and (max-width: 1409px) {
    /* leaves room for all the buttons at the end, 29.6rem, so the search box stays centred down to 1280 px */
    grid-template-columns: 1fr minmax(0, 64rem) 1fr;

    .end {
      gap: 0.4rem;
    }

    .sign-in {
      padding: 0 1.2rem;
    }

    .sign-in svg {
      display: none;
    }
  }

  @media (min-width: 657px) and (max-width: 900px) {
    padding: 0 0.8rem;

    .start {
      gap: 0.8rem;
    }

    .search {
      margin: 0 0.8rem;
    }

    .search-box:focus-within .search-icon {
      display: none;
    }
  }

  /* youtube.com's narrow masthead, from the same width (measured 2026-11-09):
     the box gives way to a search icon that opens it across the whole row,
     behind a back button. */
  @media ${COMPACT_HEADER} {
    display: flex;
    padding: 0 0.8rem;

    .search {
      display: none;
    }

    .open-search {
      display: flex;
      margin-left: auto;
    }

    &.search-open .start,
    &.search-open .end,
    &.search-open .open-search {
      display: none;
    }

    &.search-open .back {
      display: flex;
    }

    &.search-open .search {
      display: flex;
      flex: 1;
      margin: 0 0 0 4rem;
    }
  }

  /* At 620 px wide or less FKN's bar folds to a handle at the middle of the top edge, so closed phone headers
     keep their center clear horizontally: the end's buttons close up, Sign in drops its icon, the extension offer
     is long hidden (extension-notice.tsx), and the steps below shrink the remaining icons. */
  @media (max-width: 620px) {
    .end {
      gap: 0;
    }

    .sign-in {
      padding: 0 1.2rem;
    }

    .sign-in svg {
      display: none;
    }
  }

  @media (max-width: 399px) {
    padding: 0 0.4rem;

    .start {
      gap: 0.4rem;
    }

    .icon-button,
    .end .bell {
      width: 3.2rem;
      height: 3.2rem;
    }

    .pending-bell {
      margin: 0;
    }

    .sign-in {
      padding: 0 0.8rem;
    }
  }

  /* also keeps every control inside a 320 px window less a classic scrollbar */
  @media (max-width: 340px) {
    padding: 0 0.2rem;

    .icon-button,
    .end .bell,
    .pending-bell {
      width: 2.8rem;
      height: 2.8rem;
    }

    .sign-in {
      font-size: 1.3rem;
    }
  }

  /* a phone with the browser's text at double size: the name gives way, never a button */
  @media (max-width: 15em) {
    .start, .brand, .brand > a { min-width: 0; }
    .brand > a { overflow: hidden; }
    .search-box { padding-left: 0.8rem; }
    .search-box .clear, .search-box:focus-within .search-icon { display: none; }
  }
`

const HeaderAccount = ({ compact }: { compact: boolean }) => {
  const [path] = useLocation()
  const session = useSession()
  // Reserve space for the bell and avatar only when there could be an account. A first visit can offer Sign in immediately.
  const mayHaveAccount = useExtensionExposed() || readSignedIn()
  const settingsChord = useSetting('keyboardNavigation') ? chordForRoute('/settings') : undefined
  const [retried, setRetried] = useState(false)
  const retry = session.retry
  const automatic = session.networkError && !retried
  // The header owns the single retry. The guide and every other session reader
  // subscribe to the same query and must not each schedule their own.
  useEffect(() => {
    if (!automatic || !retry) return
    const timer = setTimeout(() => {
      setRetried(true)
      retry()
    }, 1_000)
    return () => clearTimeout(timer)
  }, [automatic, retry])
  useEffect(() => {
    if (session.ready) checkSignInReturn(session.signedIn)
  }, [session.ready, session.signedIn])
  const retryCheck = !automatic ? retry : undefined
  const pending = !session.ready && !retryCheck && mayHaveAccount
  const signedIn = session.ready && session.signedIn && !retryCheck
  return (
    <>
      {pending ? <span className='pending-bell' aria-hidden='true' /> : signedIn ? <NotificationsMenu /> : undefined}
      {!compact && (
        <Link
          href='/settings'
          className='icon-button settings-link'
          aria-label='Settings'
          aria-description={settingsChord ? spokenShortcut(settingsChord.keys) : undefined}
          title='Settings'
        >
          <Settings size={24} filled={path === '/settings'} />
          {settingsChord && <Keycaps keys={settingsChord.keys} dataHint={settingsChord.shortcut} />}
        </Link>
      )}
      {pending
        ? <span className='pending-avatar' aria-hidden='true' />
        : signedIn
          ? <AccountMenu name={session.name} avatar={session.avatar} handle={session.handle} accounts={session.accounts} />
          : (
            <button
              type='button'
              className='sign-in'
              onClick={retryCheck ?? signIn}
              aria-label={retryCheck ? 'Retry account check' : undefined}
              title={retryCheck ? 'Retry account check' : undefined}
            >
              <Account size={24} />
              {retryCheck ? 'Retry' : 'Sign in'}
            </button>
          )}
    </>
  )
}

export const Header = ({ onMenu, onSkip, partyStore }: { onMenu?: () => void, onSkip?: () => void, partyStore?: PartyStore }) => {
  const [location, navigate] = useLocation()
  const search = useSearch()
  const ambientMode = useSetting('ambientMode')
  const kbNav = useSetting('keyboardNavigation')
  const isAmbientRoute = location === '/watch' || location.startsWith('/shorts/')
  const [atTop, setAtTop] = useState(() => typeof window === 'undefined' || window.scrollY <= 4)
  const headerRef = useRef<HTMLElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [typed, setTyped] = useState<string | undefined>(undefined)
  const [debounced, setDebounced] = useState('')
  const [suggestOpen, setSuggestOpen] = useState(false)
  const [searchFocused, setSearchFocused] = useState(false)
  const [activeSuggestion, setActiveSuggestion] = useState(-1)
  const searchOpen = useMobileSearchOpen()
  const [compact, setCompact] = useState(() => window.matchMedia(COMPACT_HEADER).matches)
  const [engineReady, setEngineReady] = useState(() => document.documentElement.dataset.engine === 'ready')
  const easterEggActive = useEasterEggHeaderActive()
  const savedSearchRef = useRef('')

  useLayoutEffect(() => {
    const input = inputRef.current
    if (!input) return
    if (!easterEggActive) return
    savedSearchRef.current = input.value
    input.value = 'darude sandstorm'
    setSuggestOpen(false)
    setActiveSuggestion(-1)
    return () => {
      if (input.value === 'darude sandstorm') {
        input.value = savedSearchRef.current
      }
    }
  }, [easterEggActive])

  useEffect(() => {
    if (location !== '/results') setMobileSearchOpen(false)
  }, [location])
  // over its results it is a part of the page, until it is written in again
  useBackCloses(searchOpen && (suggestOpen || location !== '/results'), () => setMobileSearchOpen(false))

  useEffect(() => () => {
    setMobileSearchOpen(false)
  }, [])

  useEffect(() => {
    if (!isAmbientRoute || !ambientMode) {
      setAtTop(false)
      return
    }
    const sync = () => setAtTop(window.scrollY <= 4)
    sync()
    window.addEventListener('scroll', sync, { passive: true })
    return () => window.removeEventListener('scroll', sync)
  }, [isAmbientRoute, ambientMode])

  useEffect(() => {
    if (engineReady) return
    const check = () => {
      if (document.documentElement.dataset.engine !== 'ready') return
      setEngineReady(true)
      observer.disconnect()
    }
    const observer = new MutationObserver(check)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-engine'] })
    check()
    return () => observer.disconnect()
  }, [engineReady])

  const focusSearch = useCallback(() => {
    if (window.matchMedia(COMPACT_HEADER).matches) {
      // Reveal the mobile search box synchronously before focus() so touch activation preserves the user gesture.
      headerRef.current?.classList.add('search-open')
      setMobileSearchOpen(true)
    }
    const input = inputRef.current
    if (!input) return false
    input.focus()
    return document.activeElement === input
  }, [])

  useEffect(() => registerHeaderSearchFocus(focusSearch), [focusSearch])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.defaultPrevented || isEasterEggHeaderActive()) return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      event.preventDefault()
      focusSearch()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [focusSearch])

  // m.youtube.com puts the caret in the box as it opens, where youtube.com's narrow window waits for a second tap
  useLayoutEffect(() => {
    if (searchOpen) inputRef.current?.focus()
  }, [searchOpen])

  // youtube.com closes the open bar once the window is wide enough for the box
  useEffect(() => {
    const narrow = window.matchMedia(COMPACT_HEADER)
    const onChange = () => {
      if (narrow.matches && headerRef.current?.querySelector('.settings-link:focus, .friends-button:focus')) {
        headerRef.current.querySelector<HTMLButtonElement>('button[aria-label="More"]')?.focus()
      }
      setCompact(narrow.matches)
      if (!narrow.matches) setMobileSearchOpen(false)
    }
    narrow.addEventListener('change', onChange)
    onChange()
    return () => narrow.removeEventListener('change', onChange)
  }, [])

  // src/engine/client.ts has no cancellation path for a non-segment call, so the debounce is load-bearing rather than a nicety
  useEffect(() => {
    if (typed === undefined) return
    const timer = setTimeout(() => setDebounced(readPartyLink(typed) ? '' : typed.trim()), SUGGEST_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [typed])

  const [{ data: suggestData }] = useQuery({
    query: SEARCH_SUGGESTIONS_QUERY,
    variables: { query: debounced },
    pause: !engineReady || debounced.length === 0 || !suggestOpen,
  })
  // urql keeps the last answer while the next is in flight, which keeps the list up between keystrokes as youtube.com's does; it keeps it for an emptied box too, so the length check closes the list there
  const suggestions = suggestOpen && debounced.length > 0 ? suggestData?.searchSuggestions ?? [] : []

  const currentQuery = new URLSearchParams(search).get('search_query') ?? undefined
  const hideShorts = useSetting('hideShorts')

  const closeSuggestions = () => {
    setSuggestOpen(false)
    setActiveSuggestion(-1)
    setTyped(undefined)
  }

  /** Opens what a link to YouTube or FTube names, or joins the party of one. False for any other text. */
  const openLink = (text: string) => {
    const party = readPartyLink(text)
    const path = party ? party.fallback : pathOfLink(text)
    const input = inputRef.current
    if (!(party || path) || !input || isEasterEggHeaderActive()) return false
    closeSuggestions()
    setMobileSearchOpen(false)
    input.value = ''
    // the keys are the player's now
    input.blur()
    if (party?.invite) void joinParty(party.invite)
    else if (path) navigate(path)
    else showToast(failMessage('invalid'))
    return true
  }

  const submitQuery = (query: string) => {
    if (isEasterEggHeaderActive()) return
    const trimmed = query.trim()
    if (!trimmed || openLink(trimmed)) return
    closeSuggestions()
    if (getSettings().logoClosesMiniplayer) closeInPageMiniplayer()
    navigate(searchQueryHref(trimmed, readSavedSearchFilters(), { hideShorts }))
  }

  const onSearchKeyDown = (event: TargetedKeyboardEvent<HTMLInputElement>) => {
    if (suggestions.length === 0) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      const next = activeSuggestion + step
      const wrapped = next < -1 ? suggestions.length - 1 : next >= suggestions.length ? -1 : next
      setActiveSuggestion(wrapped)
      if (inputRef.current) inputRef.current.value = wrapped === -1 ? typed ?? '' : suggestions[wrapped]?.query ?? ''
      return
    }
    if (event.key === 'Escape' && activeSuggestion !== -1) {
      event.preventDefault()
      setActiveSuggestion(-1)
      if (inputRef.current) inputRef.current.value = typed ?? ''
      return
    }
    if (event.key === 'Escape') setSuggestOpen(false)
  }

  const onClear = () => {
    if (isEasterEggHeaderActive()) return
    const input = inputRef.current
    if (!input) return
    input.value = ''
    setTyped('')
    setActiveSuggestion(-1)
    input.focus()
  }

  const onSubmit = (event: TargetedSubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isEasterEggHeaderActive()) return
    submitQuery(inputRef.current?.value ?? '')
  }

  const transparentHeader = isAmbientRoute && ambientMode && atTop && !searchOpen

  return (
    <header
      ref={headerRef}
      data-site-header=''
      css={style}
      className={[searchOpen ? 'search-open' : '', transparentHeader ? 'transparent' : ''].filter(Boolean).join(' ') || undefined}
    >
      <div className='start'>
        <button type='button' className='icon-button' aria-label='Guide' onClick={onMenu}>
          <Menu size={24} />
        </button>
        <div className='brand'>
          <Logo danceable />
          <button type='button' className='skip' onClick={onSkip}>Skip navigation</button>
        </div>
      </div>
      <button type='button' className='icon-button back' aria-label='Back' onClick={() => setMobileSearchOpen(false)}>
        <Back size={24} />
      </button>
      <form className='search' role='search' onSubmit={onSubmit}>
        <div className='search-box' ref={registerEasterEggSearchBox}>
          <Search className='search-icon' size={20} aria-hidden='true' />
          <input
            key={currentQuery ?? ''}
            ref={inputRef}
            name='search_query'
            /* `type='search'` renders a native clear affordance that steals the Escape key from the listbox */
            type='text'
            placeholder='Search'
            aria-label='Search'
            aria-keyshortcuts={kbNav ? GLOBAL_SHORTCUTS.search.ariaKeyShortcuts : undefined}
            defaultValue={currentQuery}
            readOnly={easterEggActive}
            autoComplete='off'
            role='combobox'
            aria-expanded={suggestions.length > 0}
            aria-controls='search-suggestions'
            aria-autocomplete='list'
            aria-activedescendant={activeSuggestion === -1 ? undefined : `suggestion-${activeSuggestion}`}
            onInput={(event: TargetedEvent<HTMLInputElement>) => {
              if (isEasterEggHeaderActive()) return
              setTyped(event.currentTarget.value)
              setSuggestOpen(true)
              setActiveSuggestion(-1)
            }}
            onFocus={() => {
              if (isEasterEggHeaderActive()) return
              setSuggestOpen(true)
              setSearchFocused(true)
            }}
            /* a blur that lands on a suggestion would close the list before the click resolves, so the commit runs on pointerdown below */
            onBlur={() => {
              setSearchFocused(false)
              setTimeout(() => setSuggestOpen(false), 120)
            }}
            onKeyDown={onSearchKeyDown}
            onPaste={(event: TargetedClipboardEvent<HTMLInputElement>) => {
              const { value, selectionStart, selectionEnd } = event.currentTarget
              // among other text it is part of a search
              const alone = selectionStart === 0 && selectionEnd === value.length
              if (alone && openLink(event.clipboardData?.getData('text') ?? '')) event.preventDefault()
            }}
          />
          {!easterEggActive && kbNav && !searchFocused && !(typed ?? currentQuery)
            ? <Keycaps keys={GLOBAL_SHORTCUTS.search.keys} dataHint='search' class='search-shortcut' />
            : undefined}
          <button type='button' className='clear' aria-label='Clear search query' onClick={onClear}>
            <Close size={24} />
          </button>
          <button type='submit' className='search-button' aria-label='Search'>
            <Search size={20} />
          </button>
          {suggestions.length > 0
            ? (
              <ul className='suggestions' id='search-suggestions' role='listbox'>
                {suggestions.map((suggestion, index) => {
                  const parts = splitSuggestion(typed ?? debounced, suggestion.query)
                  const query = suggestion.query.trim()
                  return (
                    <li
                      key={suggestion.query}
                      id={`suggestion-${index}`}
                      role='option'
                      aria-label={suggestion.query}
                      aria-selected={index === activeSuggestion}
                      className={index === activeSuggestion ? 'suggestion active' : 'suggestion'}
                      onMouseDown={(event: MouseEvent) => event.preventDefault()}
                    >
                      <Link
                        className='suggestion-link'
                        href={searchQueryHref(query, readSavedSearchFilters(), { hideShorts })}
                        tabIndex={-1}
                        onClick={closeSuggestions}
                      >
                        <Search size={16} />
                        {suggestion.name
                          ? (
                            <span className='entity'>
                              <b>{suggestion.name}</b>
                              {suggestion.description ? <span className='entity-description'>{suggestion.description}</span> : undefined}
                            </span>
                          )
                          : <span>{parts.typed}<b>{parts.completion}</b></span>}
                        {suggestion.photo
                          ? <img className={suggestion.channelId ? 'entity-photo channel' : 'entity-photo'} src={suggestion.photo} alt='' referrerpolicy='no-referrer' />
                          : undefined}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )
            : undefined}
        </div>
      </form>
      <button
        type='button'
        className='icon-button open-search'
        aria-label='Search'
        aria-keyshortcuts={kbNav ? GLOBAL_SHORTCUTS.search.ariaKeyShortcuts : undefined}
        onClick={() => setMobileSearchOpen(true)}
      >
        <Search size={24} />
        {kbNav ? <kbd className='open-search-kbd' aria-hidden='true' data-kb-nav-hint='search'>/</kbd> : undefined}
      </button>
      <div className='end'>
        <PartyPanelProvider store={partyStore}>
          <ExtensionNotice />
          <DownloadsMenu />
          <PartyWidget compact={compact} />
          <HeaderMenu compact={compact} />
        </PartyPanelProvider>
        <HeaderAccount compact={compact} />
      </div>
    </header>
  )
}

export default Header
