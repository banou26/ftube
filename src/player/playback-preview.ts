import type { CaptionTrack, TranslationLanguage } from '../frame/captions'
import type { QualityPreference, Settings } from '../settings'

import {
  captionLabel,
  COMMON_CAPTION_LANGUAGES,
  languageMatches,
  normalizeLanguageCode,
  startingCaption,
} from '../frame/captions'
import { qualityBadgeLabel, resolveQualityBadgeHeight, resolveQualityDisplay } from './quality'
import { coerceMaxRate, toRate } from './rates'

export const PREVIEW_AVAILABLE_HEIGHTS = [2160, 1440, 1080, 720, 480, 360, 240] as const
export const PREVIEW_DEFAULT_PLAYING_HEIGHT = 1080
export const PREVIEW_VIDEO_LANGUAGE = 'en'

export const PREVIEW_CAPTION_TRACKS: CaptionTrack[] = [
  {
    id: '.en',
    languageCode: 'en',
    label: 'English',
    auto: false,
    translatable: true,
    recommended: true,
  },
]

const EXTRA_TRANSLATION_LANGUAGES: TranslationLanguage[] = [
  { languageCode: 'en-US', label: 'English (US)' },
  { languageCode: 'en-GB', label: 'English (UK)' },
  { languageCode: 'es-419', label: 'Spanish (Latin America)' },
  { languageCode: 'es-MX', label: 'Spanish (Mexico)' },
  { languageCode: 'fr-CA', label: 'French (Canada)' },
  { languageCode: 'fr-FR', label: 'French (France)' },
  { languageCode: 'pt-BR', label: 'Portuguese (Brazil)' },
  { languageCode: 'zh-Hans', label: 'Chinese (Simplified)' },
  { languageCode: 'zh-CN', label: 'Chinese (China)' },
  { languageCode: 'zh-TW', label: 'Chinese (Taiwan)' },
]

const BASE_TRANSLATION_LANGUAGES: TranslationLanguage[] = [
  ...COMMON_CAPTION_LANGUAGES.map(entry => ({ languageCode: entry.code, label: entry.label })),
  ...EXTRA_TRANSLATION_LANGUAGES,
]

const SAMPLE_CUES: Record<string, string> = {
  en: 'Captions follow your look and language settings.',
  es: 'Los subtitulos siguen tu configuracion preferida.',
  fr: 'Les sous-titres suivent vos preferences.',
  de: 'Untertitel folgen deinen Einstellungen.',
  ja: '字幕は選択した言語で表示されます。',
  ko: '자막이 선택한 언어로 표시됩니다.',
  zh: '字幕会按所选语言显示。',
  pt: 'As legendas seguem o idioma escolhido.',
  ru: 'Субтитры отображаются на выбранном языке.',
  it: 'I sottotitoli seguono la lingua scelta.',
  nl: 'Ondertiteling volgt de gekozen taal.',
  pl: 'Napisy sa wyswietlane w wybranym jezyku.',
  tr: 'Altyazilar secilen dili izler.',
  ar: 'تظهر الترجمة باللغة المختارة.',
  hi: 'कैप्शन चुनी गई भाषा में दिखते हैं।',
  vi: 'Phu de hien thi theo ngon ngu da chon.',
  id: 'Subtitle mengikuti bahasa pilihan Anda.',
  uk: 'Субтитри показуються вибраною мовою.',
  sv: 'Undertexter foljer valt sprak.',
  th: 'คำบรรยายแสดงตามภาษาที่เลือก',
}

export type PreviewQualityState = {
  valueLabel: string
  detailLabel: string
  badge: string | undefined
  resolvedHeight: number
  rasterScale: number
}

/** Resolves quality display text, player settings badge, and stream raster scale using the real quality pipeline. */
export const resolvePreviewQuality = (quality: QualityPreference): PreviewQualityState => {
  const resolved = resolveQualityDisplay({
    preference: quality,
    heights: PREVIEW_AVAILABLE_HEIGHTS,
    playingHeight: quality === 'auto' ? PREVIEW_DEFAULT_PLAYING_HEIGHT : quality,
  })
  const badgeHeight = resolveQualityBadgeHeight({
    preference: quality,
    heights: PREVIEW_AVAILABLE_HEIGHTS,
    playingHeight: quality === 'auto' ? PREVIEW_DEFAULT_PLAYING_HEIGHT : quality,
  })
  const resolvedHeight = quality === 'auto'
    ? PREVIEW_DEFAULT_PLAYING_HEIGHT
    : (typeof resolved.selected === 'number' ? resolved.selected : quality)
  const rasterScale = resolvedHeight <= 240
    ? 0.36
    : resolvedHeight <= 360
      ? 0.48
      : resolvedHeight <= 480
        ? 0.68
        : 1
  return {
    valueLabel: quality === 'auto' ? 'Auto' : `${resolvedHeight}p`,
    detailLabel: resolved.detail ?? 'Auto',
    badge: qualityBadgeLabel(badgeHeight),
    resolvedHeight,
    rasterScale,
  }
}

export type PreviewCaptionsState = {
  status: 'on' | 'off' | 'skipped'
  languageCode: string | undefined
  displayLabel: string
  cueText: string
}

const buildTranslationsList = (preferredLanguage: string | undefined): TranslationLanguage[] => {
  const normalized = normalizeLanguageCode(preferredLanguage)
  if (!normalized) return BASE_TRANSLATION_LANGUAGES
  if (BASE_TRANSLATION_LANGUAGES.some(entry => entry.languageCode.toLowerCase() === normalized.toLowerCase())) {
    return BASE_TRANSLATION_LANGUAGES
  }
  return [...BASE_TRANSLATION_LANGUAGES, { languageCode: normalized, label: normalized }]
}

const sampleCueForLanguage = (code: string | undefined): string => {
  if (!code) return SAMPLE_CUES.en!
  const lower = code.toLowerCase()
  const base = lower.split('-')[0] ?? lower
  return SAMPLE_CUES[lower] ?? SAMPLE_CUES[base] ?? `${SAMPLE_CUES.en!} (${code})`
}

/** Resolves subtitle state and translated sample cue text using the real player `startingCaption` logic. */
export const resolvePreviewCaptions = ({
  captionsEnabled,
  captionsLanguage,
  captionsSkipLanguages,
  browserLanguage,
  videoLanguage = PREVIEW_VIDEO_LANGUAGE,
}: {
  captionsEnabled: boolean
  captionsLanguage?: string
  captionsSkipLanguages: readonly string[]
  browserLanguage?: string
  videoLanguage?: string
}): PreviewCaptionsState => {
  const translations = buildTranslationsList(captionsLanguage)
  const pick = startingCaption(
    PREVIEW_CAPTION_TRACKS,
    translations,
    {
      captionsChosen: true,
      captionsEnabled,
      captionsLanguage,
      captionsSkipLanguages,
    },
    browserLanguage,
    videoLanguage,
  )
  const skipped = captionsEnabled && captionsSkipLanguages.some(entry => languageMatches(videoLanguage, entry))
  if (!pick) {
    return {
      status: skipped ? 'skipped' : 'off',
      languageCode: undefined,
      displayLabel: skipped ? `Skipped (${videoLanguage})` : 'Off',
      cueText: '',
    }
  }
  const track = PREVIEW_CAPTION_TRACKS.find(entry => entry.id === pick.trackId)
  const languageCode = pick.translateTo ?? track?.languageCode
  const displayLabel = captionLabel(PREVIEW_CAPTION_TRACKS, translations, pick) ?? languageCode ?? 'On'
  return {
    status: 'on',
    languageCode,
    displayLabel,
    cueText: sampleCueForLanguage(languageCode),
  }
}

/** Formats the collapsed disclosure summary for Playback options toggles. */
export const summarizePlaybackOptions = (
  settings: Pick<
    Settings,
    'stableVolume' | 'autoplay' | 'hoverPreview' | 'logoClosesMiniplayer' | 'annotations' | 'autoChapters'
  >,
): string => {
  const active: string[] = []
  if (settings.autoplay) active.push('Autoplay')
  if (settings.hoverPreview) active.push('Hover preview')
  if (settings.stableVolume) active.push('Stable Volume')
  if (settings.annotations) active.push('Annotations')
  if (settings.autoChapters) active.push('Automatic chapters')
  if (settings.logoClosesMiniplayer) active.push('Navigation closes miniplayer')
  return active.length > 0 ? active.join(', ') : 'All off'
}

/** Summarize only the integrations in the Add-ons section. */
export const summarizeAddOns = (settings: Pick<Settings, 'showDislikes' | 'skipSponsors' | 'deArrow'>): string => {
  const active: string[] = []
  if (settings.showDislikes) active.push('Dislikes')
  if (settings.skipSponsors) active.push('SponsorBlock')
  if (settings.deArrow) active.push('DeArrow')
  return active.length > 0 ? active.join(', ') : 'All off'
}

/** Formats the collapsed disclosure summary for Playback speed and speed limit. */
export const summarizePlaybackSpeed = (rate: number, maxRate: number): string => {
  const safeMax = coerceMaxRate(maxRate)
  const clamped = toRate(rate, safeMax)
  const speedText = clamped === 1 ? '1.00x (Normal)' : `${clamped.toFixed(2)}x`
  return `${speedText} · Max ${safeMax}x`
}

/** Formats the collapsed disclosure summary for Subtitle and closed caption preferences. */
export const summarizeCaptions = (
  settings: Pick<Settings, 'captionsEnabled' | 'captionsLanguage' | 'captionsSkipLanguages'>,
): string => {
  const visibility = settings.captionsEnabled ? 'Always on' : 'Always off'
  const known = settings.captionsLanguage
    ? COMMON_CAPTION_LANGUAGES.find(lang => lang.code.toLowerCase() === settings.captionsLanguage!.toLowerCase())
    : undefined
  const language = settings.captionsLanguage
    ? (known ? `${known.label} (${settings.captionsLanguage})` : settings.captionsLanguage)
    : 'Auto'
  const skipPart = settings.captionsSkipLanguages.length > 0
    ? ` · Skip ${settings.captionsSkipLanguages.length}`
    : ''
  return `${visibility} · ${language}${skipPart}`
}
