import { useEffect, useState } from 'preact/hooks'

import { fill, keepUnknown } from '../merge'

export type OverlayRunInput = {
  text?: string | null
  emojiUrl?: string | null
  emojiLabel?: string | null
  url?: string | null
  browseId?: string | null
}

export type OverlayTextAnimation = 'scroll' | 'shake' | 'pop' | 'bounce' | 'fade' | 'none'
export type OverlayEmojiAnimation = 'burst' | 'shatter' | 'bounce' | 'scroll' | 'fade' | 'none'
export type OverlayMessageKind = 'emoji-only' | 'caps' | 'question' | 'exclamation' | 'normal'
export type OverlayDisplayTimeMode = 'auto' | 'manual'
export type OverlayVerticalPosition = 'top' | 'bottom'
export type OverlayHorizontalAlign = 'left' | 'center' | 'right'

export type OverScreenBroadcaster = {
  id?: string | null
  name?: string | null
  handle?: string | null
}

export type OverScreenSettings = {
  enabled: boolean
  textAnimation: OverlayTextAnimation
  emojiAnimation: OverlayEmojiAnimation
  capsAnimation: OverlayTextAnimation
  questionAnimation: OverlayTextAnimation
  exclamationAnimation: OverlayTextAnimation
  fontFamily: OverlayFontFamily
  fontSizePx: number
  opacity: number
  showAvatar: boolean
  showAuthor: boolean
  emojiOnlyEnlarged: boolean
  styleByType: boolean
  slowModeMs: number
  hideViewerMentions: boolean
  hideBotReplies: boolean
  maxWords: number | null
  displayTimeMode: OverlayDisplayTimeMode
  displayTimeSec: number
  verticalPosition: OverlayVerticalPosition
  horizontalAlign: OverlayHorizontalAlign
  keepClearOfSubtitles: boolean
}

export type OverlayFontFamily = 'system' | 'rounded' | 'mono' | 'serif' | 'display'

export const OVERLAY_TEXT_ANIMATIONS: { value: OverlayTextAnimation, label: string }[] = [
  { value: 'scroll', label: 'Scroll across' },
  { value: 'shake', label: 'Shake' },
  { value: 'pop', label: 'Pop in' },
  { value: 'bounce', label: 'Bounce' },
  { value: 'fade', label: 'Fade' },
  { value: 'none', label: 'Off' },
]

export const OVERLAY_EMOJI_ANIMATIONS: { value: OverlayEmojiAnimation, label: string }[] = [
  { value: 'burst', label: 'Burst' },
  { value: 'shatter', label: 'Shatter' },
  { value: 'bounce', label: 'Bounce' },
  { value: 'scroll', label: 'Scroll across' },
  { value: 'fade', label: 'Fade' },
  { value: 'none', label: 'Off' },
]

export const OVERLAY_TYPE_ANIMATION_FIELDS: readonly {
  kind: Exclude<OverlayMessageKind, 'emoji-only' | 'normal'>
  key: 'capsAnimation' | 'questionAnimation' | 'exclamationAnimation'
  label: string
}[] = [
  { kind: 'caps', key: 'capsAnimation', label: 'ALL CAPS' },
  { kind: 'question', key: 'questionAnimation', label: 'Questions' },
  { kind: 'exclamation', key: 'exclamationAnimation', label: 'Exclamations' },
]

export const OVERLAY_FONT_FAMILIES: { value: OverlayFontFamily, label: string }[] = [
  { value: 'system', label: 'Default sans' },
  { value: 'rounded', label: 'Rounded' },
  { value: 'mono', label: 'Monospace' },
  { value: 'serif', label: 'Serif' },
  { value: 'display', label: 'Display bold' },
]

export const OVERLAY_FONT_STACKS: Record<OverlayFontFamily, string> = {
  system: "'Roboto', system-ui, -apple-system, sans-serif",
  rounded: "'ui-rounded', 'Hiragino Maru Gothic ProN', 'Quicksand', 'Roboto', sans-serif",
  mono: "ui-monospace, 'SFMono-Regular', 'Menlo', monospace",
  serif: "'Georgia', 'Times New Roman', serif",
  display: "'Impact', 'Arial Black', 'Roboto', sans-serif",
}

export const OVERLAY_DISPLAY_TIME_MODES: readonly { value: OverlayDisplayTimeMode, label: string }[] = [
  { value: 'auto', label: 'Automatic' },
  { value: 'manual', label: 'Manual' },
]

export const OVERLAY_VERTICAL_POSITIONS: readonly { value: OverlayVerticalPosition, label: string }[] = [
  { value: 'top', label: 'Top' },
  { value: 'bottom', label: 'Bottom' },
]

export const OVERLAY_HORIZONTAL_ALIGNS: readonly { value: OverlayHorizontalAlign, label: string }[] = [
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Center' },
  { value: 'right', label: 'Right' },
]

export const DEFAULT_OVER_SCREEN_SETTINGS: OverScreenSettings = {
  enabled: false,
  textAnimation: 'scroll',
  emojiAnimation: 'burst',
  capsAnimation: 'pop',
  questionAnimation: 'bounce',
  exclamationAnimation: 'pop',
  fontFamily: 'system',
  fontSizePx: 28,
  opacity: 0.92,
  showAvatar: true,
  showAuthor: true,
  emojiOnlyEnlarged: true,
  styleByType: true,
  slowModeMs: 0,
  hideViewerMentions: false,
  hideBotReplies: false,
  maxWords: null,
  displayTimeMode: 'auto',
  displayTimeSec: 5,
  verticalPosition: 'top',
  horizontalAlign: 'center',
  keepClearOfSubtitles: true,
}

export const OVER_SCREEN_KEY = 'yt-client:over-screen-messages'
const TEXT_ANIMATION_SET = new Set<string>(OVERLAY_TEXT_ANIMATIONS.map(item => item.value))
const EMOJI_ANIMATION_SET = new Set<string>(OVERLAY_EMOJI_ANIMATIONS.map(item => item.value))
const FONT_FAMILY_SET = new Set<string>(OVERLAY_FONT_FAMILIES.map(item => item.value))
const DISPLAY_MODE_SET = new Set<string>(OVERLAY_DISPLAY_TIME_MODES.map(item => item.value))
const VERTICAL_POS_SET = new Set<string>(OVERLAY_VERTICAL_POSITIONS.map(item => item.value))
const HORIZONTAL_ALIGN_SET = new Set<string>(OVERLAY_HORIZONTAL_ALIGNS.map(item => item.value))

const TYPE_ANIMATION_KEYS = {
  caps: 'capsAnimation',
  question: 'questionAnimation',
  exclamation: 'exclamationAnimation',
} as const

const coerceTextAnimation = (value: unknown, fallback: OverlayTextAnimation): OverlayTextAnimation => (
  typeof value === 'string' && TEXT_ANIMATION_SET.has(value)
    ? value as OverlayTextAnimation
    : fallback
)

const clampNumber = (value: unknown, fallback: number, min: number, max: number, round = true): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const bounded = Math.min(max, Math.max(min, value))
  return round ? Math.round(bounded) : bounded
}

const coerceMaxWords = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.round(Math.min(200, Math.max(1, value)))
}

/** Normalizes persisted or partial over-screen chat settings to safe defaults and bounds. */
export const coerceOverScreenSettings = (
  raw: Partial<Record<keyof OverScreenSettings, unknown>> | null | undefined,
): OverScreenSettings => {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_OVER_SCREEN_SETTINGS }
  const showAuthor = typeof raw.showAuthor === 'boolean' ? raw.showAuthor : DEFAULT_OVER_SCREEN_SETTINGS.showAuthor
  // Legacy persisted state only stored showAuthor; mirror it into showAvatar until explicitly customized.
  const showAvatar = typeof raw.showAvatar === 'boolean'
    ? raw.showAvatar
    : typeof raw.showAuthor === 'boolean'
      ? raw.showAuthor
      : DEFAULT_OVER_SCREEN_SETTINGS.showAvatar
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_OVER_SCREEN_SETTINGS.enabled,
    textAnimation: coerceTextAnimation(raw.textAnimation, DEFAULT_OVER_SCREEN_SETTINGS.textAnimation),
    emojiAnimation: typeof raw.emojiAnimation === 'string' && EMOJI_ANIMATION_SET.has(raw.emojiAnimation)
      ? raw.emojiAnimation as OverlayEmojiAnimation
      : DEFAULT_OVER_SCREEN_SETTINGS.emojiAnimation,
    capsAnimation: coerceTextAnimation(raw.capsAnimation, DEFAULT_OVER_SCREEN_SETTINGS.capsAnimation),
    questionAnimation: coerceTextAnimation(raw.questionAnimation, DEFAULT_OVER_SCREEN_SETTINGS.questionAnimation),
    exclamationAnimation: coerceTextAnimation(
      raw.exclamationAnimation,
      DEFAULT_OVER_SCREEN_SETTINGS.exclamationAnimation,
    ),
    fontFamily: typeof raw.fontFamily === 'string' && FONT_FAMILY_SET.has(raw.fontFamily)
      ? raw.fontFamily as OverlayFontFamily
      : DEFAULT_OVER_SCREEN_SETTINGS.fontFamily,
    fontSizePx: clampNumber(raw.fontSizePx, DEFAULT_OVER_SCREEN_SETTINGS.fontSizePx, 16, 56),
    opacity: clampNumber(raw.opacity, DEFAULT_OVER_SCREEN_SETTINGS.opacity, 0.2, 1, false),
    showAvatar,
    showAuthor,
    emojiOnlyEnlarged: typeof raw.emojiOnlyEnlarged === 'boolean'
      ? raw.emojiOnlyEnlarged
      : DEFAULT_OVER_SCREEN_SETTINGS.emojiOnlyEnlarged,
    styleByType: typeof raw.styleByType === 'boolean' ? raw.styleByType : DEFAULT_OVER_SCREEN_SETTINGS.styleByType,
    slowModeMs: clampNumber(raw.slowModeMs, DEFAULT_OVER_SCREEN_SETTINGS.slowModeMs, 0, 5_000),
    hideViewerMentions: typeof raw.hideViewerMentions === 'boolean'
      ? raw.hideViewerMentions
      : DEFAULT_OVER_SCREEN_SETTINGS.hideViewerMentions,
    hideBotReplies: typeof raw.hideBotReplies === 'boolean'
      ? raw.hideBotReplies
      : DEFAULT_OVER_SCREEN_SETTINGS.hideBotReplies,
    maxWords: coerceMaxWords(raw.maxWords),
    displayTimeMode: typeof raw.displayTimeMode === 'string' && DISPLAY_MODE_SET.has(raw.displayTimeMode)
      ? raw.displayTimeMode as OverlayDisplayTimeMode
      : DEFAULT_OVER_SCREEN_SETTINGS.displayTimeMode,
    displayTimeSec: clampNumber(raw.displayTimeSec, DEFAULT_OVER_SCREEN_SETTINGS.displayTimeSec, 2, 15),
    verticalPosition: typeof raw.verticalPosition === 'string' && VERTICAL_POS_SET.has(raw.verticalPosition)
      ? raw.verticalPosition as OverlayVerticalPosition
      : DEFAULT_OVER_SCREEN_SETTINGS.verticalPosition,
    horizontalAlign: typeof raw.horizontalAlign === 'string' && HORIZONTAL_ALIGN_SET.has(raw.horizontalAlign)
      ? raw.horizontalAlign as OverlayHorizontalAlign
      : DEFAULT_OVER_SCREEN_SETTINGS.horizontalAlign,
    keepClearOfSubtitles: typeof raw.keepClearOfSubtitles === 'boolean'
      ? raw.keepClearOfSubtitles
      : DEFAULT_OVER_SCREEN_SETTINGS.keepClearOfSubtitles,
  }
}

const readRaw = (area?: Storage | null): string | null | undefined => {
  try {
    if (area && area !== localStorage) return undefined
    return localStorage.getItem(OVER_SCREEN_KEY)
  } catch {
    return undefined
  }
}

const parseRaw = (raw: string | null): OverScreenSettings => {
  if (!raw) return { ...DEFAULT_OVER_SCREEN_SETTINGS }
  try {
    return coerceOverScreenSettings(JSON.parse(raw) as Partial<Record<keyof OverScreenSettings, unknown>>)
  } catch {
    return { ...DEFAULT_OVER_SCREEN_SETTINGS }
  }
}

const initialRaw = readRaw()
let cachedRaw: string | null | undefined = initialRaw
let persisted = true
let currentSettings = parseRaw(initialRaw ?? null)
let lastEmitted = JSON.stringify(currentSettings)
const listeners = new Set<(next: OverScreenSettings, elsewhere: boolean) => void>()

const latest = (): OverScreenSettings => {
  if (!persisted) return currentSettings
  const raw = readRaw()
  if (raw === undefined || raw === cachedRaw) return currentSettings
  cachedRaw = raw
  currentSettings = parseRaw(raw)
  return currentSettings
}

const emit = (next: OverScreenSettings, elsewhere = false) => {
  lastEmitted = JSON.stringify(next)
  for (const listener of listeners) listener(next, elsewhere)
}

if (typeof window !== 'undefined') window.addEventListener?.('storage', (event: StorageEvent) => {
  if (event.key !== OVER_SCREEN_KEY && event.key !== null) return
  const raw = readRaw(event.storageArea)
  if (raw === undefined) return
  cachedRaw = raw
  persisted = true
  const next = parseRaw(raw)
  currentSettings = next
  if (JSON.stringify(next) !== lastEmitted) emit(next, true)
})

export const getOverScreenSettings = (): OverScreenSettings => latest()

const commit = (next: OverScreenSettings, serialized = keepUnknown(readRaw(), parseRaw, next)): OverScreenSettings => {
  currentSettings = next
  try {
    localStorage.setItem(OVER_SCREEN_KEY, serialized)
    cachedRaw = serialized
    persisted = true
  } catch {
    // storage unavailable (private mode or quota)
    cachedRaw = undefined
    persisted = false
  }
  emit(next)
  return next
}

export const updateOverScreenSettings = (patch: Partial<OverScreenSettings>): OverScreenSettings =>
  commit(coerceOverScreenSettings({ ...latest(), ...patch }))

/** Replaces all that is stored, word for word: what only a newer build knows comes and goes with an account too. */
export const restoreOverScreenSettings = (values: OverScreenSettings): OverScreenSettings => {
  const next = coerceOverScreenSettings(values)
  const serialized = JSON.stringify(fill(values, next))
  return persisted && serialized === (readRaw() ?? JSON.stringify(latest())) ? latest() : commit(next, serialized)
}

export const resetOverScreenSettings = (): OverScreenSettings =>
  updateOverScreenSettings({
    ...DEFAULT_OVER_SCREEN_SETTINGS,
    enabled: latest().enabled,
  })

/** `elsewhere` tells a change followed from another tab from one made here. */
export const subscribeOverScreenSettings = (listener: (next: OverScreenSettings, elsewhere: boolean) => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Reactive subscription to persisted over-screen live chat settings. */
export const useOverScreenSettings = (): OverScreenSettings => {
  const [value, setValue] = useState<OverScreenSettings>(latest)
  useEffect(() => {
    setValue(latest())
    return subscribeOverScreenSettings(setValue)
  }, [])
  return value
}

export type OverlayEmojiToken =
  | { type: 'text', value: string }
  | { type: 'custom', url: string, label: string }

export type ClassifiedChatMessage = {
  kind: OverlayMessageKind
  emojis: OverlayEmojiToken[]
}

const EMOJI_TOKEN_RE = /(?:[#*0-9]\uFE0F?\u20E3|[\u{1F1E6}-\u{1F1FF}]{2}|(?:[\u00A9\u00AE\u2122]\uFE0F|(?![\u00A9\u00AE\u2122](?!\uFE0F))\p{Extended_Pictographic})(?:(?:\uFE0F|\u200D|\p{Emoji_Modifier})\p{Extended_Pictographic}?)*)/gu

/** Extracts Unicode + custom emoji runs and detects message punctuation/casing categories. */
export const classifyChatMessage = (
  text: string,
  runs?: readonly OverlayRunInput[] | null,
): ClassifiedChatMessage => {
  const emojis: OverlayEmojiToken[] = []
  let remainingText = ''

  if (runs && runs.length > 0) {
    for (const run of runs) {
      if (run.emojiUrl) {
        emojis.push({ type: 'custom', url: run.emojiUrl, label: run.emojiLabel || run.text || 'emoji' })
      } else if (run.text) {
        const matches = run.text.match(EMOJI_TOKEN_RE)
        if (matches) {
          for (const token of matches) emojis.push({ type: 'text', value: token })
        }
        remainingText += run.text.replace(EMOJI_TOKEN_RE, '')
      }
    }
  } else {
    const matches = text.match(EMOJI_TOKEN_RE)
    if (matches) {
      for (const token of matches) emojis.push({ type: 'text', value: token })
    }
    remainingText = text.replace(EMOJI_TOKEN_RE, '')
  }

  const residual = remainingText.replace(/[\s\uFE0E\uFE0F\u200D]+/g, '')
  if (emojis.length > 0 && residual.length === 0) {
    return { kind: 'emoji-only', emojis }
  }

  const trimmed = text.trim()
  if (trimmed.endsWith('?')) {
    return { kind: 'question', emojis }
  }
  const letters = trimmed.match(/[A-Za-z]/g)
  if (letters && letters.length >= 4 && !/[a-z]/.test(trimmed)) {
    return { kind: 'caps', emojis }
  }
  if (trimmed.endsWith('!')) {
    return { kind: 'exclamation', emojis }
  }
  return { kind: 'normal', emojis }
}

const URL_IN_TEXT_RE = /https?:\/\/[^\s<>"'`)\]]+|www\.[^\s<>"'`)\]]+/gi

const WORD_SEGMENTER = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'word' })
  : undefined

const countPlainSegmentWords = (segment: string): number => {
  const withoutEmoji = segment.replace(EMOJI_TOKEN_RE, ' ').replace(/[\uFE0E\uFE0F\u200D]+/g, ' ')
  if (!withoutEmoji.trim()) return 0
  if (WORD_SEGMENTER) {
    let words = 0
    for (const part of WORD_SEGMENTER.segment(withoutEmoji)) {
      if (part.isWordLike) words += 1
    }
    return words
  }
  const fallbackMatches = withoutEmoji.match(/[\p{L}\p{N}_]+(?:['’-][\p{L}\p{N}]+)*/gu)
  return fallbackMatches ? fallbackMatches.length : 0
}

const stripInlineUrls = (raw: string): { stripped: string, urlCount: number } => {
  URL_IN_TEXT_RE.lastIndex = 0
  let urlCount = 0
  const stripped = raw.replace(URL_IN_TEXT_RE, () => {
    urlCount += 1
    return ' '
  })
  return { stripped, urlCount }
}

const countWordsInPlainString = (raw: string, names: readonly string[]): number => {
  const { stripped, urlCount } = stripInlineUrls(plainWidth(raw))
  let total = urlCount
  let last = 0
  for (const mention of readOverlayMentions(stripped, names)) {
    total += countPlainSegmentWords(stripped.slice(last, mention.start)) + 1
    last = mention.end
  }
  return total + countPlainSegmentWords(stripped.slice(last))
}

/**
 * Counts words in the message body only (ignoring author metadata and emojis).
 * Each URL or `@mention` counts as one word, `@` followed by one of `mentionNames` (spaces allowed) included,
 * and `Intl.Segmenter` handles scripts without spaces.
 */
export const countOverlayMessageWords = (
  text: string,
  runs?: readonly OverlayRunInput[] | null,
  mentionNames: readonly (string | null | undefined)[] = [],
): number => {
  const names = mentionNameList(mentionNames)
  if (runs && runs.length > 0) {
    let total = 0
    let pendingPlain = ''
    const flushPending = () => {
      if (!pendingPlain) return
      total += countWordsInPlainString(pendingPlain, names)
      pendingPlain = ''
    }
    for (const run of runs) {
      if (run.emojiUrl) {
        flushPending()
        continue
      }
      if (run.url) {
        flushPending()
        if (run.text || run.url) total += 1
        continue
      }
      if (run.text) pendingPlain += run.text
    }
    flushPending()
    return total
  }
  return countWordsInPlainString(text, names)
}

// Full-width forms (＠, ｓｔｒｅａｍｅｒ, １０：３０) read as the plain ones, half-width katakana as full-width, and accents
// typed apart (NFC) as one letter. Unlike NFKC this leaves emoji such as ㊗ or ™ alone, so they still count as emoji.
const plainWidth = (value: string): string =>
  value.normalize('NFC')
    .replace(/[\uff01-\uff5e]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
    .replace(/[\uff61-\uff9f]+/g, (kana) => kana.normalize('NFKC'))

// Greek capitals lowercase to a final ς at the end of a word but to σ one letter at a time, so both read as σ.
const foldCase = (value: string): string => value.toLowerCase().replace(/ς/g, 'σ')

const normalizeHandleToken = (value: string | null | undefined): string | undefined => {
  const trimmed = value ? foldCase(plainWidth(value).trim()) : undefined
  if (!trimmed) return undefined
  return trimmed.startsWith('@') ? trimmed.slice(1) : trimmed
}

const buildBroadcasterKeys = (broadcaster?: OverScreenBroadcaster): Set<string> => {
  const keys = new Set<string>()
  const handle = normalizeHandleToken(broadcaster?.handle)
  if (handle) keys.add(handle)
  const name = normalizeHandleToken(broadcaster?.name)
  if (name) {
    keys.add(name)
    const compact = name.replace(/\s+/g, '')
    if (compact) keys.add(compact)
  }
  return keys
}

// CJK text joins what it follows with no space: it opens a mention (すごい@alice), ends a Latin handle (@aliceさん) and
// follows a name as an honorific (さん, 様, 님, 老师). Script_Extensions also takes in ー and the CJK punctuation.
// The middle dot and combining marks also carry those scripts, but they belong to handles in every script.
const ATTACHED = String.raw`(?:(?![·\u0300-\u036f])[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}])`
const HANDLE_CHARS = String.raw`\p{L}\p{N}\p{M}_.·\-`
// After a letter or digit of a spaced script `@` is an email address, and after `/` a channel path.
const MENTION_AT_RE = new RegExp(String.raw`(?<=^|[^\p{L}\p{N}\p{M}_/]|${ATTACHED})[@＠]`, 'gu')
const MENTION_HANDLE_RE = new RegExp(String.raw`(?:(?!${ATTACHED})[${HANDLE_CHARS}])+|[${HANDLE_CHARS}]+`, 'uy')
const MENTION_NAME_END_RE = new RegExp(String.raw`[.·\-]*(?:$|[^${HANDLE_CHARS}]|${ATTACHED})`, 'uy')
// After a number of 3 or more digits, a CJK letter makes it a count (＠500円, ＠100人) unless it starts an honorific,
// which keeps it a handle (@123さん); punctuation after it keeps it a handle too (@12345。).
const HONORIFIC = '(?:さん|さま|様|ちゃん|くん|君|氏|殿|たん|サン|チャン|クン|先生|せんせい|先輩|老师|老師|桑|酱|醬|님|씨)'
// A time or a count, never a handle (handles have at least 3 characters): @5pm, @10:30, ＠1人 (Japanese 'N more') and
// ＠500円 (a unit price), but not @2pac or @4-ever. A number joined to more digits (@1.5x, @1-2pm) reads as a handle,
// the price of keeping @24-7news one.
const MENTION_TIME_RE = new RegExp(
  String.raw`(?:\d{1,2}(?:[:.h]\d\d)?(?:\s?[ap]m)?(?!(?!${ATTACHED})[\p{L}\p{N}_]|[.·\-][\p{L}\p{N}])`
    + String.raw`|\d{3,}(?:,\d{3})*(?=(?=\p{L})${ATTACHED})(?!${HONORIFIC}))`,
  'iuy',
)
const MENTION_POSSESSIVE_RE = /['’]s(?![\p{L}\p{N}_])/uy

type OverlayMention = { start: number, end: number, name?: string }

const mentionNameList = (names: readonly (string | null | undefined)[]): string[] => {
  const keys = new Set<string>()
  for (const name of names) {
    const key = normalizeHandleToken(name)
    if (key) keys.add(key)
  }
  return [...keys].sort((a, b) => b.length - a.length)
}

// Where a handle written at `from` ends, or undefined for kaomoji eyes (@_@, @o@) and times (@5pm, @10:30).
const readHandleEnd = (text: string, from: number): number | undefined => {
  MENTION_HANDLE_RE.lastIndex = from
  const raw = MENTION_HANDLE_RE.exec(text)?.[0] ?? ''
  const handle = raw.replace(/[.·-]+$/u, '')
  const eyes = handle.length <= 2 && /[@＠]/.test(text[from + raw.length] ?? '')
  MENTION_TIME_RE.lastIndex = from
  if (!handle || eyes || MENTION_TIME_RE.test(text)) return undefined
  return from + handle.length
}

// Where the lowercase `name` written at `from` ends, compared letter by letter: lowercasing can change a length (İ).
const nameEndAt = (text: string, from: number, name: string): number | undefined => {
  let folded = ''
  let index = from
  while (folded.length < name.length && index < text.length) {
    const char = String.fromCodePoint(text.codePointAt(index) ?? 0)
    folded += foldCase(char)
    index += char.length
    if (!name.startsWith(folded)) return undefined
  }
  return folded === name ? index : undefined
}

// `names` are lowercase and longest first, so `@Streamer Fan` reads as that viewer and not as `@streamer`.
const readOverlayMentions = (text: string, names: readonly string[]): OverlayMention[] => {
  const mentions: OverlayMention[] = []
  for (const { index: start } of text.matchAll(MENTION_AT_RE)) {
    const from = start + 1
    let name: string | undefined
    let end: number | undefined
    for (const candidate of names) {
      const nameEnd = nameEndAt(text, from, candidate)
      if (nameEnd === undefined) continue
      MENTION_NAME_END_RE.lastIndex = nameEnd
      if (!MENTION_NAME_END_RE.test(text)) continue
      name = candidate
      end = nameEnd
      break
    }
    end ??= readHandleEnd(text, from)
    if (end === undefined) continue
    MENTION_POSSESSIVE_RE.lastIndex = end
    if (MENTION_POSSESSIVE_RE.test(text)) end += 2
    mentions.push({ start, end, name })
  }
  return mentions
}

/**
 * True when an over-screen message contains `@` viewer mentions without mentioning the broadcaster.
 * Broadcaster mentions take precedence even when another viewer is mentioned in the same message.
 * `mentionNames` are the chat's own mention tags; the longest name after `@` decides who is mentioned.
 */
export const shouldHideOverlayViewerMention = (
  text: string,
  runs: readonly OverlayRunInput[] | null | undefined,
  broadcaster?: OverScreenBroadcaster,
  mentionNames: readonly (string | null | undefined)[] = [],
): boolean => {
  const broadcasterKeys = buildBroadcasterKeys(broadcaster)
  const broadcasterId = broadcaster?.id?.trim() || undefined
  const names = mentionNameList([...broadcasterKeys, ...mentionNames])
  let hasMention = false
  let mentionsBroadcaster = false

  const scanText = (raw: string) => {
    for (const mention of readOverlayMentions(stripInlineUrls(plainWidth(raw)).stripped, names)) {
      hasMention = true
      if (mention.name !== undefined && broadcasterKeys.has(mention.name)) mentionsBroadcaster = true
    }
  }

  if (runs && runs.length > 0) {
    let pending = ''
    for (const run of runs) {
      // A channel link carries a url too (YouTube pairs browseEndpoint with webCommandMetadata.url), and is read as text.
      const linksBroadcaster = Boolean(broadcasterId && run.browseId === broadcasterId && /^\s*[@＠]/.test(run.text ?? ''))
      if (run.emojiUrl || linksBroadcaster || (run.url && !run.browseId)) {
        scanText(pending)
        pending = ''
        if (linksBroadcaster) {
          hasMention = true
          mentionsBroadcaster = true
        }
        continue
      }
      if (run.text) pending += run.text
    }
    scanText(pending)
  } else {
    scanText(text)
  }

  return hasMention && !mentionsBroadcaster
}

const KNOWN_BOT_KEYS = new Set([
  'nightbot',
  'streamelements',
  'streamlabs',
  'moobot',
  'fossabot',
  'wizebot',
  'botrix',
  'cloudbot',
  'deepbot',
  'phantombot',
  'botisimo',
  'restreambot',
  'soundalerts',
  'pretzelrocks',
  'sery_bot',
  'serybot',
  'stay_hydrated_bot',
  'stayhydratedbot',
  'streamstickers',
  'mixitupbot',
  'streamerbot',
  'streamer.bot',
  'kofistreambot',
  'ankhbot',
  'coebot',
  'ytbot',
])

const isRecognizedBotAuthor = (
  author: { name?: string | null, handle?: string | null } | null | undefined,
  isModerator: boolean | null | undefined,
): boolean => {
  if (!author) return false
  const candidates = [normalizeHandleToken(author.handle), normalizeHandleToken(author.name)]
    .filter((value): value is string => Boolean(value))
  for (const key of candidates) {
    if (KNOWN_BOT_KEYS.has(key)) return true
    if (isModerator === true && /(?:^|[_.\s-])bot$/.test(key)) {
      return true
    }
  }
  return false
}

const BOT_ANNOUNCEMENT_PREFIX_RE = /^(?:announcement|announcements|reminder|schedule\s+reminder|notice|welcome)\s*:/i
// A bot's own moderation notice, such as Nightbot's spam filter ("@user -> Please stop spamming caps [warning]").
const BOT_MODERATION_SUFFIX_RE = /\[(?:warning|timeout|ban(?:ned)?)\]\s*$/i
// A bot's greeting or thanks ("@newbie, welcome to the stream!", "Thanks for the follow!").
const BOT_GREETING_RE = /^(?:@[^\s,]+,?\s+)?(?:welcome|thanks?(?:\s+you)?\s+for)\b/i
// Shapes only a command reply takes: a reply addressed to a viewer ("@user -> ...") or naming its command ("!uptime -> ...").
const BOT_COMMAND_ARROW_RE = /^(?:@[^\s,]+\s*(?:->|=>|:)|![a-z0-9_-]+\s*(?:->|=>|:)|(?:->|=>)\s*\S)/i
const BOT_TARGETED_STATUS_RE = /^@[^\s,]+,\s+(?:the\s+stream|you\s+have|your\s+|currently\s+|next\s+)/i

// A reply-only shape always counts; any other bot line counts only right after a viewer's !command.
const isBotCommandReplyText = (rawText: string, followsCommand: boolean): boolean => {
  const trimmed = rawText.trim()
  if (!trimmed || [BOT_ANNOUNCEMENT_PREFIX_RE, BOT_MODERATION_SUFFIX_RE, BOT_GREETING_RE].some((re) => re.test(trimmed))) {
    return false
  }
  return followsCommand || BOT_COMMAND_ARROW_RE.test(trimmed) || BOT_TARGETED_STATUS_RE.test(trimmed)
}

/** True when a viewer message starts with a `!command` token that could trigger an automated bot response. */
export const isOverlayCommandTrigger = (text: string): boolean => /^![a-z0-9_-]{1,32}\b/i.test(text.trim())

const BOT_COMMAND_WINDOW_MS = 8_000

/**
 * Recognizes automated chat bot command responses (e.g. `Nightbot` posting `Stream Title: Gaming`)
 * while preserving ordinary viewer chat, human moderator notes, and non-command bot announcements.
 */
export const isOverlayBotCommandReply = (
  row: {
    kind?: string | null
    isOwner?: boolean | null
    isModerator?: boolean | null
    text: string
    author?: { name?: string | null, handle?: string | null } | null
  },
  recentCommandAtMs?: number,
  nowMs = Date.now(),
): boolean => {
  if (row.kind && row.kind !== 'TEXT') return false
  if (row.isOwner === true) return false
  if (!isRecognizedBotAuthor(row.author, row.isModerator)) return false
  const followsCommand = recentCommandAtMs !== undefined && nowMs - recentCommandAtMs <= BOT_COMMAND_WINDOW_MS
  return isBotCommandReplyText(row.text, followsCommand)
}

export type OverlayFilterContext = {
  broadcaster?: OverScreenBroadcaster
  recentCommandAtMs?: number
  nowMs?: number
  enableLiveChatFilters?: boolean
  /** Tags the chat's mention picker inserts after `@` (handles, or names of authors with none). */
  mentionNames?: readonly string[]
}

export type OverlayFilterReason = 'viewer-mention' | 'bot-reply' | 'word-limit'

/** Evaluates viewer mention, bot command reply, and word-limit filters before rate-limiting. */
export const shouldFilterOverlayMessage = (
  row: {
    kind?: string | null
    isOwner?: boolean | null
    isModerator?: boolean | null
    text: string
    runs?: readonly OverlayRunInput[] | null
    author?: { name?: string | null, handle?: string | null } | null
  },
  settings: Pick<OverScreenSettings, 'hideViewerMentions' | 'hideBotReplies' | 'maxWords'>,
  context: OverlayFilterContext = {},
): { accepted: true } | { accepted: false, reason: OverlayFilterReason } => {
  const runLiveFilters = context.enableLiveChatFilters !== false
  if (runLiveFilters && settings.hideBotReplies && isOverlayBotCommandReply(row, context.recentCommandAtMs, context.nowMs)) {
    return { accepted: false, reason: 'bot-reply' }
  }
  if (runLiveFilters && settings.hideViewerMentions && shouldHideOverlayViewerMention(row.text, row.runs, context.broadcaster, context.mentionNames)) {
    return { accepted: false, reason: 'viewer-mention' }
  }
  if (settings.maxWords !== null) {
    const words = countOverlayMessageWords(row.text, row.runs, [
      context.broadcaster?.name,
      context.broadcaster?.handle,
      ...(context.mentionNames ?? []),
    ])
    if (words > settings.maxWords) {
      return { accepted: false, reason: 'word-limit' }
    }
  }
  return { accepted: true }
}

/** Enforces client-side over-screen throttling based on elapsed milliseconds since last spawn. */
export const shouldAcceptOverlayMessage = (
  lastSpawnedAtMs: number | undefined,
  nowMs: number,
  slowModeMs: number,
): boolean => {
  if (slowModeMs <= 0 || lastSpawnedAtMs === undefined) return true
  return nowMs - lastSpawnedAtMs >= slowModeMs
}

/** Chooses the animation preset to apply for a classified message. */
export const resolveOverlayAnimation = (
  kind: OverlayMessageKind,
  settings: Pick<OverScreenSettings, 'textAnimation' | 'emojiAnimation' | 'styleByType'>
    & Partial<Pick<OverScreenSettings, 'capsAnimation' | 'questionAnimation' | 'exclamationAnimation'>>,
): OverlayTextAnimation | OverlayEmojiAnimation => {
  if (kind === 'emoji-only') return settings.emojiAnimation
  if (settings.styleByType && kind in TYPE_ANIMATION_KEYS) {
    const key = TYPE_ANIMATION_KEYS[kind as keyof typeof TYPE_ANIMATION_KEYS]
    return settings[key] ?? DEFAULT_OVER_SCREEN_SETTINGS[key]
  }
  return settings.textAnimation
}

/**
 * Computes message display duration in milliseconds using either Manual fixed seconds
 * or Automatic reading-time scaling based on body words and length.
 */
export const computeOverlayDisplayDurationMs = (
  text: string,
  runs: readonly OverlayRunInput[] | null | undefined,
  classified: ClassifiedChatMessage,
  animation: OverlayTextAnimation | OverlayEmojiAnimation,
  settings: Pick<OverScreenSettings, 'displayTimeMode' | 'displayTimeSec'>,
): number => {
  if (settings.displayTimeMode === 'manual') {
    const sec = clampNumber(settings.displayTimeSec, DEFAULT_OVER_SCREEN_SETTINGS.displayTimeSec, 2, 15)
    return sec * 1_000
  }
  if (classified.kind === 'emoji-only') return 3_000
  const words = countOverlayMessageWords(text, runs)
  const chars = text.replace(EMOJI_TOKEN_RE, '').trim().length
  const baseMs = animation === 'scroll' ? 5_000 : 3_200
  const readingMs = Math.max(words * 280, chars * 45)
  return Math.min(12_000, baseMs + readingMs)
}

/** Clamps a contained overlay bubble inside `[gutterPx, container - item - gutterPx]` bounds. */
export const clampContainedOverlayPosition = ({
  containerWidth,
  containerHeight,
  itemWidth,
  itemHeight,
  leftPct,
  topPct,
  gutterPx = 12,
}: {
  containerWidth: number
  containerHeight: number
  itemWidth: number
  itemHeight: number
  leftPct: number
  topPct: number
  gutterPx?: number
}): { leftPx: number, topPx: number } => {
  const safeWidth = Number.isFinite(containerWidth) && containerWidth > 0 ? containerWidth : 0
  const safeHeight = Number.isFinite(containerHeight) && containerHeight > 0 ? containerHeight : 0
  const safeItemWidth = Number.isFinite(itemWidth) && itemWidth > 0 ? itemWidth : 0
  const safeItemHeight = Number.isFinite(itemHeight) && itemHeight > 0 ? itemHeight : 0
  const safeGutter = Number.isFinite(gutterPx) && gutterPx >= 0 ? gutterPx : 0

  const effGutterX = Math.min(safeGutter, Math.max(0, (safeWidth - safeItemWidth) / 2))
  const effGutterY = Math.min(safeGutter, Math.max(0, (safeHeight - safeItemHeight) / 2))
  const minLeft = effGutterX
  const maxLeft = Math.max(minLeft, safeWidth - safeItemWidth - effGutterX)
  const minTop = effGutterY
  const maxTop = Math.max(minTop, safeHeight - safeItemHeight - effGutterY)

  const desiredLeft = (safeWidth * leftPct) / 100
  const desiredTop = (safeHeight * topPct) / 100

  return {
    leftPx: Math.round(Math.max(minLeft, Math.min(desiredLeft, maxLeft))),
    topPx: Math.round(Math.max(minTop, Math.min(desiredTop, maxTop))),
  }
}

const CENTER_ROW_JITTER = [0, 0.05, -0.05, 0.05, -0.05] as const

/** How far the Burst animation lifts a message by its end, in px, and how much it has grown by then. */
export const BURST_RISE_PX = 56
export const BURST_END_SCALE = 1.45

/** The room a message needs above its box to stay inside the stage as it animates: Burst rises and grows. */
export const overlayRiseHeadroomPx = (
  animation: OverlayTextAnimation | OverlayEmojiAnimation,
  itemHeight: number,
): number => animation === 'burst' ? Math.ceil(BURST_RISE_PX + ((BURST_END_SCALE - 1) / 2) * itemHeight) : 0

/**
 * Places an over-screen message according to vertical zone, horizontal alignment, bounds,
 * available vertical rows scaled to item height, and optional lower subtitle clearance.
 * `riseHeadroomPx` keeps that much room above the message, as far as the message still fits above the subtitle band.
 */
export const computeOverlayItemPlacement = ({
  containerWidth,
  containerHeight,
  itemWidth,
  itemHeight,
  laneIndex,
  verticalPosition,
  horizontalAlign,
  keepClearOfSubtitles,
  subtitleBottomClearancePx = 0,
  gutterPx = 12,
  isScroll = false,
  riseHeadroomPx = 0,
}: {
  containerWidth: number
  containerHeight: number
  itemWidth: number
  itemHeight: number
  laneIndex: number
  verticalPosition: OverlayVerticalPosition
  horizontalAlign: OverlayHorizontalAlign
  keepClearOfSubtitles: boolean
  subtitleBottomClearancePx?: number
  gutterPx?: number
  isScroll?: boolean
  riseHeadroomPx?: number
}): { leftPx: number, topPx: number } => {
  const safeWidth = Number.isFinite(containerWidth) && containerWidth > 0 ? containerWidth : 0
  const safeHeight = Number.isFinite(containerHeight) && containerHeight > 0 ? containerHeight : 0
  const safeItemWidth = Number.isFinite(itemWidth) && itemWidth > 0 ? itemWidth : 0
  const safeItemHeight = Number.isFinite(itemHeight) && itemHeight > 0 ? itemHeight : 0
  const safeGutter = Number.isFinite(gutterPx) && gutterPx >= 0 ? gutterPx : 0

  const effGutterX = Math.min(safeGutter, Math.max(0, (safeWidth - safeItemWidth) / 2))
  const effGutterY = Math.min(safeGutter, Math.max(0, (safeHeight - safeItemHeight) / 2))
  const minLeft = effGutterX
  const maxLeft = Math.max(minLeft, safeWidth - safeItemWidth - effGutterX)
  const slackX = maxLeft - minLeft
  const centered = (safeWidth - safeItemWidth) / 2

  const safeLaneIndex = Math.max(0, Math.floor(laneIndex))
  const safeHeadroom = Number.isFinite(riseHeadroomPx) && riseHeadroomPx > 0 ? riseHeadroomPx : 0
  const requestedClearance = verticalPosition === 'bottom' && keepClearOfSubtitles && Number.isFinite(subtitleBottomClearancePx)
    ? Math.max(0, subtitleBottomClearancePx)
    : 0
  const bandEdge = safeHeight - safeItemHeight - Math.max(effGutterY, requestedClearance)
  const minTop = Math.max(effGutterY, Math.min(safeHeadroom, bandEdge))
  const absoluteMaxTop = Math.max(minTop, safeHeight - safeItemHeight - effGutterY)
  const bottomEdge = Math.max(minTop, bandEdge)
  const zoneLimit = verticalPosition === 'bottom'
    ? Math.min(bottomEdge - minTop, Math.round(safeHeight * 0.56))
    : Math.min(absoluteMaxTop - minTop, Math.max(0, Math.round(safeHeight * 0.56) - safeItemHeight))
  const zoneSpan = Math.max(0, zoneLimit)
  const rowPitch = Math.max(1, safeItemHeight + 8)
  const laneCount = zoneSpan > 0
    ? Math.max(1, Math.min(12, Math.floor(zoneSpan / rowPitch) + 1))
    : 1
  const rowSlot = safeLaneIndex % laneCount
  const cycle = Math.floor(safeLaneIndex / laneCount)
  const effectiveRowPitch = laneCount > 1 ? Math.min(rowPitch, zoneSpan / (laneCount - 1)) : 0

  let desiredLeft: number
  const lateralStep = Math.max(safeItemWidth + 16, Math.round(slackX * 0.28))
  const maxSideCols = slackX > 0 ? Math.max(1, Math.min(2, 1 + Math.floor(slackX / lateralStep))) : 1
  if (horizontalAlign === 'left') {
    const col = cycle % maxSideCols
    desiredLeft = minLeft + col * lateralStep
  } else if (horizontalAlign === 'right') {
    const col = cycle % maxSideCols
    desiredLeft = maxLeft - col * lateralStep
  } else if (isScroll) {
    desiredLeft = centered
  } else {
    const rowJitter = CENTER_ROW_JITTER[rowSlot % CENTER_ROW_JITTER.length] ?? 0
    const baseCenter = centered + rowJitter * slackX
    const maxCenterSteps = slackX > 0 ? Math.floor((slackX / 2) / lateralStep) : 0
    const centerCols = 1 + 2 * maxCenterSteps
    const col = cycle % centerCols
    if (col === 0) {
      desiredLeft = baseCenter
    } else {
      const preferLeft = rowJitter >= 0 ? (col % 2 === 1) : (col % 2 === 0)
      const tier = Math.ceil(col / 2)
      const shift = tier * lateralStep
      const leftCandidate = baseCenter - shift
      const rightCandidate = baseCenter + shift
      desiredLeft = preferLeft
        ? (leftCandidate >= minLeft ? leftCandidate : Math.min(maxLeft, rightCandidate))
        : (rightCandidate <= maxLeft ? rightCandidate : Math.max(minLeft, leftCandidate))
    }
  }
  const leftPx = Math.round(Math.max(minLeft, Math.min(desiredLeft, maxLeft)))

  const desiredTop = verticalPosition === 'bottom'
    ? bottomEdge - rowSlot * effectiveRowPitch
    : minTop + rowSlot * effectiveRowPitch

  return {
    leftPx,
    topPx: Math.round(Math.max(minTop, Math.min(desiredTop, absoluteMaxTop))),
  }
}

// A placed overlay message's box; a scrolling message spans its whole row, since it crosses the player.
export type OverlayPlacedRect = { leftPx: number, topPx: number, right: number, bottom: number }

const OVERLAY_PLACEMENT_GAP_PX = 4
// More than lanes (12) times side columns ever reach.
const OVERLAY_MAX_LANE_PROBES = 48

/** The box a message takes at a lane, from computeOverlayItemPlacement. */
export const computeOverlayItemRect = (args: Parameters<typeof computeOverlayItemPlacement>[0]): OverlayPlacedRect => {
  const { leftPx, topPx } = computeOverlayItemPlacement(args)
  return args.isScroll
    ? { leftPx: 0, topPx, right: args.containerWidth, bottom: topPx + args.itemHeight }
    : { leftPx, topPx, right: leftPx + args.itemWidth, bottom: topPx + args.itemHeight }
}

/** Whether `rect` comes within the placement gap of any of `others`. */
export const overlapsOverlayRect = (rect: OverlayPlacedRect, others: readonly OverlayPlacedRect[]): boolean =>
  others.some((other) =>
    rect.leftPx < other.right + OVERLAY_PLACEMENT_GAP_PX && other.leftPx < rect.right + OVERLAY_PLACEMENT_GAP_PX
    && rect.topPx < other.bottom + OVERLAY_PLACEMENT_GAP_PX && other.topPx < rect.bottom + OVERLAY_PLACEMENT_GAP_PX)

/** The first lane position free of every placed message, or undefined when the zone has no free position left. */
export const chooseOverlayPlacement = (
  placeAt: (laneIndex: number) => OverlayPlacedRect,
  placed: Iterable<OverlayPlacedRect>,
): OverlayPlacedRect | undefined => {
  const others = [...placed]
  for (let lane = 0; lane < OVERLAY_MAX_LANE_PROBES; lane += 1) {
    const candidate = placeAt(lane)
    if (!overlapsOverlayRect(candidate, others)) return candidate
  }
  return undefined
}
