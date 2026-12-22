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
import { fill, keepUnknown } from '../merge'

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
  /** Replaces all that is stored, word for word: what only a newer build knows comes and goes with an account too. */
  restore: (values: PartyChatSettings) => PartyChatSettings
  /** Restores overlay customization and panel settings while keeping the current over-screen toggle. */
  reset: () => PartyChatSettings
  /** `elsewhere` tells a change followed from another tab from one made here. */
  subscribe: (listener: (next: PartyChatSettings, elsewhere: boolean) => void) => () => void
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

const readRawPartyChatSettings = (
  storage: StorageLike | undefined,
  area?: Storage | null,
): { raw: string | null, legacyToggle: string | null } | undefined => {
  if (!storage) return undefined
  if (area && area !== storage) return undefined
  try {
    return {
      raw: storage.getItem(PARTY_CHAT_SETTINGS_KEY),
      legacyToggle: storage.getItem(PARTY_OVER_SCREEN_KEY),
    }
  } catch {
    return undefined
  }
}

const parseRawPartyChatSettings = (
  entry: { raw: string | null, legacyToggle: string | null } | undefined,
): PartyChatSettings => {
  try {
    if (entry?.raw) {
      return coercePartyChatSettings(JSON.parse(entry.raw) as Partial<Record<keyof PartyChatSettings, unknown>>)
    }
    if (entry?.legacyToggle === 'true') {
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
  const initialEntry = readRawPartyChatSettings(storageOf())
  let cachedKey = initialEntry ? `${initialEntry.raw ?? ''}\0${initialEntry.legacyToggle ?? ''}` : undefined
  let persisted = true
  let current = parseRawPartyChatSettings(initialEntry)
  let lastEmitted = JSON.stringify(current)
  let previewActive = false
  const listeners = new Set<(next: PartyChatSettings, elsewhere: boolean) => void>()
  const previewActiveListeners = new Set<(active: boolean) => void>()

  const emit = (next: PartyChatSettings, elsewhere = false) => {
    lastEmitted = JSON.stringify(next)
    for (const listener of Array.from(listeners)) listener(next, elsewhere)
  }

  const latest = (): PartyChatSettings => {
    if (!persisted) return current
    const entry = readRawPartyChatSettings(storageOf())
    if (!entry) return current
    const nextKey = `${entry.raw ?? ''}\0${entry.legacyToggle ?? ''}`
    if (nextKey === cachedKey) return current
    cachedKey = nextKey
    current = parseRawPartyChatSettings(entry)
    return current
  }

  const notifyPreviewActive = (next: boolean) => {
    if (previewActive === next) return
    previewActive = next
    for (const listener of Array.from(previewActiveListeners)) listener(next)
  }

  const readStored = () => readRawPartyChatSettings(storageOf())?.raw

  const write = (
    next: PartyChatSettings,
    serialized = keepUnknown(readStored(), raw => parseRawPartyChatSettings({ raw, legacyToggle: null }), next),
  ) => {
    current = next
    const storage = storageOf()
    try {
      storage?.setItem(PARTY_CHAT_SETTINGS_KEY, serialized)
      const legacyToggle = storage?.getItem(PARTY_OVER_SCREEN_KEY) ?? null
      cachedKey = `${serialized}\0${legacyToggle}`
      persisted = true
    } catch {
      // storage unavailable (private mode or quota)
      cachedKey = undefined
      persisted = false
    }
    emit(next)
    return next
  }

  if (!explicitStorage && typeof window !== 'undefined') window.addEventListener?.('storage', (event: StorageEvent) => {
    if (event.key !== PARTY_CHAT_SETTINGS_KEY && event.key !== PARTY_OVER_SCREEN_KEY && event.key !== null) return
    const entry = readRawPartyChatSettings(storageOf(), event.storageArea)
    if (!entry) return
    cachedKey = `${entry.raw ?? ''}\0${entry.legacyToggle ?? ''}`
    persisted = true
    const next = parseRawPartyChatSettings(entry)
    current = next
    if (JSON.stringify(next) !== lastEmitted) emit(next, true)
  })

  return {
    get: () => latest(),
    update: (patch) => {
      const base = latest()
      return write(coercePartyChatSettings({
        ...base,
        ...patch,
        overScreen: patch.overScreen
          ? { ...base.overScreen, ...patch.overScreen }
          : base.overScreen,
      }))
    },
    restore: (values) => {
      const next = coercePartyChatSettings(values)
      const serialized = JSON.stringify(fill(values, next))
      return persisted && serialized === (readStored() ?? JSON.stringify(latest())) ? latest() : write(next, serialized)
    },
    reset: () => {
      const base = latest()
      notifyPreviewActive(false)
      return write({
        ...DEFAULT_PARTY_CHAT_SETTINGS,
        overScreen: {
          ...DEFAULT_OVER_SCREEN_SETTINGS,
          enabled: base.overScreen.enabled,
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
