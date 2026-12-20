import { COMMON_CAPTION_LANGUAGES, normalizeLanguageCode } from '../frame/captions'

const MAX_CACHE_ENTRIES = 500
const MAX_CONCURRENT_TRANSLATIONS = 3

const SCRIPT_RE = {
  latin: /\p{Script=Latin}/gu,
  kana: /[\p{Script=Hiragana}\p{Script=Katakana}]/gu,
  han: /\p{Script=Han}/gu,
  hangul: /\p{Script=Hangul}/gu,
  cyrillic: /\p{Script=Cyrillic}/gu,
  arabic: /\p{Script=Arabic}/gu,
  hebrew: /\p{Script=Hebrew}/gu,
  devanagari: /\p{Script=Devanagari}/gu,
  thai: /\p{Script=Thai}/gu,
  greek: /\p{Script=Greek}/gu,
} as const

type ScriptKey = keyof typeof SCRIPT_RE

const NON_LATIN_SCRIPT_FOR_BASE: Record<string, Exclude<ScriptKey, 'latin' | 'kana' | 'han'> | 'ja' | 'zh'> = {
  ja: 'ja',
  zh: 'zh',
  ko: 'hangul',
  ru: 'cyrillic',
  uk: 'cyrillic',
  bg: 'cyrillic',
  sr: 'cyrillic',
  be: 'cyrillic',
  mk: 'cyrillic',
  kk: 'cyrillic',
  ar: 'arabic',
  fa: 'arabic',
  ur: 'arabic',
  he: 'hebrew',
  iw: 'hebrew',
  hi: 'devanagari',
  mr: 'devanagari',
  ne: 'devanagari',
  th: 'thai',
  el: 'greek',
}

const LATIN_MARKERS: Record<string, { words: ReadonlySet<string>, strongChars?: RegExp }> = {
  en: {
    words: new Set([
      'the', 'and', 'for', 'that', 'this', 'with', 'you', 'your', 'are', 'was', 'were',
      'have', 'has', 'had', 'not', 'but', 'what', 'from', 'they', 'their', 'would', 'could',
      'should', 'there', 'here', 'very', 'good', 'great', 'thanks', 'thank', 'watching',
      'everyone', 'really', 'just', 'agree', 'totally', 'glad', 'liked', 'about', 'which',
      'when', 'where', 'why', 'how', 'because', 'been', 'will', 'does', 'did',
    ]),
  },
  es: {
    words: new Set([
      'que', 'qué', 'los', 'las', 'una', 'unos', 'unas', 'para', 'por', 'con', 'como', 'cómo',
      'pero', 'más', 'muy', 'este', 'esta', 'esto', 'gracias', 'buen', 'bueno', 'buena',
      'mucho', 'mucha', 'todos', 'todo', 'encanta', 'siempre', 'porque', 'cuando', 'quien',
      'hola', 'increíble', 'hermoso', 'excelente',
    ]),
    strongChars: /[¿¡ñ]/i,
  },
  fr: {
    words: new Set([
      'les', 'des', 'une', 'est', 'sont', 'dans', 'pour', 'avec', 'mais', 'qui', 'quoi',
      'cette', 'ces', 'tout', 'tous', 'très', 'vraiment', 'merci', 'beaucoup', 'bien',
      'incroyable', 'vidéo', 'avoir', 'faire', 'nous', 'vous', 'leur', 'aussi', 'être',
      'toujours', 'depuis', 'quel', 'quelle', 'c\'est', 'j\'ai', 'n\'est',
    ]),
    strongChars: /[œæç]/i,
  },
  de: {
    words: new Set([
      'der', 'die', 'das', 'und', 'ist', 'sind', 'ein', 'eine', 'einen', 'einem', 'nicht',
      'mit', 'auf', 'für', 'von', 'ich', 'wir', 'sie', 'es', 'sehr', 'wirklich', 'danke',
      'vielen', 'dank', 'auch', 'noch', 'aber', 'oder', 'immer', 'wieder', 'schon', 'kann',
      'wird', 'haben', 'hat', 'war', 'wenn', 'weil', 'gut', 'super', 'toll',
    ]),
    strongChars: /[ßäöü]/i,
  },
  pt: {
    words: new Set([
      'que', 'não', 'uma', 'para', 'com', 'por', 'mais', 'muito', 'muita', 'obrigado',
      'obrigada', 'esse', 'essa', 'isso', 'este', 'esta', 'você', 'vocês', 'está', 'estão',
      'bom', 'boa', 'sempre', 'quando', 'como', 'tudo', 'todos', 'pelo', 'pela', 'meu', 'minha',
      'incrível', 'parabéns', 'demais',
    ]),
    strongChars: /[ãõç]/i,
  },
  it: {
    words: new Set([
      'che', 'non', 'per', 'con', 'una', 'sono', 'questo', 'questa', 'quello', 'molto',
      'grazie', 'mille', 'davvero', 'bello', 'bella', 'bellissimo', 'anche', 'sempre',
      'tutto', 'tutti', 'come', 'perché', 'cosa', 'fare', 'essere', 'proprio', 'ottimo',
      'fantastico',
    ]),
  },
  nl: {
    words: new Set([
      'het', 'een', 'van', 'dat', 'dit', 'met', 'voor', 'niet', 'ook', 'maar', 'heel',
      'erg', 'echt', 'bedankt', 'dank', 'leuk', 'mooi', 'geweldig', 'zijn', 'wordt',
      'deze', 'alles', 'altijd', 'nooit', 'goed', 'beter', 'naar', 'waarom', 'omdat',
    ]),
  },
  pl: {
    words: new Set([
      'nie', 'jest', 'się', 'jak', 'ale', 'bardzo', 'dziękuję', 'dzieki', 'fajny',
      'fajna', 'super', 'film', 'wszystko', 'zawsze', 'jeszcze', 'tylko', 'może',
      'dobry', 'dobra', 'dobrze', 'przez', 'który', 'która', 'które', 'gdzie', 'kiedy',
    ]),
    strongChars: /[łążźćęńśó]/i,
  },
  tr: {
    words: new Set([
      'bir', 'çok', 'güzel', 'harika', 'teşekkürler', 'teşekkür', 'için', 'değil', 'ama',
      'gibi', 'kadar', 'daha', 'nasıl', 'neden', 'zaman', 'her', 'şeyi', 'gerçekten',
      'olmuş', 'oldu', 'var', 'yok', 'ben', 'sen', 'biz', 'siz', 'bunu',
    ]),
    strongChars: /[ğşçıİ]/u,
  },
  vi: {
    words: new Set([
      'này', 'của', 'không', 'rất', 'nhiều', 'cảm', 'ơn', 'bạn', 'mình', 'được', 'làm',
      'người', 'nhưng', 'với', 'những', 'trong', 'một', 'quá', 'hay', 'tuyệt', 'vời',
      'thật', 'luôn', 'cũng', 'nếu', 'khi',
    ]),
    strongChars: /[ăđơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợủũứừửữựỳỷỹ]/i,
  },
  id: {
    words: new Set([
      'ini', 'itu', 'yang', 'untuk', 'dengan', 'tidak', 'terima', 'kasih', 'banyak',
      'sekali', 'bagus', 'banget', 'sangat', 'bisa', 'sudah', 'belum', 'kalau', 'karena',
      'dari', 'sama', 'juga', 'atau', 'semua', 'jadi', 'selalu', 'keren',
    ]),
  },
  sv: {
    words: new Set([
      'det', 'här', 'och', 'att', 'som', 'för', 'med', 'inte', 'var', 'är', 'ett',
      'tack', 'mycket', 'bra', 'riktigt', 'väldigt', 'alltid', 'bara', 'när', 'hur',
      'den', 'dem', 'man', 'kan', 'ska', 'fin', 'bästa',
    ]),
    strongChars: /[åäö]/i,
  },
}

const stripNonLinguisticNoise = (text: string) =>
  text
    .replace(/https?:\/\/\S+|www\.\S+/gi, ' ')
    .replace(/(?:^|\s)@[\p{L}\p{N}._-]+/gu, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')

const countMatches = (text: string, re: RegExp) => text.match(re)?.length ?? 0

const targetBaseOf = (language: string) => {
  const normalized = normalizeLanguageCode(language) ?? language.trim()
  return normalized.split('-')[0]?.toLowerCase() || 'en'
}

/**
 * Resolves all preferred comment languages from an explicit user setting or
 * browser locales (`navigator.languages`), keeping Chinese region/script variants intact.
 */
export const resolvePreferredCommentLanguages = (
  override?: string,
  browserLanguages?: readonly string[],
): string[] => {
  const explicit = normalizeLanguageCode(override)
  if (explicit) return [explicit]

  const candidates = browserLanguages
    ?? (typeof navigator !== 'undefined'
      ? (Array.isArray(navigator.languages) && navigator.languages.length > 0
          ? navigator.languages
          : navigator.language ? [navigator.language] : [])
      : [])

  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of candidates) {
    const normalized = normalizeLanguageCode(raw)
    if (!normalized) continue
    const base = normalized.split('-')[0]!.toLowerCase()
    const tag = base === 'zh' ? normalized : base
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
  }
  return out.length > 0 ? out : ['en']
}

/**
 * Resolves the target translation language from an explicit user setting or
 * browser locales (`navigator.languages`), keeping Chinese region/script variants intact.
 */
export const resolveCommentTargetLanguage = (
  override?: string,
  browserLanguages?: readonly string[],
): string => resolvePreferredCommentLanguages(override, browserLanguages)[0] ?? 'en'

/** Human-readable English label for a BCP-47 language tag (e.g. `en` -> `English`). */
export const formatCommentLanguageName = (code: string): string => {
  const normalized = normalizeLanguageCode(code) ?? code.trim()
  if (!normalized) return 'English'
  const lower = normalized.toLowerCase()
  const exact = COMMON_CAPTION_LANGUAGES.find(lang => lang.code.toLowerCase() === lower)
  if (exact) return exact.label
  if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
    try {
      const display = new Intl.DisplayNames(['en'], { type: 'language' }).of(normalized)
      if (display) return display
    } catch {
      // Ignore unsupported locale tags in older engines and fall through.
    }
  }
  return normalized
}

const detectLatinLanguageMismatch = (cleaned: string, targetBase: string): boolean => {
  const tokens = cleaned.toLowerCase().replaceAll('’', "'").match(/\p{L}[\p{L}'-]*/gu) ?? []
  if (tokens.length < 2) return false

  const scores = new Map<string, number>()
  for (const [lang, spec] of Object.entries(LATIN_MARKERS)) {
    let matchedWords = 0
    for (const token of new Set(tokens)) {
      if (spec.words.has(token)) matchedWords += 1
    }
    const charBonus = spec.strongChars && spec.strongChars.test(cleaned) ? 1 : 0
    scores.set(lang, matchedWords + charBonus)
  }

  const targetScore = scores.get(targetBase) ?? 0
  let bestLang = ''
  let bestScore = 0
  for (const [lang, score] of scores) {
    if (score > bestScore) {
      bestLang = lang
      bestScore = score
    }
  }

  if (!bestLang || bestLang === targetBase) return false
  return bestScore >= 2 && bestScore > targetScore
}

const isDifferentFromLanguage = (text: string, targetLanguage: string): boolean => {
  const cleaned = stripNonLinguisticNoise(text)
  const totalLetters = countMatches(cleaned, /\p{L}/gu)
  if (totalLetters < 2) return false

  const targetBase = targetBaseOf(targetLanguage)
  const expected = NON_LATIN_SCRIPT_FOR_BASE[targetBase] ?? 'latin'

  const latin = countMatches(cleaned, SCRIPT_RE.latin)
  const kana = countMatches(cleaned, SCRIPT_RE.kana)
  const han = countMatches(cleaned, SCRIPT_RE.han)
  const cyrillic = countMatches(cleaned, SCRIPT_RE.cyrillic)
  const nonLatin = totalLetters - latin

  if (expected === 'latin') {
    if (nonLatin >= 2 && nonLatin / totalLetters >= 0.25) return true
    if (latin >= 4 && latin / totalLetters >= 0.6) {
      return detectLatinLanguageMismatch(cleaned, targetBase)
    }
    return false
  }

  if (expected === 'ja') {
    if (kana === 0 && han >= 4) return true
    const other = totalLetters - (kana + han)
    return other >= 3 && other / totalLetters >= 0.35
  }

  if (expected === 'zh') {
    if (kana >= 2) return true
    const other = totalLetters - han
    return other >= 3 && other / totalLetters >= 0.35
  }

  if (expected === 'cyrillic') {
    const ukMarkers = countMatches(cleaned, /[іїєґ]/gi)
    const ruMarkers = countMatches(cleaned, /[ыэъё]/gi)
    if (targetBase === 'uk' && ruMarkers >= 2 && ukMarkers === 0) return true
    if (targetBase === 'ru' && ukMarkers >= 2 && ruMarkers === 0) return true
  }

  const same = expected === 'cyrillic' ? cyrillic : countMatches(cleaned, SCRIPT_RE[expected])
  const other = totalLetters - same
  return other >= 3 && other / totalLetters >= 0.35
}

/**
 * Returns true when `text` appears to contain linguistic content written in a language
 * different from every language in `preferredLanguages` (or `targetLanguage` when omitted),
 * suppressing false positives on timestamps, mentions, URLs, emojis, and known languages.
 */
export const shouldOfferCommentTranslation = (
  text: string,
  targetLanguage: string,
  preferredLanguages?: readonly string[],
): boolean => {
  const languages = preferredLanguages && preferredLanguages.length > 0
    ? preferredLanguages
    : [targetLanguage]
  return languages.every(lang => isDifferentFromLanguage(text, lang))
}

const translationCache = new Map<string, string>()
const inFlightTranslations = new Map<string, Promise<string>>()
const concurrencyWaiters: (() => void)[] = []
let activeTranslations = 0
let cacheEpoch = 0

const releaseSlot = (runEpoch: number) => {
  if (runEpoch !== cacheEpoch) return
  const next = concurrencyWaiters.shift()
  if (next) {
    next()
    return
  }
  activeTranslations = Math.max(0, activeTranslations - 1)
}

const cacheKey = (text: string, targetLanguage: string) =>
  `${normalizeLanguageCode(targetLanguage)?.toLowerCase() ?? targetLanguage.trim().toLowerCase()}\0${text}`

const writeCache = (key: string, value: string, runEpoch: number) => {
  if (runEpoch !== cacheEpoch) return
  if (translationCache.has(key)) translationCache.delete(key)
  translationCache.set(key, value)
  if (translationCache.size > MAX_CACHE_ENTRIES) {
    const oldest = translationCache.keys().next().value
    if (oldest !== undefined) translationCache.delete(oldest)
  }
}

/**
 * Translates one comment with bounded caching (500 entries), in-flight deduplication,
 * and concurrency throttling (max 3 concurrent requests). Failures are not cached.
 */
export const translateCommentCached = (
  text: string,
  targetLanguage: string,
  fetcher: (text: string, targetLanguage: string) => Promise<string>,
): Promise<string> => {
  const key = cacheKey(text, targetLanguage)
  const cached = translationCache.get(key)
  if (cached !== undefined) {
    writeCache(key, cached, cacheEpoch)
    return Promise.resolve(cached)
  }
  const existing = inFlightTranslations.get(key)
  if (existing) return existing

  const runEpoch = cacheEpoch
  const run = async () => {
    if (activeTranslations < MAX_CONCURRENT_TRANSLATIONS) {
      activeTranslations += 1
    } else {
      await new Promise<void>((resolve) => {
        concurrencyWaiters.push(resolve)
      })
    }
    try {
      let call: Promise<string>
      try {
        call = Promise.resolve(fetcher(text, targetLanguage))
      } catch (err) {
        call = Promise.reject(err)
      }
      const translated = await call
      writeCache(key, translated, runEpoch)
      return translated
    } finally {
      if (runEpoch === cacheEpoch) inFlightTranslations.delete(key)
      releaseSlot(runEpoch)
    }
  }

  const pending = run()
  inFlightTranslations.set(key, pending)
  return pending
}

/** Clears cached and in-flight comment translations. Intended for tests. */
export const clearCommentTranslationCache = () => {
  cacheEpoch += 1
  translationCache.clear()
  inFlightTranslations.clear()
  activeTranslations = 0
  while (concurrencyWaiters.length > 0) {
    concurrencyWaiters.shift()?.()
  }
}
