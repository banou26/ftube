import type { OverScreenSettings } from '../components/over-screen-messages'
import type { ChatRow } from '../components/use-live-chat-session'
import type { PartyMessage } from './protocol'
import type { PartyMessageMeta, PartyState } from './store'

import { useEffect, useState } from 'preact/hooks'

import { classifyChatMessage } from '../components/over-screen-messages'

export const PARTY_OVER_SCREEN_KEY = 'yt-client:party-over-screen'
export const PARTY_OVERLAY_MAX_ON_SCREEN = 6
export const PARTY_OVERLAY_MINIPLAYER_MAX_ON_SCREEN = 3
export const PARTY_OVERLAY_MAX_TEXT_CHARS = 140
export const PARTY_OVERLAY_MINIPLAYER_MAX_TEXT_CHARS = 90
export const PARTY_OVERLAY_MAX_EMOJIS = 8
export const PARTY_OVERLAY_MINIPLAYER_MAX_EMOJIS = 5
const PARTY_OVERLAY_MINIPLAYER_MAX_FONT_PX = 16
const CAPTION_CLEAR_GAP_PX = 8

const readStoredEnabled = (): boolean => {
  try {
    return localStorage.getItem(PARTY_OVER_SCREEN_KEY) === 'true'
  } catch {
    return false
  }
}

let enabledState = readStoredEnabled()
const enabledListeners = new Set<(enabled: boolean) => void>()

/** Returns the current viewer's local Party over-screen toggle (independent of live chat). */
export const getPartyOverScreenEnabled = (): boolean => enabledState

/** Updates and persists the current viewer's local Party over-screen toggle. */
export const setPartyOverScreenEnabled = (enabled: boolean): boolean => {
  const next = Boolean(enabled)
  enabledState = next
  try {
    localStorage.setItem(PARTY_OVER_SCREEN_KEY, String(next))
  } catch {
    // storage unavailable (private mode or quota)
  }
  for (const listener of Array.from(enabledListeners)) listener(next)
  return next
}

export const subscribePartyOverScreenEnabled = (listener: (enabled: boolean) => void): (() => void) => {
  enabledListeners.add(listener)
  return () => {
    enabledListeners.delete(listener)
  }
}

/** Reactive subscription to the personal Party over-screen messages toggle. */
export const usePartyOverScreenEnabled = (): boolean => {
  const [value, setValue] = useState<boolean>(getPartyOverScreenEnabled)
  useEffect(() => {
    setValue(getPartyOverScreenEnabled())
    return subscribePartyOverScreenEnabled(setValue)
  }, [])
  return value
}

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

/** Returns true when incoming Party messages should project over the active video player surface. */
export const shouldShowPartyOverScreen = ({
  status,
  toggleEnabled,
  chatOpen,
  videoId,
  sharedVideoId,
  compact = false,
  inPip = false,
}: {
  status: PartyState['status']
  toggleEnabled: boolean
  chatOpen: boolean
  videoId: string
  sharedVideoId: string | undefined
  compact?: boolean
  inPip?: boolean
}): boolean =>
  status === 'active'
  && toggleEnabled
  && !chatOpen
  && !compact
  && !inPip
  && Boolean(videoId)
  && Boolean(sharedVideoId)
  && videoId === sharedVideoId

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

/**
 * Adapts shared Over-screen styling settings for Watch Together without sharing live chat's toggle,
 * suppressing messages via live chat slow mode, or overfilling smaller players.
 */
export const resolvePartyOverlaySettings = (
  base: OverScreenSettings,
  { active, docked }: { active: boolean, docked: boolean },
): OverScreenSettings => ({
  ...base,
  enabled: active,
  showAuthor: true,
  slowModeMs: 0,
  maxOnScreen: Math.min(base.maxOnScreen, docked ? PARTY_OVERLAY_MINIPLAYER_MAX_ON_SCREEN : PARTY_OVERLAY_MAX_ON_SCREEN),
  fontSizePx: docked ? Math.min(base.fontSizePx, PARTY_OVERLAY_MINIPLAYER_MAX_FONT_PX) : base.fontSizePx,
})

/**
 * Computes top and bottom inset pixels inside `[data-player-surface]` so the Party overlay stays
 * clear of controls, miniplayer corner buttons, and captions regardless of where captions sit.
 */
export const computePartyOverlayBand = ({
  surfaceTop,
  surfaceHeight,
  docked,
  fullscreen,
  captionRect,
}: {
  surfaceTop: number
  surfaceHeight: number
  docked: boolean
  fullscreen: boolean
  captionRect?: { top: number, bottom: number, height: number } | null
}): { topPx: number, bottomPx: number } => {
  const baseTop = docked ? (surfaceHeight <= 190 ? 42 : 44) : fullscreen ? 64 : 12
  const baseBottom = docked
    ? Math.max(72, Math.round(surfaceHeight * 0.36))
    : Math.max(120, Math.round(surfaceHeight * 0.24))

  if (!(surfaceHeight > 0)) {
    return { topPx: baseTop, bottomPx: baseBottom }
  }

  const maxLimit = Math.max(baseTop, surfaceHeight - baseBottom)
  if (!captionRect || captionRect.height <= 0) {
    return { topPx: baseTop, bottomPx: Math.round(surfaceHeight - maxLimit) }
  }

  const capTop = captionRect.top - surfaceTop
  const capBottom = captionRect.bottom - surfaceTop
  const aboveLimit = Math.max(baseTop, Math.min(maxLimit, Math.floor(capTop - CAPTION_CLEAR_GAP_PX)))
  const aboveHeight = aboveLimit - baseTop

  const belowTop = Math.min(maxLimit, Math.max(baseTop, Math.ceil(capBottom + CAPTION_CLEAR_GAP_PX)))
  const belowHeight = maxLimit - belowTop

  if (aboveHeight >= belowHeight) {
    return { topPx: baseTop, bottomPx: Math.max(baseBottom, Math.round(surfaceHeight - aboveLimit)) }
  }
  return { topPx: Math.round(belowTop), bottomPx: baseBottom }
}

/** Converts a live peer party chat message into a bounded `ChatRow` for `OverScreenOverlay`. */
export const partyChatMessageToRow = ({
  id,
  from,
  authorName,
  avatar,
  text,
  docked,
}: {
  id: string
  from: string
  authorName: string
  avatar?: string | null
  text: string
  docked: boolean
}): ChatRow => {
  const classified = classifyChatMessage(text)
  const displayText = classified.kind === 'emoji-only'
    ? classified.emojis
        .slice(0, docked ? PARTY_OVERLAY_MINIPLAYER_MAX_EMOJIS : PARTY_OVERLAY_MAX_EMOJIS)
        .map(token => (token.type === 'text' ? token.value : token.label))
        .join('')
    : formatPartyOverlayText(text, docked ? PARTY_OVERLAY_MINIPLAYER_MAX_TEXT_CHARS : PARTY_OVERLAY_MAX_TEXT_CHARS)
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
