import type { ChatRow } from '../components/use-live-chat-session'
import type { PartyMessage } from './protocol'
import type { PartyMessageMeta, PartyState, StorageLike } from './store'

import { useEffect, useState } from 'preact/hooks'

import { classifyChatMessage } from '../components/over-screen-messages'

export const PARTY_CHAT_SETTINGS_KEY = 'yt-client:party-chat-settings'
export const PARTY_OVER_SCREEN_KEY = 'yt-client:party-over-screen'
export const PARTY_OVERLAY_MAX_ON_SCREEN = 6
export const PARTY_OVERLAY_MAX_TEXT_CHARS = 140
export const PARTY_OVERLAY_MAX_EMOJIS = 8

export type PartyOverlayPosition = 'top' | 'bottom'
export type PartyOverlayAlign = 'left' | 'center' | 'right'
export type PartyOverlayMotion = 'slide' | 'fade' | 'pop' | 'static'
export type PartyPanelDensity = 'comfortable' | 'compact'

export type PartyChatSettings = {
  overScreenEnabled: boolean
  overlayPosition: PartyOverlayPosition
  overlayAlign: PartyOverlayAlign
  overlayFontSizePx: number
  overlayBgOpacity: number
  overlayDurationSec: number
  overlayMotion: PartyOverlayMotion
  panelDensity: PartyPanelDensity
  panelFontSizePx: number
}

export const PARTY_OVERLAY_POSITIONS: readonly { value: PartyOverlayPosition, label: string }[] = [
  { value: 'top', label: 'Top' },
  { value: 'bottom', label: 'Bottom' },
]

export const PARTY_OVERLAY_ALIGNS: readonly { value: PartyOverlayAlign, label: string }[] = [
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Center' },
  { value: 'right', label: 'Right' },
]

export const PARTY_OVERLAY_MOTIONS: readonly { value: PartyOverlayMotion, label: string }[] = [
  { value: 'slide', label: 'Slide' },
  { value: 'fade', label: 'Fade' },
  { value: 'pop', label: 'Pop' },
  { value: 'static', label: 'Static' },
]

export const PARTY_PANEL_DENSITIES: readonly { value: PartyPanelDensity, label: string }[] = [
  { value: 'comfortable', label: 'Comfortable' },
  { value: 'compact', label: 'Compact' },
]

export const DEFAULT_PARTY_CHAT_SETTINGS: PartyChatSettings = {
  overScreenEnabled: false,
  overlayPosition: 'top',
  overlayAlign: 'right',
  overlayFontSizePx: 16,
  overlayBgOpacity: 0.75,
  overlayDurationSec: 5,
  overlayMotion: 'fade',
  panelDensity: 'comfortable',
  panelFontSizePx: 13,
}

const POSITION_SET = new Set<string>(PARTY_OVERLAY_POSITIONS.map((item) => item.value))
const ALIGN_SET = new Set<string>(PARTY_OVERLAY_ALIGNS.map((item) => item.value))
const MOTION_SET = new Set<string>(PARTY_OVERLAY_MOTIONS.map((item) => item.value))
const DENSITY_SET = new Set<string>(PARTY_PANEL_DENSITIES.map((item) => item.value))

const clampNumber = (value: unknown, fallback: number, min: number, max: number, step?: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const bounded = Math.min(max, Math.max(min, value))
  if (!step) return Math.round(bounded)
  return Math.round(bounded / step) * step
}

/** Normalizes persisted or partial Party chat settings to safe defaults and bounds. */
export const coercePartyChatSettings = (
  raw: Partial<Record<keyof PartyChatSettings, unknown>> | null | undefined,
): PartyChatSettings => {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PARTY_CHAT_SETTINGS }
  return {
    overScreenEnabled: typeof raw.overScreenEnabled === 'boolean'
      ? raw.overScreenEnabled
      : DEFAULT_PARTY_CHAT_SETTINGS.overScreenEnabled,
    overlayPosition: typeof raw.overlayPosition === 'string' && POSITION_SET.has(raw.overlayPosition)
      ? raw.overlayPosition as PartyOverlayPosition
      : DEFAULT_PARTY_CHAT_SETTINGS.overlayPosition,
    overlayAlign: typeof raw.overlayAlign === 'string' && ALIGN_SET.has(raw.overlayAlign)
      ? raw.overlayAlign as PartyOverlayAlign
      : DEFAULT_PARTY_CHAT_SETTINGS.overlayAlign,
    overlayFontSizePx: clampNumber(raw.overlayFontSizePx, DEFAULT_PARTY_CHAT_SETTINGS.overlayFontSizePx, 12, 32),
    overlayBgOpacity: Number(
      clampNumber(raw.overlayBgOpacity, DEFAULT_PARTY_CHAT_SETTINGS.overlayBgOpacity, 0, 1, 0.05).toFixed(2),
    ),
    overlayDurationSec: clampNumber(raw.overlayDurationSec, DEFAULT_PARTY_CHAT_SETTINGS.overlayDurationSec, 2, 12),
    overlayMotion: typeof raw.overlayMotion === 'string' && MOTION_SET.has(raw.overlayMotion)
      ? raw.overlayMotion as PartyOverlayMotion
      : DEFAULT_PARTY_CHAT_SETTINGS.overlayMotion,
    panelDensity: typeof raw.panelDensity === 'string' && DENSITY_SET.has(raw.panelDensity)
      ? raw.panelDensity as PartyPanelDensity
      : DEFAULT_PARTY_CHAT_SETTINGS.panelDensity,
    panelFontSizePx: clampNumber(raw.panelFontSizePx, DEFAULT_PARTY_CHAT_SETTINGS.panelFontSizePx, 11, 20),
  }
}

export type PartyChatSettingsStore = {
  get: () => PartyChatSettings
  update: (patch: Partial<PartyChatSettings>) => PartyChatSettings
  /** Restores placement, style, duration, motion, and panel settings while keeping the current toggle. */
  reset: () => PartyChatSettings
  subscribe: (listener: (next: PartyChatSettings) => void) => () => void
  requestPreview: () => void
  subscribePreview: (listener: (seq: number) => void) => () => void
}

const resolveGlobalStorage = (): StorageLike | undefined => {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

const readStoredPartyChatSettings = (storage: StorageLike | undefined): PartyChatSettings => {
  if (!storage) return { ...DEFAULT_PARTY_CHAT_SETTINGS }
  try {
    const raw = storage.getItem(PARTY_CHAT_SETTINGS_KEY)
    if (raw) {
      return coercePartyChatSettings(JSON.parse(raw) as Partial<Record<keyof PartyChatSettings, unknown>>)
    }
    const legacyToggle = storage.getItem(PARTY_OVER_SCREEN_KEY)
    if (legacyToggle === 'true') {
      return { ...DEFAULT_PARTY_CHAT_SETTINGS, overScreenEnabled: true }
    }
  } catch {
    // storage unavailable or corrupt JSON
  }
  return { ...DEFAULT_PARTY_CHAT_SETTINGS }
}

/** Creates an isolated persistent store for viewer-local Watch Together Party chat settings. */
export const createPartyChatSettingsStore = (explicitStorage?: StorageLike): PartyChatSettingsStore => {
  const storageOf = () => explicitStorage ?? resolveGlobalStorage()
  let current = readStoredPartyChatSettings(storageOf())
  let previewSeq = 0
  const listeners = new Set<(next: PartyChatSettings) => void>()
  const previewListeners = new Set<(seq: number) => void>()

  const write = (next: PartyChatSettings) => {
    current = next
    const storage = storageOf()
    try {
      storage?.setItem(PARTY_CHAT_SETTINGS_KEY, JSON.stringify(next))
      storage?.setItem(PARTY_OVER_SCREEN_KEY, String(next.overScreenEnabled))
    } catch {
      // storage unavailable (private mode or quota)
    }
    for (const listener of Array.from(listeners)) listener(next)
    return next
  }

  return {
    get: () => current,
    update: (patch) => write(coercePartyChatSettings({ ...current, ...patch })),
    reset: () => write({
      ...DEFAULT_PARTY_CHAT_SETTINGS,
      overScreenEnabled: current.overScreenEnabled,
    }),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    requestPreview: () => {
      previewSeq += 1
      for (const listener of Array.from(previewListeners)) listener(previewSeq)
    },
    subscribePreview: (listener) => {
      previewListeners.add(listener)
      return () => {
        previewListeners.delete(listener)
      }
    },
  }
}

export const partyChatSettings: PartyChatSettingsStore = createPartyChatSettingsStore()

export const getPartyOverScreenEnabled = (): boolean => partyChatSettings.get().overScreenEnabled

export const setPartyOverScreenEnabled = (enabled: boolean): boolean =>
  partyChatSettings.update({ overScreenEnabled: Boolean(enabled) }).overScreenEnabled

export const usePartyChatSettings = (store: PartyChatSettingsStore = partyChatSettings): PartyChatSettings => {
  const [value, setValue] = useState<PartyChatSettings>(() => store.get())
  useEffect(() => {
    setValue(store.get())
    return store.subscribe(setValue)
  }, [store])
  return value
}

export const usePartyOverScreenEnabled = (store: PartyChatSettingsStore = partyChatSettings): boolean =>
  usePartyChatSettings(store).overScreenEnabled

let chatOpenState = false
const chatOpenListeners = new Set<(open: boolean) => void>()

export const isPartyChatOpen = (): boolean => chatOpenState

export const setPartyChatOpen = (open: boolean): void => {
  const next = Boolean(open)
  if (chatOpenState === next) return
  chatOpenState = next
  for (const listener of Array.from(chatOpenListeners)) listener(next)
}

export const subscribePartyChatOpen = (listener: (open: boolean) => void): (() => void) => {
  chatOpenListeners.add(listener)
  return () => {
    chatOpenListeners.delete(listener)
  }
}

/** Reactive subscription to whether the floating Party chat panel is open. */
export const usePartyChatOpen = (): boolean => {
  const [value, setValue] = useState<boolean>(isPartyChatOpen)
  useEffect(() => {
    setValue(isPartyChatOpen())
    return subscribePartyChatOpen(setValue)
  }, [])
  return value
}

/** Formats a Watch Together participant label using verified social name, self-declared name, or short id. */
export const partySenderLabel = ({
  from,
  self,
  resolvedName,
  name,
  owner,
}: {
  from: string
  self: boolean
  resolvedName?: string
  name?: string
  owner: string
}): string => {
  if (self) return 'You'
  return resolvedName ?? name ?? (from === owner ? 'Host' : from.slice(0, 6))
}

/** Returns true when Party over-screen messages or a temporary preview sample can render for this party session. */
export const shouldShowPartyOverScreen = ({
  status,
  enabled,
  hasPreview = false,
}: {
  status: PartyState['status']
  enabled: boolean
  hasPreview?: boolean
}): boolean =>
  status === 'active' && (enabled || hasPreview)

/** Excludes self-sent messages, join/reconnect replays, and non-chat room frames from the overlay. */
export const shouldProjectPartyMessage = (
  message: PartyMessage,
  meta: Pick<PartyMessageMeta, 'self' | 'replayed'>,
): message is Extract<PartyMessage, { t: 'chat' }> =>
  message.t === 'chat' && !meta.self && !meta.replayed

/** Truncates long chat messages at a nearby word boundary so overlay bubbles fit comfortably in view. */
export const formatPartyOverlayText = (raw: string, maxChars = PARTY_OVERLAY_MAX_TEXT_CHARS): string => {
  const clean = raw.replace(/\s+/g, ' ').trim()
  if (maxChars <= 1 || clean.length <= maxChars) return clean
  const budget = maxChars - 1
  const slice = clean.slice(0, budget)
  const wordBreak = slice.lastIndexOf(' ')
  const cut = wordBreak >= Math.floor(budget * 0.6) ? slice.slice(0, wordBreak) : slice
  return `${cut.trimEnd()}…`
}

/** Limits simultaneous overlay bubbles so stacks fit cleanly inside the available viewport band height. */
export const computePartyMaxVisibleItems = (regionHeight: number, fontSizePx: number): number => {
  if (!(regionHeight > 0)) return 1
  const estRowPx = Math.max(36, Math.round(fontSizePx * 2.4))
  return Math.max(1, Math.min(PARTY_OVERLAY_MAX_ON_SCREEN, Math.floor(regionHeight / estRowPx)))
}

export type ViewportBounds = {
  left: number
  top: number
  width: number
  height: number
}

export type PartyViewportRect = {
  left: number
  top: number
  right: number
  bottom: number
}

export type PartyViewportObstacle = PartyViewportRect & {
  kind: 'panel' | 'captions' | 'controls'
}

const OBSTACLE_PRIORITY: Record<PartyViewportObstacle['kind'], number> = {
  panel: 0,
  captions: 1,
  controls: 2,
}

const MAX_REGION_CANDIDATES = 24

const rectsIntersect = (a: PartyViewportRect, b: PartyViewportRect): boolean =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

const splitAroundObstacle = (
  candidate: PartyViewportRect,
  obstacle: PartyViewportRect,
  minWidth: number,
  minHeight: number,
): PartyViewportRect[] => {
  if (!rectsIntersect(candidate, obstacle)) return [candidate]
  const slices: PartyViewportRect[] = [
    { left: candidate.left, top: candidate.top, right: candidate.right, bottom: obstacle.top },
    { left: candidate.left, top: obstacle.bottom, right: candidate.right, bottom: candidate.bottom },
    { left: candidate.left, top: candidate.top, right: obstacle.left, bottom: candidate.bottom },
    { left: obstacle.right, top: candidate.top, right: candidate.right, bottom: candidate.bottom },
  ]
  return slices.filter((slice) => slice.right - slice.left >= minWidth && slice.bottom - slice.top >= minHeight)
}

const pruneDominatedRects = (rects: readonly PartyViewportRect[]): PartyViewportRect[] => {
  const kept: PartyViewportRect[] = []
  for (let i = 0; i < rects.length; i += 1) {
    const a = rects[i]!
    let dominated = false
    for (let j = 0; j < rects.length; j += 1) {
      if (i === j) continue
      const b = rects[j]!
      const equal = Math.abs(b.left - a.left) < 0.5
        && Math.abs(b.top - a.top) < 0.5
        && Math.abs(b.right - a.right) < 0.5
        && Math.abs(b.bottom - a.bottom) < 0.5
      if (equal) {
        if (j < i) {
          dominated = true
          break
        }
        continue
      }
      if (b.left <= a.left + 0.5 && b.top <= a.top + 0.5 && b.right >= a.right - 0.5 && b.bottom >= a.bottom - 0.5) {
        dominated = true
        break
      }
    }
    if (!dominated) kept.push(a)
  }
  return kept
}

/**
 * Picks the largest usable non-overlapping viewport region matching the viewer's preferred top/bottom
 * and left/center/right placement while staying clear of the open Party chat panel, captions, and controls.
 */
export const computePartyViewportRegion = ({
  viewport,
  position,
  align,
  obstacles,
  edgePadding = 12,
  gap = 8,
}: {
  viewport: ViewportBounds
  position: PartyOverlayPosition
  align: PartyOverlayAlign
  obstacles: readonly PartyViewportObstacle[]
  edgePadding?: number
  gap?: number
}): ViewportBounds => {
  if (!(viewport.width > 0) || !(viewport.height > 0)) {
    return { left: 0, top: 0, width: 0, height: 0 }
  }
  const padX = Math.min(edgePadding, Math.floor(viewport.width / 4))
  const padY = Math.min(edgePadding, Math.floor(viewport.height / 4))
  const base: PartyViewportRect = {
    left: viewport.left + padX,
    top: viewport.top + padY,
    right: viewport.left + viewport.width - padX,
    bottom: viewport.top + viewport.height - padY,
  }
  const baseWidth = Math.max(0, base.right - base.left)
  const baseHeight = Math.max(0, base.bottom - base.top)
  if (baseWidth <= 0 || baseHeight <= 0) {
    return { left: viewport.left, top: viewport.top, width: viewport.width, height: viewport.height }
  }

  const minW = Math.min(96, Math.max(40, Math.floor(baseWidth * 0.35)))
  const minH = Math.min(40, Math.max(24, Math.floor(baseHeight * 0.15)))
  const comfortableW = Math.min(240, Math.floor(baseWidth * 0.55))
  const comfortableH = Math.min(72, Math.floor(baseHeight * 0.25))
  const baseCenterX = (base.left + base.right) / 2

  const zonePenalty = (rect: PartyViewportRect): number => {
    if (align === 'left') return rect.left < baseCenterX ? 0 : 1
    if (align === 'right') return rect.right > baseCenterX ? 0 : 1
    return rect.left + 40 <= baseCenterX && rect.right - 40 >= baseCenterX ? 0 : 1
  }

  const alignDist = (rect: PartyViewportRect): number => {
    if (align === 'left') return Math.max(0, rect.left - base.left)
    if (align === 'right') return Math.max(0, base.right - rect.right)
    return Math.abs((rect.left + rect.right) / 2 - baseCenterX)
  }

  const compareRects = (a: PartyViewportRect, b: PartyViewportRect): number => {
    const aw = a.right - a.left
    const ah = a.bottom - a.top
    const bw = b.right - b.left
    const bh = b.bottom - b.top
    const aComfort = aw >= comfortableW && ah >= comfortableH ? 0 : 1
    const bComfort = bw >= comfortableW && bh >= comfortableH ? 0 : 1
    if (aComfort !== bComfort) return aComfort - bComfort

    const zoneDiff = zonePenalty(a) - zonePenalty(b)
    if (zoneDiff !== 0) return zoneDiff

    const aPosDist = position === 'top' ? Math.max(0, a.top - base.top) : Math.max(0, base.bottom - a.bottom)
    const bPosDist = position === 'top' ? Math.max(0, b.top - base.top) : Math.max(0, base.bottom - b.bottom)
    const distBucketDiff = Math.round((aPosDist + alignDist(a)) / 16) - Math.round((bPosDist + alignDist(b)) / 16)
    if (distBucketDiff !== 0) return distBucketDiff

    return bw * bh - aw * ah
  }

  const orderedObstacles = obstacles
    .filter((obs) => obs.right > obs.left && obs.bottom > obs.top)
    .map((obs) => ({
      kind: obs.kind,
      left: Math.max(base.left, obs.left - gap),
      top: Math.max(base.top, obs.top - gap),
      right: Math.min(base.right, obs.right + gap),
      bottom: Math.min(base.bottom, obs.bottom + gap),
    }))
    .filter((obs) => obs.right > obs.left && obs.bottom > obs.top && rectsIntersect(base, obs))
    .sort((a, b) => OBSTACLE_PRIORITY[a.kind] - OBSTACLE_PRIORITY[b.kind])

  let candidates: PartyViewportRect[] = [base]
  for (const obs of orderedObstacles) {
    const next: PartyViewportRect[] = []
    for (const candidate of candidates) {
      next.push(...splitAroundObstacle(candidate, obs, minW, minH))
    }
    if (next.length === 0) {
      // Relax minimum box size once if stacked controls leave only a narrow clear strip.
      const fallbackNext: PartyViewportRect[] = []
      for (const candidate of candidates) {
        fallbackNext.push(...splitAroundObstacle(candidate, obs, 24, 20))
      }
      if (fallbackNext.length === 0) continue
      candidates = pruneDominatedRects(fallbackNext)
    } else {
      candidates = pruneDominatedRects(next)
    }
    if (candidates.length > MAX_REGION_CANDIDATES) {
      candidates = candidates.sort(compareRects).slice(0, MAX_REGION_CANDIDATES)
    }
  }

  const best = [...candidates].sort(compareRects)[0] ?? base
  return {
    left: Math.round(best.left),
    top: Math.round(best.top),
    width: Math.max(0, Math.round(best.right - best.left)),
    height: Math.max(0, Math.round(best.bottom - best.top)),
  }
}

/** Converts a live peer party chat message into a bounded `ChatRow` for overlay rendering. */
export const partyChatMessageToRow = ({
  id,
  from,
  authorName,
  avatar,
  text,
}: {
  id: string
  from: string
  authorName: string
  avatar?: string | null
  text: string
}): ChatRow => {
  const classified = classifyChatMessage(text)
  const displayText = classified.kind === 'emoji-only'
    ? classified.emojis
        .slice(0, PARTY_OVERLAY_MAX_EMOJIS)
        .map((token) => (token.type === 'text' ? token.value : token.label))
        .join('')
    : formatPartyOverlayText(text, PARTY_OVERLAY_MAX_TEXT_CHARS)
  return {
    __typename: 'LiveChatMessage',
    id,
    kind: 'TEXT',
    text: displayText,
    runs: [{
      __typename: 'LiveChatRun',
      text: displayText,
      url: null,
      videoId: null,
      startSeconds: null,
      browseId: null,
      emojiUrl: null,
      emojiLabel: null,
    }],
    timestampText: null,
    isOwner: false,
    isModerator: false,
    isMember: false,
    badges: null,
    purchaseAmountText: null,
    headerBackgroundColor: null,
    bodyBackgroundColor: null,
    headerPrimaryText: null,
    headerSubtext: null,
    stickerUrl: null,
    stickerLabel: null,
    iconType: null,
    author: {
      __typename: 'Author',
      id: from,
      name: authorName,
      avatar: avatar ?? null,
      handle: null,
    },
  }
}
