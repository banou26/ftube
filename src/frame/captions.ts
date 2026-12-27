import type { AudioTrack } from './formats'

export type CaptionTrack = {
  // `id` is YouTube's own `vss_id` and the app hands it straight back to ask for cues, so the frame never accepts a URL from the app realm
  id: string
  languageCode: string
  label: string
  auto: boolean
  // whether YouTube's Auto-translate accepts this track
  translatable: boolean
  // the track YouTube's answer recommends showing to this viewer: set only when the default audio track's caption state starts with `ON_`
  recommended?: true
  // A kept video has standalone WebVTT files, with no service to combine them.
  standalone?: true
}

export type CaptionSource = CaptionTrack & { url: string }

/** A language YouTube's Auto-translate turns the video's translatable tracks into. */
export type TranslationLanguage = { languageCode: string, label: string }

/** A translation replaces the source unless the viewer asks for both lines. */
export type CaptionPick = { trackId: string, translateTo?: string, withOriginal?: boolean }

type RawTracklist = {
  caption_tracks?: {
    base_url?: string
    name?: string | { text?: string }
    vss_id?: string
    language_code?: string
    kind?: string
    is_translatable?: boolean
  }[]
  translation_languages?: {
    language_code?: string
    language_name?: string | { text?: string }
  }[]
  audio_tracks?: {
    captions_initial_state?: string
    default_caption_track_index?: number
  }[]
  default_audio_track_index?: number
}

const nameOf = (name: string | { text?: string } | undefined) =>
  (typeof name === 'string' ? name : name?.text) ?? ''

export const parseCaptionTracks = (tracklist: RawTracklist | undefined): CaptionSource[] => {
  const tracks = tracklist?.caption_tracks ?? []
  const audio = tracklist?.audio_tracks?.[tracklist.default_audio_track_index ?? 0]
  const recommended = audio?.captions_initial_state?.startsWith('CAPTIONS_INITIAL_STATE_ON_')
    ? audio.default_caption_track_index ?? 0
    : undefined
  const seen = new Set<string>()
  return tracks.flatMap((track, index) => {
    const url = track.base_url
    const languageCode = track.language_code ?? ''
    if (!url || !languageCode) return []
    const auto = track.kind === 'asr'
    const id = track.vss_id || `${auto ? 'a' : ''}.${languageCode}`
    if (seen.has(id)) return []
    seen.add(id)
    return [{
      id,
      languageCode,
      label: nameOf(track.name) || languageCode,
      auto,
      translatable: track.is_translatable === true,
      ...(index === recommended ? { recommended: true as const } : {}),
      url,
    }]
  })
}

export const parseTranslationLanguages = (tracklist: RawTracklist | undefined): TranslationLanguage[] =>
  (tracklist?.translation_languages ?? []).flatMap(({ language_code: languageCode, language_name: name }) =>
    languageCode ? [{ languageCode, label: nameOf(name) || languageCode }] : [])

/** A common language option offered in subtitle preferences. */
export type CaptionLanguageOption = { code: string, label: string }

/** Curated set of 20 common BCP-47 caption languages for quick selection in Settings. */
export const COMMON_CAPTION_LANGUAGES: CaptionLanguageOption[] = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'zh', label: 'Chinese' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'ru', label: 'Russian' },
  { code: 'it', label: 'Italian' },
  { code: 'nl', label: 'Dutch' },
  { code: 'pl', label: 'Polish' },
  { code: 'tr', label: 'Turkish' },
  { code: 'ar', label: 'Arabic' },
  { code: 'hi', label: 'Hindi' },
  { code: 'vi', label: 'Vietnamese' },
  { code: 'id', label: 'Indonesian' },
  { code: 'uk', label: 'Ukrainian' },
  { code: 'sv', label: 'Swedish' },
  { code: 'th', label: 'Thai' },
]

const LANGUAGE_CODE_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/

/** Normalizes a BCP-47 language tag (accepting underscores/mixed case) or returns undefined when invalid. */
export const normalizeLanguageCode = (raw: string | undefined): string | undefined => {
  if (!raw) return undefined
  const trimmed = raw.trim().replaceAll('_', '-')
  if (!trimmed || !LANGUAGE_CODE_RE.test(trimmed)) return undefined
  return trimmed
    .split('-')
    .map((part, index) => {
      if (index === 0) return part.toLowerCase()
      if (/^[a-zA-Z]{2}$/.test(part)) return part.toUpperCase()
      if (/^[a-zA-Z]{4}$/.test(part)) return `${part[0]!.toUpperCase()}${part.slice(1).toLowerCase()}`
      return part.toLowerCase()
    })
    .join('-')
}

/** Matches two BCP-47 tags cleanly, allowing base-language tags (like `en`) to match regional variants (like `en-US`). */
export const languageMatches = (candidate: string | undefined, target: string | undefined): boolean => {
  const left = normalizeLanguageCode(candidate)?.toLowerCase()
  const right = normalizeLanguageCode(target)?.toLowerCase()
  if (!left || !right) return false
  if (left === right) return true
  const [leftBase, leftSub] = left.split('-')
  const [rightBase, rightSub] = right.split('-')
  if (!leftBase || leftBase !== rightBase) return false
  return !leftSub || !rightSub
}

export const preferredTrack = <Track extends Pick<CaptionTrack, 'languageCode' | 'auto'>>(tracks: Track[], language: string | undefined) => {
  if (tracks.length === 0) return undefined
  const rank = (track: Track) => (track.auto ? 1 : 0)
  const byRank = (a: Track, b: Track) => rank(a) - rank(b)
  if (language) {
    const base = language.split('-')[0]?.toLowerCase()
    const exact = tracks.filter((track) => track.languageCode.toLowerCase() === language.toLowerCase())
    if (exact.length > 0) return exact.sort(byRank)[0]
    const loose = tracks.filter((track) => track.languageCode.split('-')[0]?.toLowerCase() === base)
    if (loose.length > 0) return loose.sort(byRank)[0]
    // a stored language the video does not publish means no captions, rather than a language the viewer never asked for
    return undefined
  }
  return [...tracks].sort(byRank)[0]
}

/** What a pick of the creator's own voice is kept as, where one of a dub is kept as its language. */
export const ORIGINAL_VOICE = 'original'

/** The voice a video opens in: one in the language picked before, a person's before an automatic one, else the creator's own. */
export const preferredVoice = (tracks: readonly AudioTrack[], language: string | undefined): AudioTrack | undefined => {
  const picked = language
    ? preferredTrack(tracks.map((track) => ({ track, languageCode: track.language ?? '', auto: track.autoDubbed })), language)
    : undefined
  return picked?.track ?? tracks.find((track) => track.original) ?? tracks.find((track) => !track.autoDubbed) ?? tracks[0]
}

/** Infers the language a video is heard in: that of the voice it opens in, else of its automatic captions. */
export const detectVideoLanguage = (
  audioTracks: readonly AudioTrack[],
  captionTracks: readonly CaptionTrack[],
  audioLanguage?: string,
): string | undefined =>
  normalizeLanguageCode(preferredVoice(audioTracks, audioLanguage)?.language)
  ?? normalizeLanguageCode(captionTracks.find((track) => track.auto && normalizeLanguageCode(track.languageCode))?.languageCode)

/** The track captions turn on with when no language was picked: the one YouTube recommends, else one in the browser's language, else the first listed. */
export const defaultTrack = (tracks: CaptionTrack[], browserLanguage: string | undefined) =>
  tracks.find((track) => track.recommended) ?? preferredTrack(tracks, browserLanguage) ?? preferredTrack(tracks, undefined)

type CaptionChoice = {
  captionsChosen?: boolean
  captionsEnabled: boolean
  captionsLanguage?: string
  captionsSecondLanguage?: string
  captionsSkipLanguages?: readonly string[]
}

const shouldSkipCaptions = (
  videoLanguage: string | undefined,
  skipLanguages: readonly string[] | undefined,
): boolean => Boolean(videoLanguage && skipLanguages?.some((entry) => languageMatches(videoLanguage, entry)))

/**
 * The captions a remembered language asks for: the video's own track in it, else the Auto-translate of its preferred
 * translatable track into it, as youtube.com does with the language it remembers from an Auto-translate.
 */
export const preferredCaption = (
  tracks: CaptionTrack[],
  translations: TranslationLanguage[],
  language: string | undefined,
): CaptionPick | undefined => {
  const track = preferredTrack(tracks, language)
  if (track) return { trackId: track.id }
  if (!language) return undefined
  const lower = language.toLowerCase()
  const base = lower.split('-')[0]
  const target = translations.find((candidate) => candidate.languageCode.toLowerCase() === lower)
    ?? translations.find((candidate) => candidate.languageCode.split('-')[0]?.toLowerCase() === base)
  const source = preferredTrack(tracks.filter((candidate) => candidate.translatable), undefined)
  return target && source ? { trackId: source.id, translateTo: target.languageCode } : undefined
}

/** A published second track works even if YouTube cannot translate the source. */
export const pairedTrack = <T extends CaptionTrack>(tracks: T[], track: T, language: string) => {
  if (track.standalone || languageMatches(track.languageCode, language)) return undefined
  return preferredTrack(tracks.filter(other => languageMatches(other.languageCode, language)), language)
}

// Some videos let YouTube translate only the automatic version of a creator's track.
export const translationSource = <T extends CaptionTrack>(tracks: T[], track: T) =>
  track.translatable ? track : tracks.find(item => item.translatable && languageMatches(item.languageCode, track.languageCode))

export const secondLanguages = (tracks: CaptionTrack[], translations: TranslationLanguage[], track: CaptionTrack) => {
  if (track.standalone) return []
  const choices = translationSource(tracks, track) ? translations.filter(item => !languageMatches(track.languageCode, item.languageCode)) : []
  for (const { languageCode, label } of tracks) {
    if (!languageMatches(track.languageCode, languageCode) && !choices.some(item => languageMatches(item.languageCode, languageCode))) {
      choices.push({ languageCode, label })
    }
  }
  return choices
}

export const pairSource = (tracks: CaptionTrack[], language?: string, videoLanguage?: string) =>
  (language ? preferredTrack(tracks, language) : undefined)
  ?? (videoLanguage ? preferredTrack(tracks, videoLanguage) : undefined)
  ?? defaultTrack(tracks, undefined)

const rememberedCaption = (
  tracks: CaptionTrack[], translations: TranslationLanguage[], language?: string, second?: string, videoLanguage?: string,
): CaptionPick | undefined => {
  if (second) {
    const track = pairSource(tracks, language, videoLanguage)
    if (!track) return undefined
    const choices = secondLanguages(tracks, translations, track)
    const target = choices.find(item => item.languageCode.toLowerCase() === second.toLowerCase())
      ?? choices.find(item => languageMatches(item.languageCode, second))
    return target ? { trackId: track.id, translateTo: target.languageCode, withOriginal: true } : { trackId: track.id }
  }
  return language ? preferredCaption(tracks, translations, language) : undefined
}

/**
 * The captions a video starts with: none in a language the viewer skips, else their choice, else YouTube's recommendation. A
 * remembered language without a track of its own falls back to Auto-translate.
 */
export const startingCaption = (
  tracks: CaptionTrack[],
  translations: TranslationLanguage[],
  choice: CaptionChoice,
  browserLanguage: string | undefined,
  videoLanguage?: string,
): CaptionPick | undefined => {
  if (shouldSkipCaptions(videoLanguage, choice.captionsSkipLanguages)) return undefined
  if (!choice.captionsChosen) {
    const recommended = tracks.find((track) => track.recommended)
    return recommended ? { trackId: recommended.id } : undefined
  }
  if (!choice.captionsEnabled) return undefined
  if (choice.captionsLanguage || choice.captionsSecondLanguage) {
    return rememberedCaption(tracks, translations, choice.captionsLanguage, choice.captionsSecondLanguage, videoLanguage)
  }
  const fallback = defaultTrack(tracks, browserLanguage)
  return fallback ? { trackId: fallback.id } : undefined
}

/**
 * What the subtitles button turns on: what was on before, where this video has it, else the language the viewer once picked in the
 * menu, else what YouTube recommends or the browser's language asks for.
 */
export const captionToTurnOn = (
  tracks: CaptionTrack[],
  translations: TranslationLanguage[],
  previous: CaptionPick | undefined,
  pickedLanguage: string | undefined,
  browserLanguage: string | undefined,
  secondLanguage?: string,
  videoLanguage?: string,
): CaptionPick | undefined => {
  const prior = previous && tracks.find(track => track.id === previous.trackId)
  if (prior && previous && (!previous.translateTo
    || (previous.withOriginal ? secondLanguages(tracks, translations, prior) : translations)
      .some(item => item.languageCode === previous.translateTo))) return previous
  const picked = rememberedCaption(tracks, translations, pickedLanguage, secondLanguage, videoLanguage)
  const track = defaultTrack(tracks, browserLanguage)
  return picked ?? (track && { trackId: track.id })
}

/** Name both languages for a pair, keeping the arrow for a translation on its own. */
export const captionLabel = (
  tracks: CaptionTrack[],
  translations: TranslationLanguage[],
  pick: CaptionPick | undefined,
) => {
  const track = tracks.find((candidate) => candidate.id === pick?.trackId)
  const target = translations.find((candidate) => candidate.languageCode === pick?.translateTo)
    ?? (pick?.withOriginal && pick.translateTo && track ? pairedTrack(tracks, track, pick.translateTo) : undefined)
  if (!track || !target) return track?.label
  return `${track.label} ${pick?.withOriginal ? '+' : '>>'} ${target.label}`
}

/** Accessible label, tooltip title, and keyboard shortcut hint for player caption toggle buttons. */
export const captionControlCopy = (active: boolean) => ({
  label: active ? 'Turn off captions' : 'Turn on captions',
  title: active ? 'Turn off captions (c)' : 'Turn on captions (c)',
  shortcut: 'c',
})

// one `fmt=json3` event: every field is optional, and `aAppend` marks an event that re-states the line before it so a rolling caption can grow a word at a time
type Json3Event = {
  tStartMs?: number
  dDurationMs?: number
  aAppend?: number
  segs?: { utf8?: string, tOffsetMs?: number }[]
}

export type Cue = { startMs: number, endMs: number, text: string }

const ORPHAN_CUE_MS = 4_000

const pad = (value: number, width: number) => String(value).padStart(width, '0')

const timestamp = (totalMs: number) => {
  const ms = Math.max(0, Math.round(totalMs))
  const seconds = Math.floor(ms / 1_000)
  return `${pad(Math.floor(seconds / 3_600), 2)}:${pad(Math.floor(seconds / 60) % 60, 2)}:${pad(seconds % 60, 2)}.${pad(ms % 1_000, 3)}`
}

const escapeCueText = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export const parseJson3 = (body: string): Cue[] => {
  let events: Json3Event[]
  try {
    const parsed = JSON.parse(body) as { events?: Json3Event[] }
    events = Array.isArray(parsed.events) ? parsed.events : []
  } catch {
    return []
  }

  const cues: Cue[] = []
  for (const event of events) {
    if (event.aAppend) continue
    const startMs = Number(event.tStartMs)
    if (!Number.isFinite(startMs) || startMs < 0) continue
    const text = (event.segs ?? []).map((segment) => segment.utf8 ?? '').join('').trim()
    if (!text) continue
    const durationMs = Number(event.dDurationMs)
    cues.push({
      startMs,
      endMs: Number.isFinite(durationMs) && durationMs > 0 ? startMs + durationMs : Number.NaN,
      text,
    })
  }

  cues.sort((a, b) => a.startMs - b.startMs)

  // generated tracks overlap on purpose so the line appears to scroll, so every cue is cut at the next one's start
  return cues
    .map((cue, index) => {
      const next = cues[index + 1]?.startMs
      const endMs = Number.isFinite(cue.endMs)
        ? Math.min(cue.endMs, next ?? cue.endMs)
        : next ?? cue.startMs + ORPHAN_CUE_MS
      return { ...cue, endMs }
    })
    .filter((cue) => cue.endMs > cue.startMs)
}

/** Both inputs come from parseJson3, ordered with overlaps removed. A translation
 * can join or split sentences, so change the displayed text at either track's boundaries. */
export const combineCues = (original: readonly Cue[], translation: readonly Cue[]): Cue[] => {
  const lines: Cue[] = []
  let i = 0, j = 0, startMs = 0
  while (i < original.length || j < translation.length) {
    const a = original[i], b = translation[j]
    const first = a && a.startMs <= startMs ? a : undefined
    const second = b && b.startMs <= startMs ? b : undefined
    const endMs = Math.min(first?.endMs ?? a?.startMs ?? Infinity, second?.endMs ?? b?.startMs ?? Infinity)
    const text = first && second && first.text !== second.text
      ? `${first.text}\n${second.text}`
      : first?.text ?? second?.text
    if (text) {
      const last = lines.at(-1)
      if (last && last.endMs === startMs && last.text === text) last.endMs = endMs
      else lines.push({ startMs, endMs, text })
    }
    if (a?.endMs === endMs) i++
    if (b?.endMs === endMs) j++
    startMs = endMs
  }
  return lines
}

export const toWebVtt = (cues: Cue[]) =>
  ['WEBVTT', '', ...cues.flatMap((cue) => [
    `${timestamp(cue.startMs)} --> ${timestamp(cue.endMs)}`,
    escapeCueText(cue.text),
    '',
  ])].join('\n')

export const json3ToWebVtt = (body: string) => toWebVtt(parseJson3(body))

// every other parameter is preserved: `base_url` arrives signed, and those parameters are what authorize it
export const timedTextUrl = (baseUrl: string, translateTo?: string) => {
  const url = new URL(baseUrl)
  url.searchParams.set('fmt', 'json3')
  if (translateTo) url.searchParams.set('tlang', translateTo)
  return url.toString()
}

/**
 * youtube.com's watch-page signed caption address with `potc=1`, the video-bound PO token, `c=WEB`, and optional
 * `tlang`. Without a valid token that address answers 200 with an empty body.
 */
export const signedTextUrl = (baseUrl: string, poToken: string, translateTo?: string) => {
  const url = new URL(timedTextUrl(baseUrl, translateTo))
  url.searchParams.set('potc', '1')
  url.searchParams.set('pot', poToken)
  url.searchParams.set('c', 'WEB')
  return url.toString()
}
