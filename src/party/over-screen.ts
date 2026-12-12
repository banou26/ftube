import type { OverScreenSettings } from '../components/over-screen-messages'
import type { PartyMessage } from './protocol'
import type { ChatRow } from '../components/use-live-chat-session'
import type { PartyMessageMeta, StorageLike } from './store'

import { defaultName } from '@banou/social/names'
import { useEffect, useState } from 'preact/hooks'

import {
  classifyChatMessage,
  coerceOverScreenSettings,
  DEFAULT_OVER_SCREEN_SETTINGS,
} from '../components/over-screen-messages'
import { tokenizeCustomEmojis } from '../components/youtube-emojis'

export const PARTY_CHAT_SETTINGS_KEY = 'yt-client:party-chat-settings'
export const PARTY_OVER_SCREEN_KEY = 'yt-client:party-over-screen'
export const PARTY_OVERLAY_MAX_TEXT_CHARS = 140
export const PARTY_OVERLAY_MAX_EMOJIS = 8

export type PartyPanelDensity = 'comfortable' | 'compact'

export type PartyChatSettings = {
  overScreen: OverScreenSettings
  panelDensity: PartyPanelDensity
  panelFontSizePx: number
}

export type PartyChatSettingsPatch = {
  overScreen?: Partial<OverScreenSettings>
  panelDensity?: PartyPanelDensity
  panelFontSizePx?: number
}

export const PARTY_PANEL_DENSITIES: readonly { value: PartyPanelDensity, label: string }[] = [
  { value: 'comfortable', label: 'Comfortable' },
  { value: 'compact', label: 'Compact' },
]

export const DEFAULT_PARTY_CHAT_SETTINGS: PartyChatSettings = {
  overScreen: { ...DEFAULT_OVER_SCREEN_SETTINGS },
  panelDensity: 'comfortable',
  panelFontSizePx: 13,
}

const DENSITY_SET = new Set<string>(PARTY_PANEL_DENSITIES.map((item) => item.value))

const clampNumber = (value: unknown, fallback: number, min: number, max: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.round(Math.min(max, Math.max(min, value)))
}

/** Normalizes persisted or partial Party chat settings to safe defaults and bounds. */
export const coercePartyChatSettings = (
  raw: (Partial<Record<keyof PartyChatSettings, unknown>> & { overScreenEnabled?: unknown }) | null | undefined,
): PartyChatSettings => {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_PARTY_CHAT_SETTINGS,
      overScreen: { ...DEFAULT_OVER_SCREEN_SETTINGS },
    }
  }
  const rawOverScreen = raw.overScreen && typeof raw.overScreen === 'object'
    ? raw.overScreen as Partial<Record<keyof OverScreenSettings, unknown>>
    : typeof raw.overScreenEnabled === 'boolean'
      ? { enabled: raw.overScreenEnabled }
      : undefined
  return {
    overScreen: coerceOverScreenSettings(rawOverScreen),
    panelDensity: typeof raw.panelDensity === 'string' && DENSITY_SET.has(raw.panelDensity)
      ? raw.panelDensity as PartyPanelDensity
      : DEFAULT_PARTY_CHAT_SETTINGS.panelDensity,
    panelFontSizePx: clampNumber(raw.panelFontSizePx, DEFAULT_PARTY_CHAT_SETTINGS.panelFontSizePx, 11, 20),
  }
}

export type PartyChatSettingsStore = {
  get: () => PartyChatSettings
  update: (patch: PartyChatSettingsPatch) => PartyChatSettings
  /** Restores overlay customization and panel settings while keeping the current over-screen toggle. */
  reset: () => PartyChatSettings
  subscribe: (listener: (next: PartyChatSettings) => void) => () => void
  getPreviewActive: () => boolean
  setPreviewActive: (active: boolean) => boolean
  subscribePreviewActive: (listener: (active: boolean) => void) => () => void
}

const resolveGlobalStorage = (): StorageLike | undefined => {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

const readStoredPartyChatSettings = (storage: StorageLike | undefined): PartyChatSettings => {
  if (!storage) {
    return {
      ...DEFAULT_PARTY_CHAT_SETTINGS,
      overScreen: { ...DEFAULT_OVER_SCREEN_SETTINGS },
    }
  }
  try {
    const raw = storage.getItem(PARTY_CHAT_SETTINGS_KEY)
    if (raw) {
      return coercePartyChatSettings(JSON.parse(raw) as Partial<Record<keyof PartyChatSettings, unknown>>)
    }
    const legacyToggle = storage.getItem(PARTY_OVER_SCREEN_KEY)
    if (legacyToggle === 'true') {
      return {
        ...DEFAULT_PARTY_CHAT_SETTINGS,
        overScreen: { ...DEFAULT_OVER_SCREEN_SETTINGS, enabled: true },
      }
    }
  } catch {
    // storage unavailable or corrupt JSON
  }
  return {
    ...DEFAULT_PARTY_CHAT_SETTINGS,
    overScreen: { ...DEFAULT_OVER_SCREEN_SETTINGS },
  }
}

/** Creates an isolated persistent store for viewer-local Watch Together Party chat settings. */
export const createPartyChatSettingsStore = (explicitStorage?: StorageLike): PartyChatSettingsStore => {
  const storageOf = () => explicitStorage ?? resolveGlobalStorage()
  let current = readStoredPartyChatSettings(storageOf())
  let previewActive = false
  const listeners = new Set<(next: PartyChatSettings) => void>()
  const previewActiveListeners = new Set<(active: boolean) => void>()

  const notifyPreviewActive = (next: boolean) => {
    if (previewActive === next) return
    previewActive = next
    for (const listener of Array.from(previewActiveListeners)) listener(next)
  }

  const write = (next: PartyChatSettings) => {
    current = next
    const storage = storageOf()
    try {
      storage?.setItem(PARTY_CHAT_SETTINGS_KEY, JSON.stringify(next))
    } catch {
      // storage unavailable (private mode or quota)
    }
    for (const listener of Array.from(listeners)) listener(next)
    return next
  }

  return {
    get: () => current,
    update: (patch) => write(coercePartyChatSettings({
      ...current,
      ...patch,
      overScreen: patch.overScreen
        ? { ...current.overScreen, ...patch.overScreen }
        : current.overScreen,
    })),
    reset: () => {
      notifyPreviewActive(false)
      return write({
        ...DEFAULT_PARTY_CHAT_SETTINGS,
        overScreen: {
          ...DEFAULT_OVER_SCREEN_SETTINGS,
          enabled: current.overScreen.enabled,
        },
      })
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getPreviewActive: () => previewActive,
    setPreviewActive: (active) => {
      notifyPreviewActive(active)
      return previewActive
    },
    subscribePreviewActive: (listener) => {
      previewActiveListeners.add(listener)
      return () => {
        previewActiveListeners.delete(listener)
      }
    },
  }
}

export const partyChatSettings: PartyChatSettingsStore = createPartyChatSettingsStore()

export const usePartyChatSettings = (store: PartyChatSettingsStore = partyChatSettings): PartyChatSettings => {
  const [value, setValue] = useState<PartyChatSettings>(() => store.get())
  useEffect(() => {
    setValue(store.get())
    return store.subscribe(setValue)
  }, [store])
  return value
}

/** Formats a Watch Together participant label: what Social calls them, the name they gave the party, or their default name. */
export const partySenderLabel = ({
  from,
  self,
  resolvedName,
  name,
}: {
  from: string
  self: boolean
  resolvedName?: string
  name?: string
}): string => {
  if (self) return 'You'
  return resolvedName ?? name ?? defaultName(from)
}

/** Projects live chat messages, the viewer's own included; join/reconnect replays and non-chat room frames stay out. */
export const shouldProjectPartyMessage = (
  message: PartyMessage,
  meta: Pick<PartyMessageMeta, 'self' | 'replayed'>,
): message is Extract<PartyMessage, { t: 'chat' }> =>
  message.t === 'chat' && !meta.replayed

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
  const initialRuns = tokenizeCustomEmojis(text).map((segment) => ({
    __typename: 'LiveChatRun' as const,
    text: segment.text,
    url: null,
    videoId: null,
    startSeconds: null,
    browseId: null,
    emojiUrl: segment.emojiUrl ?? null,
    emojiLabel: segment.emojiLabel ?? null,
  }))
  const classified = classifyChatMessage(text, initialRuns)
  const capped = classified.kind === 'emoji-only' ? classified.emojis.slice(0, PARTY_OVERLAY_MAX_EMOJIS) : null
  const displayText = capped
    ? capped.map((token) => (token.type === 'text' ? token.value : token.label)).join('')
    : formatPartyOverlayText(text, PARTY_OVERLAY_MAX_TEXT_CHARS).replace(/:[A-Za-z0-9_+-]+…$/, '…').trimEnd()
  const runs: ChatRow['runs'] = capped
    ? capped.map((token) => ({
        __typename: 'LiveChatRun',
        text: token.type === 'text' ? token.value : token.label,
        url: null,
        videoId: null,
        startSeconds: null,
        browseId: null,
        emojiUrl: token.type === 'custom' ? token.url : null,
        emojiLabel: token.type === 'custom' ? token.label : null,
      }))
    : (() => {
        const segments = tokenizeCustomEmojis(displayText)
        return segments.length > 0
          ? segments.map((segment) => ({
              __typename: 'LiveChatRun',
              text: segment.text,
              url: null,
              videoId: null,
              startSeconds: null,
              browseId: null,
              emojiUrl: segment.emojiUrl ?? null,
              emojiLabel: segment.emojiLabel ?? null,
            }))
          : [{
              __typename: 'LiveChatRun',
              text: displayText,
              url: null,
              videoId: null,
              startSeconds: null,
              browseId: null,
              emojiUrl: null,
              emojiLabel: null,
            }]
      })()
  return {
    __typename: 'LiveChatMessage',
    id,
    kind: 'TEXT',
    text: displayText,
    runs,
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
