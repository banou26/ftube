import type { RefObject } from 'preact'

import { css } from '@emotion/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Link } from 'wouter'

import { isPlainHomeClick, requestHomeRefresh } from '../home-refresh'
import { hasOpenOverlay, isTypingElement } from '../navigation/spatial'
import { getFullscreenElement, subscribeFullscreen } from '../player/fullscreen'
import { focusHeaderSearch, setMobileSearchOpen, useMobileSearchOpen } from './mobile-search'
import { Home, Library, Search, Shorts, Subscriptions } from './symbols'

/** The overlay guide breakpoint, including phones rotated to landscape. */
export const PHONE_VIEWPORT = '(max-width: 792px), (pointer: coarse) and (max-width: 999px) and (max-height: 500px)'

/** A phone held sideways, which has room for a video alone. Held upright none is that wide, also when its keyboard makes the window low. */
export const PHONE_SIDEWAYS = '(pointer: coarse) and (min-width: 500px) and (max-width: 999px) and (max-height: 440px)'

const style = css`
  position: fixed;
  z-index: var(--z-guide);
  inset: auto 0 0;
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  padding-inline: max(env(safe-area-inset-left, 0px), env(safe-area-inset-right, 0px));
  padding-bottom: env(safe-area-inset-bottom, 0px);
  background: var(--bg-base);
  box-shadow: 0 -1px var(--border-subtle);
  color: var(--text-secondary);

  a, button {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-direction: column;
    gap: 0.2rem;
    padding: 0.4rem 0;
    min-height: 5.6rem;
    background: none;
    color: inherit;
    border: 0;
    font-size: min(1.1rem, 5.6vw);
    font-weight: 500;
    line-height: 1.4rem;
    cursor: pointer;
    touch-action: manipulation;
  }

  .symbol {
    display: grid;
    place-items: center;
    width: min(5.6rem, 90%);
    height: 2.8rem;
    border-radius: 2rem;
  }

  /* the last place is the button's of a party's chat (party-chat.tsx) */
  html:has([data-party-chat-root]) & {
    padding-right: calc(min(5.6rem, 100vw / 6) + env(safe-area-inset-right, 0px));

    a, button { font-size: min(1.1rem, 4.6vw); }
  }

  :is(a, button):hover .symbol { background: var(--bg-hover); }
  :is(a, button):focus-visible { outline: 2px solid var(--accent-focus); outline-offset: -2px; }
  [aria-current] { color: var(--text-primary); font-weight: 600; }
  [aria-current] .symbol {
    background: color-mix(in srgb, var(--brand) 14%, var(--bg-base));
    color: var(--brand);
  }

  @media (max-height: 500px) {
    a, button { min-height: 4.6rem; gap: 0; padding-block: 0.2rem; }
  }
`

const swipeSurface = (target: EventTarget | null, page: HTMLElement) => {
  if (!(target instanceof Element) || target.closest(
    'button, input, select, textarea, form, [contenteditable], [role="slider"], [role="tablist"], [data-player-root], [data-short-id]',
  )) return false
  for (let node: Element | null = target; node && node !== page; node = node.parentElement) {
    if (node.scrollWidth > node.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(node).overflowX)) return false
  }
  return true
}

/** A quick right swipe near the left edge opens the guide at Explore. Leave native edge navigation and scrolling alone. */
export const useExploreSwipe = (pageRef: RefObject<HTMLElement | null>, enabled: boolean, onExplore: () => void) => {
  useEffect(() => {
    const page = pageRef.current
    if (!enabled || !page) return
    let start: { x: number, y: number, time: number } | undefined
    const cancel = () => { start = undefined }
    const begin = (event: TouchEvent) => {
      cancel()
      const touch = event.touches[0]
      if (!touch || event.touches.length !== 1 || touch.clientX < 16 || touch.clientX > 88) return
      if (isTypingElement(document.activeElement) || hasOpenOverlay() || getFullscreenElement()) return
      if (!swipeSurface(event.target, page)) return
      start = { x: touch.clientX, y: touch.clientY, time: event.timeStamp }
    }
    const end = (event: TouchEvent) => {
      const origin = start
      cancel()
      const touch = event.changedTouches[0]
      if (!touch || !origin || event.touches.length || event.timeStamp - origin.time > 550) return
      const dx = touch.clientX - origin.x
      if (dx >= 72 && dx > Math.abs(touch.clientY - origin.y) * 2 && !hasOpenOverlay()) onExplore()
    }
    page.addEventListener('touchstart', begin, { passive: true })
    page.addEventListener('touchend', end, { passive: true })
    page.addEventListener('touchcancel', cancel)
    page.addEventListener('scroll', cancel, true)
    window.addEventListener('scroll', cancel)
    return () => {
      page.removeEventListener('touchstart', begin)
      page.removeEventListener('touchend', end)
      page.removeEventListener('touchcancel', cancel)
      page.removeEventListener('scroll', cancel, true)
      window.removeEventListener('scroll', cancel)
    }
  }, [enabled, pageRef, onExplore])
}

const activeDestination = (path: string) => {
  if (path === '/') return 'Home'
  if (path === '/shorts' || path.startsWith('/shorts/')) return 'Shorts'
  if (path === '/results') return 'Search'
  if (path === '/feed/channels' || path === '/feed/subscriptions' || path === '/feed/groups' || path.startsWith('/feed/groups/')) return 'Subs'
  if (['/feed/you', '/feed/history', '/feed/playlists', '/feed/clips', '/playlist', '/downloads'].includes(path)) return 'Library'
}

/**
 * Direct browsing links alongside the existing header search, with no separate account or search state. It also tells the styles of
 * a keyboard on the screen, hidden too, as on a tablet, by `data-phone-keyboard` and `--phone-keyboard-height`.
 */
export const PhoneNavigation = ({ path, hideShorts, hidden }: { path: string, hideShorts: boolean, hidden: boolean }) => {
  const bar = useRef<HTMLElement>(null)
  const searchOpen = useMobileSearchOpen()
  const [obscured, setObscured] = useState(false)
  const gone = hidden || obscured
  const [searchFocused, setSearchFocused] = useState(false)
  const active = searchOpen || searchFocused ? 'Search' : activeDestination(path)

  useLayoutEffect(() => {
    const viewport = window.visualViewport
    const page = document.documentElement
    const root = page.style
    // iOS draws a bar over its keyboard, which Safari often stops counting once the address above it is gone (27.2, 2026-12-26)
    const isIos = CSS.supports('-webkit-touch-callout', 'none')
    let covered = 0
    const update = () => {
      const below = viewport?.scale === 1 ? window.innerHeight - viewport.height : 0
      const keyboard = below > 100 && isTypingElement(document.activeElement)
      covered = keyboard ? Math.max(below, isIos ? covered : 0) : 0
      // A software keyboard can cover the fixed dock without resizing the layout viewport.
      if (keyboard) root.setProperty('--phone-keyboard-height', `${Math.max(0, covered - viewport!.offsetTop)}px`)
      else root.removeProperty('--phone-keyboard-height')
      page.toggleAttribute('data-phone-keyboard', keyboard)
      setSearchFocused(Boolean(document.activeElement?.matches('header [name="search_query"]')))
      setObscured(Boolean(getFullscreenElement() || keyboard))
    }
    update()
    const unsubscribe = subscribeFullscreen(update)
    viewport?.addEventListener('resize', update)
    viewport?.addEventListener('scroll', update)
    document.addEventListener('focusin', update)
    document.addEventListener('focusout', update)
    return () => {
      unsubscribe()
      viewport?.removeEventListener('resize', update)
      viewport?.removeEventListener('scroll', update)
      root.removeProperty('--phone-keyboard-height')
      page.removeAttribute('data-phone-keyboard')
      document.removeEventListener('focusin', update)
      document.removeEventListener('focusout', update)
    }
  }, [])

  useLayoutEffect(() => {
    const nav = bar.current
    if (!nav) return
    // The dock also reads this inset in pixels to constrain keyboard, drag and resize positions.
    const root = document.documentElement.style
    const measure = () => root.setProperty('--phone-bar-height', `${nav.offsetHeight}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(nav, { box: 'border-box' })
    return () => {
      observer.disconnect()
      root.removeProperty('--phone-bar-height')
    }
  }, [gone])

  if (gone) return null
  const link = (label: string, href: string, Icon: typeof Home) => (
    <Link
      href={href}
      aria-current={active === label ? 'page' : undefined}
      onClick={(event: MouseEvent) => {
        if (!event.button && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) setMobileSearchOpen(false)
        if (href === '/' && isPlainHomeClick(event, path) && !window.location.search) {
          event.preventDefault()
          requestHomeRefresh()
        }
      }}
    >
      <span className='symbol' aria-hidden='true'><Icon size={24} filled={active === label} /></span>
      {label}
    </Link>
  )
  return (
    <nav ref={bar} css={style} aria-label='Phone navigation' data-phone-bar=''>
      {link('Home', '/', Home)}
      {!hideShorts && link('Shorts', '/shorts', Shorts)}
      <button
        type='button'
        aria-label='Search FTube'
        aria-current={active === 'Search' ? 'page' : undefined}
        onKeyDown={(event: KeyboardEvent) => { if (event.key === ' ') event.stopPropagation() }}
        onClick={focusHeaderSearch}
      >
        <span className='symbol' aria-hidden='true'><Search size={24} filled={active === 'Search'} /></span>
        Search
      </button>
      {link('Subs', '/feed/subscriptions', Subscriptions)}
      {link('Library', '/feed/you', Library)}
    </nav>
  )
}
