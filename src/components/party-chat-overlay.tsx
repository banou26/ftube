import type { PartyChatSettingsStore, PartyOverlayMotion, PartyViewportObstacle, ViewportBounds } from '../party/over-screen'
import type { PartyStore } from '../party'
import type { Participant } from '../social'

import { css, keyframes } from '@emotion/react'
import { createPortal } from 'preact/compat'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { party } from '../party'
import {
  computePartyMaxVisibleItems,
  computePartyViewportRegion,
  formatPartyOverlayText,
  PARTY_OVERLAY_MAX_EMOJIS,
  PARTY_OVERLAY_MAX_TEXT_CHARS,
  partyChatSettings,
  partySenderLabel,
  shouldProjectPartyMessage,
  shouldShowPartyOverScreen,
  usePartyChatOpen,
  usePartyChatSettings,
} from '../party/over-screen'
import { useParty, usePartyMessages, usePartyPresence } from '../party/use-party'
import { useReducedMotion } from '../player/ambient-glow'
import { getFullscreenElement, subscribeFullscreen } from '../player/fullscreen'
import { useSetting } from '../settings'
import { classifyChatMessage } from './over-screen-messages'
import { PartyAvatar } from './party-avatar'

type PartyOverlayItem = {
  key: number
  id: string
  authorName: string
  participant?: Participant
  displayText: string
  isEmojiOnly: boolean
  isPreview: boolean
  durationMs: number
}

const slideInLeft = keyframes`
  0% { opacity: 0; transform: translate3d(-24px, 0, 0); }
  12% { opacity: 1; transform: translate3d(0, 0, 0); }
  88% { opacity: 1; transform: translate3d(0, 0, 0); }
  100% { opacity: 0; transform: translate3d(-14px, 0, 0); }
`

const slideInRight = keyframes`
  0% { opacity: 0; transform: translate3d(24px, 0, 0); }
  12% { opacity: 1; transform: translate3d(0, 0, 0); }
  88% { opacity: 1; transform: translate3d(0, 0, 0); }
  100% { opacity: 0; transform: translate3d(14px, 0, 0); }
`

const slideInCenter = keyframes`
  0% { opacity: 0; transform: translate3d(0, 12px, 0); }
  12% { opacity: 1; transform: translate3d(0, 0, 0); }
  88% { opacity: 1; transform: translate3d(0, 0, 0); }
  100% { opacity: 0; transform: translate3d(0, -8px, 0); }
`

const fadeBubble = keyframes`
  0% { opacity: 0; transform: translate3d(0, 4px, 0); }
  12% { opacity: 1; transform: translate3d(0, 0, 0); }
  88% { opacity: 1; transform: translate3d(0, 0, 0); }
  100% { opacity: 0; transform: translate3d(0, -4px, 0); }
`

const popBubble = keyframes`
  0% { opacity: 0; transform: scale(0.84); }
  14% { opacity: 1; transform: scale(1.04); }
  26% { transform: scale(1); }
  88% { opacity: 1; transform: scale(1); }
  100% { opacity: 0; transform: scale(0.95); }
`

const overlayCss = css`
  position: fixed;
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  overflow: hidden;
  pointer-events: none;
  user-select: none;
  z-index: calc(var(--z-popup, 2200) - 10);

  &[data-overlay-position='top'] {
    justify-content: flex-start;
  }

  &[data-overlay-position='bottom'] {
    justify-content: flex-end;
  }

  &[data-overlay-align='left'] {
    align-items: flex-start;
  }

  &[data-overlay-align='center'] {
    align-items: center;
  }

  &[data-overlay-align='right'] {
    align-items: flex-end;
  }

  .party-overlay-item {
    display: inline-flex;
    align-items: center;
    gap: 0.55rem;
    max-width: min(100%, 44rem);
    padding: 0.38em 0.72em;
    border-radius: 1.4rem;
    border: 1px solid rgba(255, 255, 255, 0.16);
    color: #ffffff;
    font-weight: 600;
    line-height: 1.25;
    white-space: normal;
    overflow-wrap: anywhere;
    word-break: break-word;
    text-shadow: 0 1px 4px rgba(0, 0, 0, 0.9);
    animation-fill-mode: forwards;
    animation-timing-function: ease-out;
    will-change: transform, opacity;
  }

  .party-overlay-item.emoji-only {
    gap: 0.35em;
    padding: 0.15em 0.25em;
    border-color: transparent;
    background: transparent;
    box-shadow: none;
    filter: drop-shadow(0 3px 10px rgba(0, 0, 0, 0.55));
  }

  .party-overlay-author {
    font-size: 0.78em;
    font-weight: 700;
    color: rgba(255, 255, 255, 0.86);
    flex-shrink: 0;
  }

  .party-overlay-emoji-author {
    font-size: 0.54em;
    padding: 0.16em 0.5em;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.16);
    color: #ffffff;
  }

  .party-overlay-item.motion-fade {
    animation-name: ${fadeBubble};
  }

  .party-overlay-item.motion-pop {
    animation-name: ${popBubble};
  }

  &[data-overlay-align='left'] .party-overlay-item.motion-slide {
    animation-name: ${slideInLeft};
  }

  &[data-overlay-align='right'] .party-overlay-item.motion-slide {
    animation-name: ${slideInRight};
  }

  &[data-overlay-align='center'] .party-overlay-item.motion-slide {
    animation-name: ${slideInCenter};
  }

  .party-overlay-item.motion-static {
    animation: none;
    transition: none;
    opacity: 1;
    transform: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .party-overlay-item,
    &[data-overlay-align='left'] .party-overlay-item.motion-slide,
    &[data-overlay-align='right'] .party-overlay-item.motion-slide,
    &[data-overlay-align='center'] .party-overlay-item.motion-slide {
      animation: none;
      transition: none;
      opacity: 1;
      transform: none;
    }
  }
`

const PREVIEW_SAMPLE_TEXT = 'Sample Watch Together message'
const CAPTION_SELECTOR = '[data-caption-window], .caption-sample'
const CONTROL_SELECTOR = [
  '[data-player-surface] .bar',
  '[data-player-surface] .scrubber',
  '[data-player-surface] .fs-heading',
  '[data-player-surface] .fs-actions',
  '[data-player-surface] .fs-more',
  '[data-player-root] .shorts-scrubber',
  '[data-player-root] .top-group',
  '[data-short-id][data-active="true"] .top-group',
  '[data-short-id][data-active="true"] .scrubber',
  '[data-miniplayer-corners] .expand',
  '[data-miniplayer-corners] .close',
  '[data-miniplayer-controls] .top-actions',
  '[data-miniplayer-controls] .time',
  '[data-miniplayer-controls] .mini-volume',
  'aside[aria-label="Miniplayer"]:not(.hidden) .compact-actions',
].join(', ')
const PANEL_SELECTOR = '[data-party-chat-panel="true"], [data-party-chat-root][data-party-chat-open="true"] .toggle'

const OBSERVED_SIZE_SELECTOR = [
  '[data-party-chat-panel="true"]',
  '[data-player-surface]',
  '[data-caption-overlay]',
  '[data-caption-window]',
].join(', ')
const CAPTION_STYLE_SELECTOR = '[data-caption-window]'

const currentViewportBounds = (fullscreenEl: Element | null): ViewportBounds => {
  if (fullscreenEl) {
    const r = fullscreenEl.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) {
      return { left: r.left, top: r.top, width: r.width, height: r.height }
    }
  }
  return {
    left: 0,
    top: 0,
    width: typeof window === 'undefined' ? 1280 : window.innerWidth,
    height: typeof window === 'undefined' ? 800 : window.innerHeight,
  }
}

const isElementObscuredOrHidden = (el: Element, scopeRoot: Document | Element): boolean => {
  let cur: Element | null = el
  for (let depth = 0; cur && depth < 7; depth += 1) {
    if (cur === document.body || cur === document.documentElement) break
    const cs = getComputedStyle(cur)
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.02) {
      return true
    }
    if (cur === scopeRoot || cur.matches('[data-player-root], [data-party-chat-panel="true"]')) break
    cur = cur.parentElement
  }
  return false
}

const collectViewportObstacles = (scopeRoot: Document | Element, viewport: ViewportBounds): PartyViewportObstacle[] => {
  const obstacles: PartyViewportObstacle[] = []
  const addMatches = (selector: string, kind: PartyViewportObstacle['kind']) => {
    for (const el of scopeRoot.querySelectorAll(selector)) {
      if (isElementObscuredOrHidden(el, scopeRoot)) continue
      const r = el.getBoundingClientRect()
      if (!(r.width > 0) || !(r.height > 0)) continue
      const left = Math.max(viewport.left, r.left)
      const top = Math.max(viewport.top, r.top)
      const right = Math.min(viewport.left + viewport.width, r.right)
      const bottom = Math.min(viewport.top + viewport.height, r.bottom)
      if (right > left && bottom > top) obstacles.push({ kind, left, top, right, bottom })
    }
  }
  addMatches(PANEL_SELECTOR, 'panel')
  addMatches(CAPTION_SELECTOR, 'captions')
  addMatches(CONTROL_SELECTOR, 'controls')
  return obstacles
}

const formatDisplayMessage = (raw: string): { displayText: string, isEmojiOnly: boolean } => {
  const classified = classifyChatMessage(raw)
  if (classified.kind === 'emoji-only') {
    return {
      isEmojiOnly: true,
      displayText: classified.emojis
        .slice(0, PARTY_OVERLAY_MAX_EMOJIS)
        .map((token) => (token.type === 'text' ? token.value : token.label))
        .join(''),
    }
  }
  return {
    isEmojiOnly: false,
    displayText: formatPartyOverlayText(raw, PARTY_OVERLAY_MAX_TEXT_CHARS),
  }
}

/**
 * Portaled viewport-wide Watch Together chat overlay that renders incoming peer messages across
 * all of FTube (including scrolled pages, miniplayer, and fullscreen) while avoiding open chat UI,
 * captions, and playback controls and allowing all clicks and taps to pass through.
 */
export const PartyChatOverlay = ({
  store = party,
  settingsStore = partyChatSettings,
}: {
  store?: PartyStore
  settingsStore?: PartyChatSettingsStore
} = {}) => {
  const state = useParty(store)
  usePartyPresence(store)
  const settings = usePartyChatSettings(settingsStore)
  const chatOpen = usePartyChatOpen()
  const reducedMotion = useReducedMotion()
  const captionPosition = useSetting('captionPosition')

  const [portalTarget, setPortalTarget] = useState<Element | null>(() =>
    typeof document === 'undefined' ? null : (getFullscreenElement() ?? document.body),
  )
  const [items, setItems] = useState<PartyOverlayItem[]>([])
  const [region, setRegion] = useState<ViewportBounds>(() =>
    currentViewportBounds(typeof document === 'undefined' ? null : getFullscreenElement()),
  )

  const overlayRef = useRef<HTMLDivElement>(null)
  const itemSeqRef = useRef(0)
  const msgSeqRef = useRef(0)
  const itemsRef = useRef<PartyOverlayItem[]>([])
  const timersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map())
  const regionRef = useRef(region)
  regionRef.current = region
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const stateRef = useRef(state)
  stateRef.current = state

  const activeParty = state.status === 'active'
  const invite = activeParty ? state.invite : ''
  const hasPreview = items.some((item) => item.isPreview)
  const visible = shouldShowPartyOverScreen({
    status: state.status,
    enabled: settings.overScreenEnabled,
    hasPreview,
  })

  const commitItems = (next: PartyOverlayItem[]) => {
    itemsRef.current = next
    setItems(next)
  }

  const clearItemTimer = (key: number) => {
    const timer = timersRef.current.get(key)
    if (timer === undefined) return
    clearTimeout(timer)
    timersRef.current.delete(key)
  }

  const clearAllTimers = () => {
    for (const timer of timersRef.current.values()) clearTimeout(timer)
    timersRef.current.clear()
  }

  useEffect(() => () => clearAllTimers(), [])

  // Clear all active live and preview overlays when leaving or switching parties.
  useLayoutEffect(() => {
    if (activeParty) return
    clearAllTimers()
    commitItems([])
  }, [activeParty])

  useLayoutEffect(() => {
    clearAllTimers()
    commitItems([])
  }, [invite])

  // Turning off the personal toggle clears live overlays immediately while keeping any explicit preview.
  useLayoutEffect(() => {
    if (settings.overScreenEnabled) return
    const current = itemsRef.current
    if (current.length === 0) return
    const kept: PartyOverlayItem[] = []
    for (const item of current) {
      if (item.isPreview) {
        kept.push(item)
      } else {
        clearItemTimer(item.key)
      }
    }
    commitItems(kept)
  }, [settings.overScreenEnabled])

  useEffect(() => {
    const syncPortal = () => {
      setPortalTarget(getFullscreenElement() ?? document.body)
    }
    syncPortal()
    return subscribeFullscreen(syncPortal)
  }, [])

  const scheduleOverlayItem = (nextItem: Omit<PartyOverlayItem, 'key'>) => {
    const key = ++itemSeqRef.current
    const durationMs = Math.max(2_000, nextItem.durationMs)
    const current = itemsRef.current
    const base = nextItem.isPreview
      ? current.filter((entry) => {
          if (!entry.isPreview) return true
          clearItemTimer(entry.key)
          return false
        })
      : current

    const timer = setTimeout(() => {
      timersRef.current.delete(key)
      commitItems(itemsRef.current.filter((entry) => entry.key !== key))
    }, durationMs)
    timersRef.current.set(key, timer)

    const combined = [...base, { ...nextItem, key, durationMs }]
    const maxVisible = computePartyMaxVisibleItems(
      regionRef.current.height || (typeof window === 'undefined' ? 600 : window.innerHeight * 0.6),
      settingsRef.current.overlayFontSizePx,
    )
    const excess = combined.length - maxVisible
    if (excess <= 0) {
      commitItems(combined)
      return
    }
    const nextList: PartyOverlayItem[] = []
    let toDrop = excess
    for (const entry of combined) {
      if (toDrop > 0 && !entry.isPreview && entry.key !== key) {
        clearItemTimer(entry.key)
        toDrop -= 1
        continue
      }
      nextList.push(entry)
    }
    commitItems(nextList)
  }

  useEffect(() => {
    return settingsStore.subscribePreview((seq) => {
      if (stateRef.current.status !== 'active') return
      const liveSettings = settingsStore.get()
      const { displayText, isEmojiOnly } = formatDisplayMessage(PREVIEW_SAMPLE_TEXT)
      scheduleOverlayItem({
        id: `party-preview-${seq}`,
        authorName: 'Preview',
        participant: undefined,
        displayText,
        isEmojiOnly,
        isPreview: true,
        durationMs: liveSettings.overlayDurationSec * 1_000,
      })
    })
  }, [settingsStore])

  usePartyMessages((message, meta) => {
    const liveState = store.getState()
    const liveSettings = settingsStore.get()
    if (liveState.status !== 'active' || !liveSettings.overScreenEnabled) return
    if (!shouldProjectPartyMessage(message, meta)) return
    const authorName = partySenderLabel({
      from: meta.from,
      self: meta.self,
      resolvedName: store.nameOf(meta.from),
      owner: liveState.owner,
    })
    const { displayText, isEmojiOnly } = formatDisplayMessage(message.text)
    scheduleOverlayItem({
      id: `party:${meta.from}:${++msgSeqRef.current}`,
      authorName,
      participant: store.identityOf(meta.from),
      displayText,
      isEmojiOnly,
      isPreview: false,
      durationMs: liveSettings.overlayDurationSec * 1_000,
    })
  }, store)

  useLayoutEffect(() => {
    if (!visible || typeof document === 'undefined') return
    let rafId = 0

    const measure = () => {
      rafId = 0
      const fsEl = getFullscreenElement()
      const viewport = currentViewportBounds(fsEl)
      const scopeRoot: Document | Element = fsEl ?? document
      const obstacles = collectViewportObstacles(scopeRoot, viewport)
      const next = computePartyViewportRegion({
        viewport,
        position: settings.overlayPosition,
        align: settings.overlayAlign,
        obstacles,
      })
      setRegion((prev) =>
        prev.left === next.left && prev.top === next.top && prev.width === next.width && prev.height === next.height
          ? prev
          : next,
      )
    }

    const scheduleMeasure = () => {
      if (rafId !== 0) return
      rafId = requestAnimationFrame(measure)
    }

    measure()
    window.addEventListener('resize', scheduleMeasure, { passive: true })
    window.addEventListener('scroll', scheduleMeasure, { passive: true })
    const offFullscreen = subscribeFullscreen(scheduleMeasure)

    const observedScope: Document | Element = getFullscreenElement() ?? document
    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleMeasure) : undefined
    const captionStyleObserver = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(scheduleMeasure)
      : undefined

    const refreshElementObservers = () => {
      resizeObserver?.disconnect()
      captionStyleObserver?.disconnect()
      for (const el of observedScope.querySelectorAll(OBSERVED_SIZE_SELECTOR)) {
        resizeObserver?.observe(el)
      }
      for (const el of observedScope.querySelectorAll(CAPTION_STYLE_SELECTOR)) {
        captionStyleObserver?.observe(el, { attributes: true, attributeFilter: ['style'] })
      }
    }

    refreshElementObservers()

    const mutationObserver = typeof MutationObserver !== 'undefined'
      ? new MutationObserver((records) => {
          const ownOverlay = overlayRef.current
          let relevant = false
          let domElementsChanged = false
          for (const record of records) {
            if (ownOverlay && (record.target === ownOverlay || ownOverlay.contains(record.target))) continue
            if (record.type === 'childList') {
              const hasElementChange = [...record.addedNodes, ...record.removedNodes].some(
                (node) => node.nodeType === 1,
              )
              if (!hasElementChange) continue
              domElementsChanged = true
              relevant = true
            } else {
              relevant = true
            }
          }
          if (!relevant) return
          if (domElementsChanged) refreshElementObservers()
          scheduleMeasure()
        })
      : undefined
    const mutationRoot = getFullscreenElement() ?? document.body
    if (mutationRoot && mutationObserver) {
      mutationObserver.observe(mutationRoot, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'hidden', 'data-party-chat-open', 'data-dragging', 'data-active'],
      })
    }

    const onOpacityTransition = (event: Event) => {
      if (!('propertyName' in event) || (event as TransitionEvent).propertyName !== 'opacity') return
      const ownOverlay = overlayRef.current
      if (ownOverlay && event.target instanceof Node && ownOverlay.contains(event.target)) return
      scheduleMeasure()
    }
    mutationRoot?.addEventListener('transitionstart', onOpacityTransition, { passive: true })
    mutationRoot?.addEventListener('transitionend', onOpacityTransition, { passive: true })

    return () => {
      if (rafId !== 0) cancelAnimationFrame(rafId)
      window.removeEventListener('resize', scheduleMeasure)
      window.removeEventListener('scroll', scheduleMeasure)
      mutationRoot?.removeEventListener('transitionstart', onOpacityTransition)
      mutationRoot?.removeEventListener('transitionend', onOpacityTransition)
      offFullscreen()
      resizeObserver?.disconnect()
      captionStyleObserver?.disconnect()
      mutationObserver?.disconnect()
    }
  }, [
    visible,
    portalTarget,
    chatOpen,
    settings.overlayPosition,
    settings.overlayAlign,
    captionPosition,
  ])

  if (!visible || !portalTarget) return null

  const effectiveMotion: PartyOverlayMotion = reducedMotion ? 'static' : settings.overlayMotion
  const borderAlpha = Number((0.18 * settings.overlayBgOpacity).toFixed(3))
  const shadowAlpha = Number((0.32 * settings.overlayBgOpacity).toFixed(3))
  const bubbleBg = `rgba(15, 15, 15, ${settings.overlayBgOpacity})`
  const bubbleBorder = `rgba(255, 255, 255, ${borderAlpha})`
  const bubbleShadow = settings.overlayBgOpacity > 0 ? `0 4px 16px rgba(0, 0, 0, ${shadowAlpha})` : 'none'

  const content = (
    <div
      ref={overlayRef}
      css={overlayCss}
      aria-hidden='true'
      data-over-screen-overlay='true'
      data-overlay-source='party'
      data-overlay-position={settings.overlayPosition}
      data-overlay-align={settings.overlayAlign}
      data-overlay-motion={effectiveMotion}
      data-reduced-motion={reducedMotion ? 'true' : 'false'}
      style={{
        left: `${region.left}px`,
        top: `${region.top}px`,
        width: `${region.width}px`,
        height: `${region.height}px`,
      }}
    >
      {items.map((item) => {
        const fontSize = item.isEmojiOnly
          ? Math.round(settings.overlayFontSizePx * 1.35)
          : settings.overlayFontSizePx
        const classes = [
          'party-overlay-item',
          item.isEmojiOnly ? 'emoji-only' : 'text-bubble',
          `motion-${effectiveMotion}`,
        ].join(' ')
        return (
          <div
            key={item.key}
            className={classes}
            data-overlay-item={item.id}
            data-overlay-preview={item.isPreview ? 'true' : undefined}
            data-overlay-motion={effectiveMotion}
            style={{
              fontSize: `${fontSize}px`,
              animationDuration: `${item.durationMs}ms`,
              ...(item.isEmojiOnly
                ? {}
                : {
                    backgroundColor: bubbleBg,
                    borderColor: bubbleBorder,
                    boxShadow: bubbleShadow,
                  }),
            }}
          >
            <PartyAvatar participant={item.participant} size={Math.max(16, Math.round(settings.overlayFontSizePx * 1.15))} />
            <span
              className={item.isEmojiOnly ? 'party-overlay-author party-overlay-emoji-author' : 'party-overlay-author'}
              style={item.isEmojiOnly ? { backgroundColor: bubbleBg, borderColor: bubbleBorder } : undefined}
            >
              {item.authorName}
            </span>
            <span className='party-overlay-text'>{item.displayText}</span>
          </div>
        )
      })}
    </div>
  )

  return createPortal(content, portalTarget)
}

export default PartyChatOverlay
