import type { OverScreenSettings } from '../components/over-screen-messages'
import type { ChatRow } from '../components/use-live-chat-session'
import type { PartyMessage, PartyMessageMeta, PartyState } from './store'

import { useEffect, useState } from 'preact/hooks'

import { classifyChatMessage } from '../components/over-screen-messages'

export const PARTY_OVER_SCREEN_KEY = 'yt-client:party-over-screen'
export const PARTY_OVERLAY_MAX_ON_SCREEN = 6
export const PARTY_OVERLAY_MINIPLAYER_MAX_ON_SCREEN = 3
export const PARTY_OVERLAY_MAX_TEXT_CHARS = 140
export const PARTY_OVERLAY_MINIPLAYER_MAX_TEXT_CHARS = 90
const PARTY_OVERLAY_MINIPLAYER_MAX_FONT_PX = 16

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

/** Adapts shared Over-screen style settings for Watch Together without sharing live chat's toggle or overfilling small players. */
export const resolvePartyOverlaySettings = (
  base: OverScreenSettings,
  { active, docked }: { active: boolean, docked: boolean },
): OverScreenSettings => ({
  ...base,
  enabled: active,
  showAuthor: true,
  maxOnScreen: Math.min(base.maxOnScreen, docked ? PARTY_OVERLAY_MINIPLAYER_MAX_ON_SCREEN : PARTY_OVERLAY_MAX_ON_SCREEN),
  fontSizePx: docked ? Math.min(base.fontSizePx, PARTY_OVERLAY_MINIPLAYER_MAX_FONT_PX) : base.fontSizePx,
})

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
    ? text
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
