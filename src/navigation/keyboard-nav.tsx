import type { RefObject } from 'preact'
import type { KeyboardChordSpec, NavCandidate, NavDirection } from './spatial'

import { css } from '@emotion/react'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { useSearch } from 'wouter'

import { cameBack } from '../back-navigation'
import { useSetting } from '../settings'
import {
  availableChordsFor,
  cleanupTransientTabIndex,
  clearCardBackRestore,
  findSpatialTarget,
  GLOBAL_SHORTCUTS,
  hasOpenOverlay,
  isElementVisible,
  isTypingElement,
  KB_CARD_ATTR,
  KB_CARD_KEY_ATTR,
  KB_CARD_PRIMARY_ATTR,
  KB_NAV_FOCUS_ATTR,
  KEYBOARD_NAV_CHORDS,
  peekCardBackRestore,
  prepareTransientFocusable,
  recordCardBackRestore,
  setCardMenuReturnTarget,
} from './spatial'

export { findSpatialTarget, KB_NAV_FOCUS_ATTR, KEYBOARD_NAV_CHORDS }
export type { KeyboardChordSpec, NavCandidate, NavDirection }

const CHORD_TIMEOUT_MS = 2_500
const BACK_RESTORE_TIMEOUT_MS = 4_000
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
const WATCH_PLAYBACK_KEYS = new Set([
  ' ',
  'k',
  'j',
  'l',
  'm',
  'c',
  'f',
  't',
  'i',
  '<',
  '>',
  ',',
  '.',
  '+',
  '=',
  '-',
  '_',
  '?',
  'Home',
  'End',
  'N',
  'P',
])
const MODIFIER_ONLY_KEYS = new Set(['Shift', 'Control', 'Meta', 'Alt', 'CapsLock', 'NumLock', 'ScrollLock', 'Dead'])
const CUSTOM_ARROW_CONTROL_SELECTOR = '[role="slider"], [role="tablist"], [role="radiogroup"], [role="grid"], [role="separator"]'

const isOwnedArrowControl = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && Boolean(target.closest(CUSTOM_ARROW_CONTROL_SELECTOR))

const isFocusableCandidate = (element: HTMLElement): boolean => {
  if (element.tabIndex < 0) return false
  if ((element as HTMLButtonElement).disabled) return false
  return isElementVisible(element)
}

const isFullscreenActive = (): boolean => {
  const webkitDoc = document as Document & { webkitFullscreenElement?: Element | null }
  return Boolean(document.fullscreenElement ?? webkitDoc.webkitFullscreenElement)
}

const isWatchRoute = (path: string): boolean => path.startsWith('/watch')
const isShortsRoute = (path: string): boolean => path === '/shorts' || path.startsWith('/shorts/')

const currentRouteUrl = (): string => `${window.location.pathname}${window.location.search}`

const toRouteUrl = (pathname: string, search: string): string => {
  if (!search) return pathname
  return search.startsWith('?') ? `${pathname}${search}` : `${pathname}?${search}`
}

const findVisiblePlayerRoot = (): HTMLElement | null => {
  for (const node of document.querySelectorAll<HTMLElement>('[data-player-root]')) {
    if (isElementVisible(node)) return node
  }
  return null
}

const toNavRect = (element: HTMLElement) => {
  const rect = element.getBoundingClientRect()
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
  }
}

const collectFocusableCandidates = (
  root: ParentNode,
  excludeContainer?: Element | null,
): NavCandidate<HTMLElement>[] => {
  const candidates: NavCandidate<HTMLElement>[] = []
  const selector = `${FOCUSABLE_SELECTOR}, [${KB_CARD_ATTR}="true"]`
  for (const node of root.querySelectorAll<HTMLElement>(selector)) {
    if (excludeContainer?.contains(node)) continue
    if (node.hasAttribute(KB_CARD_ATTR)) {
      if (!isElementVisible(node)) continue
      candidates.push({ item: node, rect: toNavRect(node) })
      continue
    }
    const ownerCard = node.closest<HTMLElement>(`[${KB_CARD_ATTR}="true"]`)
    if (ownerCard && ownerCard !== root) continue
    if (!isFocusableCandidate(node)) continue
    candidates.push({ item: node, rect: toNavRect(node) })
  }
  return candidates
}

const resolveActiveNavigationElement = (active: HTMLElement | null): HTMLElement | null => {
  if (!active) return null
  if (active.hasAttribute(KB_CARD_ATTR)) return active
  return active.closest<HTMLElement>(`[${KB_CARD_ATTR}="true"]`) ?? active
}

const findCardPrimaryLink = (card: HTMLElement): HTMLAnchorElement | null =>
  card.querySelector<HTMLAnchorElement>(`[${KB_CARD_PRIMARY_ATTR}="true"]`)
  ?? card.querySelector<HTMLAnchorElement>('h3.title a[href], h2.title a[href]')
  ?? card.querySelector<HTMLAnchorElement>('a[href]:not([aria-hidden="true"])')

const findMatchingCard = (cardKey: string): HTMLElement | null => {
  for (const node of document.querySelectorAll<HTMLElement>(`[${KB_CARD_ATTR}="true"][${KB_CARD_KEY_ATTR}]`)) {
    if (node.getAttribute(KB_CARD_KEY_ATTR) === cardKey && isElementVisible(node)) return node
  }
  return null
}

const directionForKey = (key: string, allowLetters: boolean): NavDirection | undefined => {
  if (key === 'ArrowLeft' || (allowLetters && key === 'h')) return 'left'
  if (key === 'ArrowDown' || (allowLetters && key === 'j')) return 'down'
  if (key === 'ArrowUp' || (allowLetters && key === 'k')) return 'up'
  if (key === 'ArrowRight' || (allowLetters && key === 'l')) return 'right'
  return undefined
}

const chordStyle = css`
  position: fixed;
  right: 1.6rem;
  bottom: 1.6rem;
  z-index: calc(var(--z-toast, 2400) - 10);
  display: flex;
  flex-direction: column;
  gap: 0.8rem;
  max-width: min(38rem, calc(100vw - 3.2rem));
  max-height: calc(100vh - 3.2rem);
  overflow-y: auto;
  padding: 1rem 1.2rem;
  border: 1px solid var(--border-strong);
  border-radius: 1rem;
  background: var(--bg-menu);
  color: var(--text-primary);
  box-shadow: var(--shadow-menu);
  font-size: 1.3rem;
  line-height: 1.8rem;

  .chord-header {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    font-weight: 600;
  }

  .chord-cancel {
    margin-left: auto;
    font-size: 1.15rem;
    font-weight: 400;
    color: var(--text-secondary);
  }

  .chord-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.4rem 1.4rem;
  }

  @media (max-width: 420px) {
    .chord-grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  .chord-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    min-width: 0;
  }

  .chord-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-secondary);
  }

  kbd {
    flex: none;
    min-width: 1.9rem;
    height: 2rem;
    padding: 0 0.5rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px solid var(--border-strong);
    border-radius: 0.4rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.15rem;
    font-weight: 600;
    line-height: 1;
  }
`

const playerHintStyle = css`
  position: fixed;
  right: 1.6rem;
  bottom: 1.6rem;
  z-index: calc(var(--z-toast, 2400) - 20);
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  max-width: calc(100vw - 3.2rem);
  padding: 0.5rem 0.9rem;
  border: 1px solid var(--border-strong);
  border-radius: 0.8rem;
  background: var(--bg-menu);
  color: var(--text-secondary);
  box-shadow: var(--shadow-menu);
  font-size: 1.25rem;
  line-height: 1.6rem;
  pointer-events: none;

  kbd {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0.1rem 0.45rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.4rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.1rem;
    font-weight: 600;
    line-height: 1.4;
  }
`

/**
 * Handles opt-in (`settings.keyboardNavigation`) spatial navigation, single-stop card movement (`h/j/k/l`), `g`
 * quick-jump chords, contextual Watch `Esc` exit cue, and Back scroll/focus restoration.
 */
export const KeyboardNavigationHost = (
  { location, navigate, pageRef, onOpenGuide }: {
    location: string
    navigate: (to: string) => void
    pageRef: RefObject<HTMLDivElement>
    onOpenGuide: () => void
  },
) => {
  const search = useSearch()
  const enabled = useSetting('keyboardNavigation')
  const hideShorts = useSetting('hideShorts')
  const [pendingPrefix, setPendingPrefix] = useState<'g' | undefined>(undefined)
  const [chordHasPlayer, setChordHasPlayer] = useState(false)
  const [showWatchEscapeHint, setShowWatchEscapeHint] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pendingRef = useRef<'g' | undefined>(undefined)
  const markedRef = useRef<HTMLElement | null>(null)
  const latestRef = useRef({ enabled, location, navigate, onOpenGuide, hideShorts })
  latestRef.current = { enabled, location, navigate, onOpenGuide, hideShorts }

  const clearMarkedFocus = useCallback(() => {
    const marked = markedRef.current
    if (!marked) return
    marked.removeAttribute(KB_NAV_FOCUS_ATTR)
    cleanupTransientTabIndex(marked)
    markedRef.current = null
  }, [])

  const evaluateWatchEscapeHint = useCallback(() => {
    if (!latestRef.current.enabled || !isWatchRoute(latestRef.current.location) || pendingRef.current !== undefined) {
      setShowWatchEscapeHint(false)
      return
    }
    if (
      isFullscreenActive()
      || hasOpenOverlay()
      || Boolean(document.querySelector('[data-filmstrip="true"]'))
      || isTypingElement(document.activeElement)
    ) {
      setShowWatchEscapeHint(false)
      return
    }
    const playerRoot = findVisiblePlayerRoot()
    if (!playerRoot) {
      setShowWatchEscapeHint(false)
      return
    }
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const insidePlayer = !active
      || active === document.body
      || active === document.documentElement
      || playerRoot.contains(active)
    if (!insidePlayer) {
      setShowWatchEscapeHint(false)
      return
    }
    const watchScope = pageRef.current ?? document.querySelector('main') ?? document.body
    const outerCandidates = collectFocusableCandidates(watchScope, playerRoot)
    setShowWatchEscapeHint(outerCandidates.length > 0)
  }, [pageRef])

  const focusMarked = useCallback((element: HTMLElement | null, options: { preventScroll?: boolean } = {}) => {
    if (!element) return false
    clearMarkedFocus()
    prepareTransientFocusable(element)
    element.setAttribute(KB_NAV_FOCUS_ATTR, 'true')
    markedRef.current = element
    element.focus({ preventScroll: options.preventScroll ?? false })
    if (!options.preventScroll) {
      element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    evaluateWatchEscapeHint()
    return true
  }, [clearMarkedFocus, evaluateWatchEscapeHint])

  const clearChord = useCallback(() => {
    if (timerRef.current !== undefined) {
      clearTimeout(timerRef.current)
      timerRef.current = undefined
    }
    pendingRef.current = undefined
    setPendingPrefix(undefined)
  }, [])

  // Record originating card stop & scroll position before wouter handles a card link click.
  useEffect(() => {
    const onClickCapture = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
      if (!(event.target instanceof Element)) return
      const anchor = event.target.closest<HTMLAnchorElement>('a[href]')
      if (!anchor) return
      const href = anchor.getAttribute('href')
      if (!href || !href.startsWith('/')) return
      const card = anchor.closest<HTMLElement>(`[${KB_CARD_ATTR}="true"][${KB_CARD_KEY_ATTR}]`)
      const cardKey = card?.getAttribute(KB_CARD_KEY_ATTR)
      if (!cardKey) return
      recordCardBackRestore(currentRouteUrl(), { cardKey, scrollY: window.scrollY })
    }
    document.addEventListener('click', onClickCapture, true)
    return () => document.removeEventListener('click', onClickCapture, true)
  }, [])

  useEffect(() => {
    window.addEventListener('popstate', clearChord)
    return () => window.removeEventListener('popstate', clearChord)
  }, [clearChord])

  // Keep contextual Watch Esc cue reactive as Watch controls/player/overlays mount or focus shifts.
  useEffect(() => {
    if (!enabled || !isWatchRoute(location)) {
      setShowWatchEscapeHint(false)
      return undefined
    }
    evaluateWatchEscapeHint()
    const syncAsync = () => queueMicrotask(evaluateWatchEscapeHint)
    const scope = pageRef.current ?? document.body
    const observer = new MutationObserver(evaluateWatchEscapeHint)
    observer.observe(scope, { childList: true, subtree: true })
    document.addEventListener('fullscreenchange', evaluateWatchEscapeHint)
    document.addEventListener('webkitfullscreenchange', evaluateWatchEscapeHint)
    window.addEventListener('focus', evaluateWatchEscapeHint)
    document.addEventListener('keydown', syncAsync, true)
    return () => {
      observer.disconnect()
      document.removeEventListener('fullscreenchange', evaluateWatchEscapeHint)
      document.removeEventListener('webkitfullscreenchange', evaluateWatchEscapeHint)
      window.removeEventListener('focus', evaluateWatchEscapeHint)
      document.removeEventListener('keydown', syncAsync, true)
    }
  }, [enabled, location, pageRef, evaluateWatchEscapeHint])

  // Wait until both `location` and `search` match `window.location` so an intermediate `/watch` render with cleared
  // `search` cannot clear focus or consume the back-restore snapshot before the returning feed route commits.
  const reactRouteUrl = toRouteUrl(location, search)
  useEffect(() => {
    const browserUrl = currentRouteUrl()
    if (reactRouteUrl !== browserUrl) return undefined

    clearMarkedFocus()
    evaluateWatchEscapeHint()

    if (!enabled || !cameBack()) return undefined
    const pending = peekCardBackRestore(browserUrl)
    if (!pending) return undefined

    let settled = false
    const cleanups: (() => void)[] = []

    const stop = (consume: boolean) => {
      if (settled) return
      settled = true
      if (consume) clearCardBackRestore(browserUrl)
      for (const cleanup of cleanups) cleanup()
      document.removeEventListener('pointerdown', cancelOnInput, true)
      document.removeEventListener('keydown', cancelOnInput, true)
      window.removeEventListener('wheel', cancelOnInput, true)
    }

    const cancelOnInput = () => stop(true)

    const attempt = () => {
      if (settled) return false
      const target = findMatchingCard(pending.cardKey)
      if (!target) return false
      stop(true)
      window.scrollTo(0, pending.scrollY)
      focusMarked(target, { preventScroll: true })
      const rect = target.getBoundingClientRect()
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
      return true
    }

    if (attempt()) return undefined

    document.addEventListener('pointerdown', cancelOnInput, true)
    document.addEventListener('keydown', cancelOnInput, true)
    window.addEventListener('wheel', cancelOnInput, true)
    const observer = new MutationObserver(() => {
      attempt()
    })
    observer.observe(pageRef.current ?? document.body, { childList: true, subtree: true })
    const frame = requestAnimationFrame(() => {
      attempt()
    })
    const timer = setTimeout(() => stop(true), BACK_RESTORE_TIMEOUT_MS)
    cleanups.push(
      () => observer.disconnect(),
      () => cancelAnimationFrame(frame),
      () => clearTimeout(timer),
    )

    return () => stop(false)
  }, [enabled, reactRouteUrl, pageRef, clearMarkedFocus, evaluateWatchEscapeHint, focusMarked])

  useEffect(() => {
    if (!enabled) {
      clearMarkedFocus()
      clearChord()
      setShowWatchEscapeHint(false)
    } else {
      evaluateWatchEscapeHint()
    }
  }, [enabled, clearMarkedFocus, clearChord, evaluateWatchEscapeHint])

  useEffect(() => {
    const startChord = () => {
      if (timerRef.current !== undefined) clearTimeout(timerRef.current)
      setChordHasPlayer(Boolean(findVisiblePlayerRoot()))
      pendingRef.current = 'g'
      setPendingPrefix('g')
      setShowWatchEscapeHint(false)
      timerRef.current = setTimeout(() => {
        timerRef.current = undefined
        pendingRef.current = undefined
        setPendingPrefix(undefined)
        evaluateWatchEscapeHint()
      }, CHORD_TIMEOUT_MS)
    }

    const runChordAction = (spec: KeyboardChordSpec) => {
      const { navigate: nav, onOpenGuide: openGuide } = latestRef.current
      if (spec.route) {
        clearMarkedFocus()
        nav(spec.route)
        return
      }
      if (spec.action === 'search') {
        clearMarkedFocus()
        const input = document.querySelector<HTMLInputElement>('header form[role="search"] input[name="search_query"]')
        input?.focus()
        return
      }
      if (spec.action === 'guide') {
        const findGuideTarget = () =>
          document.querySelector<HTMLElement>('nav[aria-label="Guide"] a[href], nav[aria-label="Guide"] button:not([disabled])')
        const existing = findGuideTarget()
        if (existing) {
          focusMarked(existing)
          return
        }
        openGuide()
        requestAnimationFrame(() => {
          focusMarked(findGuideTarget())
        })
        return
      }
      if (spec.action === 'player') {
        const playerRoot = findVisiblePlayerRoot()
        if (!playerRoot) return
        const innerTarget = collectFocusableCandidates(playerRoot)[0]?.item
        if (innerTarget) {
          focusMarked(innerTarget)
          return
        }
        focusMarked(playerRoot)
      }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (!latestRef.current.enabled) return
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
      if (isFullscreenActive() || isTypingElement(event.target) || hasOpenOverlay()) return

      const key = event.key
      const currentPath = latestRef.current.location
      const isWatch = isWatchRoute(currentPath)
      const isShorts = isShortsRoute(currentPath)
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const playerRoot = isWatch ? findVisiblePlayerRoot() : null
      const insidePlayer = Boolean(isWatch && (
        !active
        || active === document.body
        || active === document.documentElement
        || playerRoot?.contains(active)
      ))

      if (pendingRef.current === 'g') {
        if (MODIFIER_ONLY_KEYS.has(key)) return
        clearChord()
        if (key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          evaluateWatchEscapeHint()
          return
        }
        const available = availableChordsFor({
          hideShorts: latestRef.current.hideShorts,
          hasPlayer: Boolean(findVisiblePlayerRoot()),
        })
        const match = available.find((item) => item.key === key.toLowerCase())
        if (match) {
          event.preventDefault()
          event.stopPropagation()
          runChordAction(match)
        } else {
          event.preventDefault()
          event.stopPropagation()
          evaluateWatchEscapeHint()
        }
        return
      }

      if (key.toLowerCase() === 'g' && !event.shiftKey) {
        event.preventDefault()
        event.stopPropagation()
        startChord()
        return
      }

      if (isWatch && insidePlayer) {
        if (key === 'Escape') {
          const watchScope = pageRef.current ?? document.querySelector('main') ?? document.body
          const outerCandidates = collectFocusableCandidates(watchScope, playerRoot)
          if (outerCandidates.length > 0) {
            event.preventDefault()
            event.stopPropagation()
            focusMarked(outerCandidates[0]!.item)
          }
        }
        return
      }

      if (key === 'Enter' && !event.shiftKey && active?.hasAttribute(KB_CARD_ATTR) && active.tagName !== 'A' && active.tagName !== 'BUTTON') {
        const primary = findCardPrimaryLink(active)
        if (primary) {
          event.preventDefault()
          event.stopPropagation()
          const cardKey = active.getAttribute(KB_CARD_KEY_ATTR)
          if (cardKey) recordCardBackRestore(currentRouteUrl(), { cardKey, scrollY: window.scrollY })
          primary.click()
        }
        return
      }

      if (key.toLowerCase() === GLOBAL_SHORTCUTS.cardActions.key && !event.shiftKey) {
        const card = active?.closest<HTMLElement>(`[${KB_CARD_ATTR}="true"]`)
        const moreBtn = card?.querySelector<HTMLButtonElement>('button.more:not([disabled])')
        if (card && moreBtn && isElementVisible(moreBtn)) {
          event.preventDefault()
          event.stopPropagation()
          setCardMenuReturnTarget(moreBtn, card)
          moreBtn.click()
        }
        return
      }

      if (isWatch && (WATCH_PLAYBACK_KEYS.has(key) || /^[0-9]$/.test(key))) {
        return
      }

      const mainEl = document.querySelector('main')
      const insideMainOrBody = !active || active === document.body || active === document.documentElement || Boolean(mainEl?.contains(active))
      if (isShorts && insideMainOrBody && (key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight' || key === ' ' || key === 'k' || key === 'm' || key === 'c' || key === 'f')) {
        return
      }

      if (isOwnedArrowControl(event.target)) {
        return
      }

      const direction = directionForKey(key, !isWatch && !isShorts)
      if (!direction) return

      const candidates = collectFocusableCandidates(document)
      if (candidates.length === 0) return

      const resolvedActive = resolveActiveNavigationElement(active)
      const activeCandidate = resolvedActive ? candidates.find((entry) => entry.item === resolvedActive) : undefined
      if (!activeCandidate) {
        const scope = pageRef.current ?? document.querySelector('main') ?? document
        const preferred = collectFocusableCandidates(scope)[0] ?? candidates[0]
        if (preferred) {
          event.preventDefault()
          event.stopPropagation()
          focusMarked(preferred.item)
        }
        return
      }

      const inGuideNav = Boolean(resolvedActive?.closest('nav[aria-label="Guide"]'))
      const inMainContent = Boolean(resolvedActive?.closest('main'))
      let pool = candidates.filter((entry) => entry.item !== activeCandidate.item)
      if (direction === 'up' || direction === 'down') {
        if (inGuideNav) {
          pool = pool.filter((entry) => entry.item.closest('nav[aria-label="Guide"]') !== null)
        } else if (inMainContent) {
          pool = pool.filter((entry) => entry.item.closest('nav[aria-label="Guide"]') === null)
        }
      }

      const nextTarget = findSpatialTarget(
        activeCandidate.rect,
        pool,
        direction,
      )
      if (nextTarget) {
        event.preventDefault()
        event.stopPropagation()
        focusMarked(nextTarget)
      }
    }

    const onPointerDown = () => {
      if (!latestRef.current.enabled) return
      clearMarkedFocus()
      clearChord()
      queueMicrotask(evaluateWatchEscapeHint)
    }

    const onFocusIn = (event: FocusEvent) => {
      if (!latestRef.current.enabled) return
      const target = event.target instanceof HTMLElement ? event.target : null
      if (markedRef.current && target !== markedRef.current) {
        clearMarkedFocus()
      }
      if (!markedRef.current && target?.getAttribute(KB_NAV_FOCUS_ATTR) === 'true') {
        markedRef.current = target
      }
      evaluateWatchEscapeHint()
    }

    const onBlur = () => {
      if (!latestRef.current.enabled) return
      clearChord()
      setShowWatchEscapeHint(false)
    }

    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('focusin', onFocusIn, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('blur', onBlur)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('focusin', onFocusIn, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('blur', onBlur)
      clearMarkedFocus()
      clearChord()
    }
  }, [pageRef, clearMarkedFocus, clearChord, evaluateWatchEscapeHint, focusMarked])

  if (!enabled) return null

  if (pendingPrefix === 'g') {
    const chords = availableChordsFor({ hideShorts, hasPlayer: chordHasPlayer })
    return (
      <div css={chordStyle} data-kb-nav-chord={pendingPrefix}>
        <span className='sr-only' role='status' aria-live='polite'>Go to, waiting for key</span>
        <div className='chord-header'>
          <span>Go to</span>
          <kbd>{pendingPrefix.toUpperCase()}</kbd>
          <span className='chord-cancel'>Esc to cancel</span>
        </div>
        <div className='chord-grid'>
          {chords.map((spec) => (
            <div className='chord-item' key={spec.key}>
              <span className='chord-label'>{spec.shortLabel}</span>
              <kbd>{spec.keys[1]}</kbd>
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (showWatchEscapeHint) {
    return (
      <div css={playerHintStyle} role='status' aria-live='polite' data-kb-nav-player-hint='true'>
        <kbd>Esc</kbd>
        <span>Leave player</span>
      </div>
    )
  }

  return null
}

export default KeyboardNavigationHost
