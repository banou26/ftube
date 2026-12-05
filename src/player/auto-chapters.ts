import type { PlayerChapter } from './chapters'

import { chapterIndexAt } from './chapters'

/** Single timed spoken line within a transcript section. */
export type AutoChapterTranscriptLine = {
  startSeconds: number
  text: string
}

/** Transcript section with optional chapter header and ordered spoken lines. */
export type AutoChapterTranscriptSection = {
  title?: string | null
  startSeconds?: number | null
  lines: readonly AutoChapterTranscriptLine[]
}

/** Section shape produced when grouping untitled transcript lines under chapters. */
export type GroupedTranscriptSection<TLine extends { startSeconds: number }> = {
  title?: string | null
  startSeconds?: number | null
  lines: readonly TLine[]
}

type SpokenLine = {
  startSeconds: number
  text: string
  stageCueBefore: boolean
}

type BoundaryUnit = {
  startSeconds: number
  endSeconds: number
  lines: SpokenLine[]
  tokens: string[]
  pauseGapBefore: number
  hadStageCueBefore: boolean
  hadTransitionBefore: boolean
  hadSentenceEndBefore: boolean
}

type CandidateScore = {
  unitIndex: number
  startSeconds: number
  score: number
}

const MIN_LINES = 8
const MIN_SPAN_SECONDS = 60
const MIN_BOUNDARY_SCORE = 0.28
const MAX_TITLE_CHARS = 52
const MAX_CJK_TITLE_CHARS = 24

const NAMED_ENTITY_RE = /&(amp|quot|apos|lt|gt|nbsp|ndash|mdash|lsquo|rsquo|ldquo|rdquo);/gi
const DECIMAL_ENTITY_RE = /&#(\d+);/g
const HEX_ENTITY_RE = /&#x([0-9a-f]+);/gi
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  nbsp: ' ',
  ndash: '-',
  mdash: '-',
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
}

const STAGE_CUE_RE = /\[[^\]\n]{1,40}\]|\((?:music|applause|laughter|cheering|sighs|groans|inaudible|crosstalk)[^)\n]*\)|♪[^♪\n]*♪?/gi
const SENTENCE_END_RE = /[.!?。！？]$/
// Match alphabetic words plus leading-digit technical tokens like 4K, 120Hz, 1080p, 5G.
const WORD_TOKEN_RE = /(?:\d+[A-Za-z][\p{L}\p{N}'-]*|\p{L}[\p{L}\p{N}'-]*)/gu
const CJK_STRIP_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu
const CJK_CONTENT_RE = /[\p{Script=Han}\p{Script=Katakana}]{2,}/gu
const CJK_RUN_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{2,}/gu
const CJK_CHAR_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu
const ASCII_TOKEN_RE = /^[\x20-\x7f]+$/

const TRANSITION_START_RE = /^(?:now\s+(?:let(?:'s|\s+us)|for|onto|moving|we(?:'ll|\s+will)?\s+(?:talk|look|move))|next\s+up|moving\s+on(?:\s+to)?|let(?:'s|\s+us)\s+(?:talk\s+about|move\s+on|look\s+at|dive\s+into|switch\s+to|check\s+out)|first\s+(?:up|of\s+all)|secondly|thirdly|fourthly|finally|in\s+conclusion|to\s+(?:wrap\s+up|summarize|conclude)|on\s+the\s+other\s+hand|speaking\s+of|another\s+(?:thing|point|reason)|part\s+(?:one|two|three|four|five|\d+)|step\s+\d+|number\s+\d+|tip\s+\d+)\b/i

const TRANSITION_CLAUSE_RE = /^(?:(?:so|and|okay|alright|well|now),?\s+)*(?:let(?:'s|\s+us)\s+(?:talk\s+about|move\s+on\s+to|look\s+at|dive\s+into|switch\s+to|check\s+out|cover|explore|test)|moving\s+on\s+to|next\s+up(?:\s+is|\s+we\s+have|\s*[:,-])?|now\s+(?:for|onto|let(?:'s|\s+us)\s+(?:look\s+at|talk\s+about|check\s+out))|speaking\s+of|(?:part\s+(?:one|two|three|four|five|\d+)|step\s+\d+|number\s+\d+|tip\s+\d+)\s*(?:is\s+about|is|:|-)?)\s+([^.!?\n]+)/i

const GREETING_INTRO_RE = /\b(?:hey\s+(?:guys|everyone|everybody|folks)|hello\s+everyone|welcome\s+back|in\s+this\s+video|before\s+we\s+get\s+started|thanks\s+for\s+watching)\b/i

const CJK_FILLER_PREFIX_RE = /^(?:(?:はい|えー|えっと|まあ|さて|それでは|では)[、,\s]+)+/

const STOP_WORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'also', 'am', 'an', 'and', 'another', 'any',
  'are', 'aren', 'as', 'at', 'back', 'be', 'because', 'been', 'before', 'being', 'below', 'between',
  'both', 'but', 'by', 'can', 'could', 'did', 'didn', 'do', 'does', 'doesn', 'doing', 'don', 'done',
  'down', 'during', 'each', 'either', 'else', 'even', 'ever', 'every', 'everything', 'few', 'first',
  'for', 'from', 'further', 'get', 'gets', 'getting', 'give', 'go', 'going', 'gonna', 'good', 'got',
  'great', 'had', 'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'herself', 'him', 'himself',
  'his', 'how', 'however', 'i', 'if', 'in', 'into', 'is', 'isn', 'it', 'its', 'itself', 'just', 'keep',
  'kind', 'know', 'last', 'let', 'lets', 'like', 'little', 'll', 'look', 'lot', 'made', 'make', 'makes',
  'many', 'may', 'me', 'mean', 'might', 'more', 'most', 'much', 'must', 'my', 'myself', 'need', 'new',
  'next', 'no', 'nor', 'not', 'now', 'of', 'off', 'often', 'oh', 'okay', 'on', 'once', 'one', 'only',
  'or', 'other', 'our', 'ours', 'ourselves', 'out', 'over', 'own', 'part', 'people', 'pretty', 'put',
  'quite', 're', 'really', 'right', 'said', 'same', 'say', 'says', 'see', 'she', 'should', 'since',
  'so', 'some', 'someone', 'something', 'sometimes', 'still', 'such', 'sure', 'take', 'talk', 'talking',
  'tell', 'than', 'that', 'the', 'their', 'theirs', 'them', 'themselves', 'then', 'there', 'these',
  'they', 'thing', 'things', 'think', 'this', 'those', 'though', 'three', 'through', 'time', 'to',
  'today', 'together', 'too', 'two', 'uh', 'um', 'under', 'until', 'up', 'us', 'use', 'used', 'using',
  've', 'very', 'video', 'want', 'was', 'wasn', 'way', 'we', 'well', 'were', 'weren', 'what', 'when',
  'where', 'whether', 'which', 'while', 'who', 'whom', 'why', 'will', 'with', 'without', 'won', 'would',
  'yeah', 'yes', 'yet', 'you', 'your', 'yours', 'yourself', 'yourselves', 'actually', 'alright',
  'basically', 'especially', 'literally', 'maybe', 'probably', 'simply', 'usually',
  "can't", "couldn't", "didn't", "doesn't", "don't", "hadn't", "hasn't", "haven't", "here's",
  "i'd", "i'll", "i'm", "i've", "isn't", "it's", "let's", "shouldn't", "that's", "there's",
  "they'd", "they'll", "they're", "they've", "wasn't", "we'd", "we'll", "we're", "we've",
  "weren't", "what's", "who's", "won't", "wouldn't", "you'd", "you'll", "you're", "you've",
])

const FILLER_EDGE_WORDS = new Set([
  ...STOP_WORDS,
  'basically', 'actually', 'alright', 'gotta', 'wanna', 'kinda', 'sorta', 'guys', 'everyone', 'folks',
])

const segmentationCache = new WeakMap<readonly AutoChapterTranscriptSection[], readonly PlayerChapter[]>()

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

const decodeHtmlEntities = (raw: string) => {
  let result = raw
  // Two passes handle double-encoded caption strings like &amp;#39;.
  for (let pass = 0; pass < 2; pass++) {
    const decoded = result
      .replace(NAMED_ENTITY_RE, (match, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? match)
      .replace(DECIMAL_ENTITY_RE, (match, digits: string) => {
        const code = Number(digits)
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
      })
      .replace(HEX_ENTITY_RE, (match, hex: string) => {
        const code = Number.parseInt(hex, 16)
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
      })
    if (decoded === result) break
    result = decoded
  }
  return result
}

const cleanRawText = (raw: string) =>
  decodeHtmlEntities(raw)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()

const cleanDisplayText = (text: string, maxChars = MAX_TITLE_CHARS) => {
  const normalized = cleanRawText(text).replace(/^[\s.,:;!?-]+|[\s.,:;!?-]+$/g, '')
  if (normalized.length <= maxChars) return normalized
  const slice = normalized.slice(0, maxChars)
  const lastSpace = slice.lastIndexOf(' ')
  return (lastSpace >= Math.floor(maxChars * 0.5) ? slice.slice(0, lastSpace) : slice).trim()
}

const isCjkDominant = (text: string) => {
  const cjkCount = text.match(CJK_CHAR_RE)?.length ?? 0
  if (cjkCount < 4) return false
  const compactLength = text.replace(/\s+/g, '').length
  return compactLength > 0 && cjkCount / compactLength >= 0.3
}

const preserveWordCase = (word: string, capitalize: boolean) => {
  const clean = word.replace(/^['-]+|['-]+$/g, '')
  if (!clean) return ''
  // Keep uppercase acronyms, model names, and mixed-case alphanumeric identifiers intact.
  if (/[A-Z]{2,}/.test(clean) || /[a-z][A-Z]/.test(clean) || /^\d+[A-Za-z]+/.test(clean)) return clean
  const lower = clean.toLowerCase()
  return capitalize ? `${lower.charAt(0).toUpperCase()}${lower.slice(1)}` : lower
}

const formatTitleWords = (words: readonly string[], maxChars = MAX_TITLE_CHARS) => {
  const formatted: string[] = []
  let length = 0
  for (const rawWord of words) {
    const piece = preserveWordCase(rawWord, formatted.length === 0)
    if (!piece) continue
    const nextLen = formatted.length === 0 ? piece.length : length + 1 + piece.length
    if (nextLen > maxChars) break
    formatted.push(piece)
    length = nextLen
  }
  return formatted.join(' ')
}

const stemAsciiWord = (word: string) => {
  if (word.length > 5 && word.endsWith('ies')) return `${word.slice(0, -3)}y`
  if (word.length > 6 && word.endsWith('ing')) return word.slice(0, -3)
  if (word.length > 5 && word.endsWith('ed')) return word.slice(0, -2)
  if (word.length > 4 && word.endsWith('es') && !word.endsWith('ss')) return word.slice(0, -2)
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss') && !word.endsWith('us')) return word.slice(0, -1)
  return word
}

const stemSingleWord = (rawWord: string): string | undefined => {
  const clean = rawWord.normalize('NFKC').toLowerCase().replace(/^['-]+|['-]+$/g, '')
  if (!clean) return undefined
  if (ASCII_TOKEN_RE.test(clean)) {
    if (clean.length < 2 || STOP_WORDS.has(clean)) return undefined
    return stemAsciiWord(clean)
  }
  return clean.length >= 2 ? clean : undefined
}

const tokenize = (text: string): string[] => {
  const normalized = text.normalize('NFKC')
  const nonCjkText = normalized.replace(CJK_STRIP_RE, ' ')
  const tokens: string[] = []

  for (const match of nonCjkText.matchAll(WORD_TOKEN_RE)) {
    const token = stemSingleWord(match[0])
    if (token) tokens.push(token)
  }

  let addedCjk = 0
  for (const match of normalized.matchAll(CJK_CONTENT_RE)) {
    const run = match[0]
    for (let i = 0; i < run.length - 1; i++) {
      tokens.push(run.slice(i, i + 2))
      addedCjk++
    }
  }
  if (addedCjk === 0) {
    for (const match of normalized.matchAll(CJK_RUN_RE)) {
      const run = match[0]
      for (let i = 0; i < run.length - 1; i++) tokens.push(run.slice(i, i + 2))
    }
  }

  return tokens
}

const extractSpokenLines = (sections: readonly AutoChapterTranscriptSection[]): SpokenLine[] => {
  const rawLines = sections
    .flatMap(section => section.lines)
    .filter(line => Number.isFinite(line.startSeconds) && line.startSeconds >= 0 && line.text.trim() !== '')
    .sort((a, b) => a.startSeconds - b.startSeconds)

  const spoken: SpokenLine[] = []
  let pendingStageCue = false

  for (const line of rawLines) {
    const cleaned = cleanRawText(line.text)
    const withoutCues = cleaned.replace(STAGE_CUE_RE, ' ').replace(/\s+/g, ' ').trim()
    const hadCue = withoutCues.length < cleaned.length
    if (!withoutCues) {
      pendingStageCue = true
      continue
    }
    spoken.push({
      startSeconds: line.startSeconds,
      text: withoutCues,
      stageCueBefore: pendingStageCue,
    })
    pendingStageCue = hadCue && withoutCues.length < cleaned.length * 0.4
  }

  return spoken
}

const medianPositiveGap = (lines: readonly SpokenLine[]) => {
  const gaps: number[] = []
  for (let i = 1; i < lines.length; i++) {
    const delta = lines[i]!.startSeconds - lines[i - 1]!.startSeconds
    if (delta > 0) gaps.push(delta)
  }
  if (gaps.length === 0) return 2
  gaps.sort((a, b) => a - b)
  return gaps[Math.floor(gaps.length / 2)]!
}

const buildUnits = (lines: readonly SpokenLine[], unitTargetSeconds: number, medianGap: number): BoundaryUnit[] => {
  const units: BoundaryUnit[] = []
  const pauseThreshold = Math.max(4, medianGap * 2.5)

  let current: SpokenLine[] = []
  let unitStart = lines[0]!.startSeconds
  let unitPauseBefore = 0
  let unitStageCueBefore = false
  let unitTransitionBefore = false
  let unitSentenceEndBefore = false

  const flush = (endSeconds: number) => {
    if (current.length === 0) return
    units.push({
      startSeconds: unitStart,
      endSeconds,
      lines: current,
      tokens: tokenize(current.map(item => item.text).join(' ')),
      pauseGapBefore: unitPauseBefore,
      hadStageCueBefore: unitStageCueBefore,
      hadTransitionBefore: unitTransitionBefore,
      hadSentenceEndBefore: unitSentenceEndBefore,
    })
    current = []
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const prev = i > 0 ? lines[i - 1]! : undefined
    const gap = prev ? line.startSeconds - prev.startSeconds : 0
    const strongPause = gap >= pauseThreshold
    const explicitTransition = i > 0 && TRANSITION_START_RE.test(line.text)
    const sentenceEndBefore = prev ? SENTENCE_END_RE.test(prev.text.trim()) : false
    const elapsed = current.length > 0 ? line.startSeconds - unitStart : 0

    if (
      current.length > 0
      && (elapsed >= unitTargetSeconds || strongPause || line.stageCueBefore || explicitTransition)
    ) {
      flush(line.startSeconds)
      unitStart = line.startSeconds
      unitPauseBefore = strongPause ? gap : 0
      unitStageCueBefore = line.stageCueBefore
      unitTransitionBefore = explicitTransition
      unitSentenceEndBefore = sentenceEndBefore
    } else if (current.length === 0) {
      unitStart = line.startSeconds
      unitPauseBefore = 0
      unitStageCueBefore = line.stageCueBefore
      unitTransitionBefore = false
      unitSentenceEndBefore = false
    }

    current.push(line)
  }

  flush(lines.at(-1)!.startSeconds + Math.max(2, medianGap))
  return units
}

const computeIdf = (units: readonly BoundaryUnit[]) => {
  const docFreq = new Map<string, number>()
  for (const unit of units) {
    const seen = new Set(unit.tokens)
    for (const token of seen) docFreq.set(token, (docFreq.get(token) ?? 0) + 1)
  }
  const idf = new Map<string, number>()
  const totalDocs = units.length + 1
  for (const [token, df] of docFreq) {
    idf.set(token, Math.log(totalDocs / (df + 1)) + 1)
  }
  return idf
}

const collectWindowCounts = (
  units: readonly BoundaryUnit[],
  splitIndex: number,
  direction: -1 | 1,
  windowSeconds: number,
) => {
  const counts = new Map<string, number>()
  const anchorTime = units[splitIndex]!.startSeconds
  const minUnits = Math.max(2, Math.min(4, Math.floor(units.length / 8)))
  let taken = 0

  for (let idx = direction === -1 ? splitIndex - 1 : splitIndex; idx >= 0 && idx < units.length; idx += direction) {
    const unit = units[idx]!
    const distance = direction === -1 ? anchorTime - unit.startSeconds : unit.endSeconds - anchorTime
    if (taken >= minUnits && distance > windowSeconds) break
    for (const token of unit.tokens) counts.set(token, (counts.get(token) ?? 0) + 1)
    taken++
  }

  return counts
}

const weightedCosineSimilarity = (
  left: ReadonlyMap<string, number>,
  right: ReadonlyMap<string, number>,
  idf: ReadonlyMap<string, number>,
) => {
  let dot = 0
  let leftSq = 0
  let rightSq = 0

  for (const [token, count] of left) {
    const weight = count * (idf.get(token) ?? 1)
    leftSq += weight * weight
    const rightCount = right.get(token)
    if (rightCount !== undefined) {
      const rightWeight = rightCount * (idf.get(token) ?? 1)
      dot += weight * rightWeight
    }
  }

  for (const [token, count] of right) {
    const weight = count * (idf.get(token) ?? 1)
    rightSq += weight * weight
  }

  const denom = Math.sqrt(leftSq) * Math.sqrt(rightSq)
  return denom > 0 ? dot / denom : 0
}

const scoreBoundaries = (
  units: readonly BoundaryUnit[],
  idf: ReadonlyMap<string, number>,
  minChapterGap: number,
  windowSeconds: number,
): CandidateScore[] => {
  const rawSim: number[] = [1]
  for (let b = 1; b < units.length; b++) {
    const left = collectWindowCounts(units, b, -1, windowSeconds)
    const right = collectWindowCounts(units, b, 1, windowSeconds)
    rawSim[b] = weightedCosineSimilarity(left, right, idf)
  }

  const smoothSim: number[] = []
  for (let b = 1; b < units.length; b++) {
    const left = rawSim[b - 1] ?? rawSim[b]!
    const center = rawSim[b]!
    const right = b + 1 < units.length ? rawSim[b + 1]! : center
    smoothSim[b] = 0.15 * left + 0.7 * center + 0.15 * right
  }

  const firstStart = units[0]!.startSeconds
  const lastStart = units.at(-1)!.startSeconds
  const candidates: CandidateScore[] = []

  for (let b = 1; b < units.length; b++) {
    const startSeconds = units[b]!.startSeconds
    if (startSeconds - firstStart < minChapterGap || lastStart - startSeconds < minChapterGap) continue

    const valley = smoothSim[b]!
    let peakLeft = valley
    for (let i = b - 1; i >= 1; i--) {
      if (smoothSim[i]! >= peakLeft) peakLeft = smoothSim[i]!
      else break
    }
    let peakRight = valley
    for (let i = b + 1; i < units.length; i++) {
      if (smoothSim[i]! >= peakRight) peakRight = smoothSim[i]!
      else break
    }

    const depth = (peakLeft - valley) + (peakRight - valley)
    const unit = units[b]!
    const pauseBonus = unit.pauseGapBefore > 0 ? Math.min(0.28, 0.14 + (unit.pauseGapBefore - 4) * 0.02) : 0
    const stageCueBonus = unit.hadStageCueBefore ? 0.18 : 0
    const transitionBonus = unit.hadTransitionBefore ? 0.36 : 0
    const sentenceBonus = unit.hadSentenceEndBefore ? 0.06 : 0
    const score = depth + pauseBonus + stageCueBonus + transitionBonus + sentenceBonus

    candidates.push({ unitIndex: b, startSeconds, score })
  }

  return candidates
}

const selectSplitIndices = (
  candidates: readonly CandidateScore[],
  minChapterGap: number,
  maxSplits: number,
): number[] => {
  if (candidates.length === 0 || maxSplits <= 0) return []

  const mean = candidates.reduce((total, item) => total + item.score, 0) / candidates.length
  const variance = candidates.reduce((total, item) => total + (item.score - mean) ** 2, 0) / candidates.length
  const stdDev = Math.sqrt(variance)
  const adaptiveThreshold = Math.max(MIN_BOUNDARY_SCORE, mean + 0.45 * stdDev)
  const threshold = candidates.some(item => item.score >= adaptiveThreshold)
    ? adaptiveThreshold
    : MIN_BOUNDARY_SCORE

  const ordered = candidates
    .filter(item => item.score >= threshold)
    .sort((a, b) => b.score - a.score || a.startSeconds - b.startSeconds)

  const picked: CandidateScore[] = []
  for (const candidate of ordered) {
    if (picked.length >= maxSplits) break
    if (picked.some(existing => Math.abs(existing.startSeconds - candidate.startSeconds) < minChapterGap)) continue
    picked.push(candidate)
  }

  return picked.sort((a, b) => a.startSeconds - b.startSeconds).map(item => item.unitIndex)
}

const trimTitleEdges = (words: readonly string[]): string[] => {
  let start = 0
  let end = words.length
  while (start < end && FILLER_EDGE_WORDS.has(words[start]!.toLowerCase().replace(/^['-]+|['-]+$/g, ''))) start++
  while (end > start && FILLER_EDGE_WORDS.has(words[end - 1]!.toLowerCase().replace(/^['-]+|['-]+$/g, ''))) end--
  return words.slice(start, end)
}

const extractTransitionCandidates = (lines: readonly SpokenLine[]) => {
  const candidates: string[] = []
  for (const line of lines.slice(0, 3)) {
    const match = line.text.match(TRANSITION_CLAUSE_RE)
    if (!match?.[1]) continue
    const rawClause = match[1].split(/[,;]/)[0] ?? match[1]
    const rawWords = rawClause.trim().split(/\s+/).slice(0, 8)
    const trimmed = trimTitleEdges(rawWords)
    if (trimmed.length === 0) continue
    if (trimmed.every(word => tokenize(word).length === 0)) continue
    const title = formatTitleWords(trimTitleEdges(trimmed.slice(0, 5)))
    if (title.length >= 2) candidates.push(title)
  }
  return candidates
}

const extractCjkTitleCandidates = (segmentLines: readonly SpokenLine[]) => {
  const results: string[] = []
  for (const line of segmentLines.slice(0, 4)) {
    let clause = cleanDisplayText(line.text.replace(/[。！？].*$/, ''), MAX_CJK_TITLE_CHARS * 2)
    clause = clause.replace(CJK_FILLER_PREFIX_RE, '')
    if (clause.length > MAX_CJK_TITLE_CHARS) {
      const firstComma = clause.indexOf('、')
      if (firstComma >= 4 && firstComma <= MAX_CJK_TITLE_CHARS) clause = clause.slice(0, firstComma)
      else clause = clause.slice(0, MAX_CJK_TITLE_CHARS)
    }
    clause = cleanDisplayText(clause, MAX_CJK_TITLE_CHARS)
    if (clause.length >= 2) results.push(clause)
  }
  return results
}

const extractPhraseCandidates = (
  segmentLines: readonly SpokenLine[],
  chapterIndex: number,
  allChaptersTokens: readonly Set<string>[],
): string[] => {
  const fullText = segmentLines.map(line => line.text).join(' ').normalize('NFKC')
  if (isCjkDominant(fullText)) return extractCjkTitleCandidates(segmentLines)

  const chapterCount = allChaptersTokens.length
  const tokenDf = new Map<string, number>()
  for (const tokens of allChaptersTokens) {
    for (const token of tokens) tokenDf.set(token, (tokenDf.get(token) ?? 0) + 1)
  }

  const stemCache = new Map<string, string | undefined>()
  const cachedStem = (rawWord: string) => {
    const key = rawWord.toLowerCase()
    if (stemCache.has(key)) return stemCache.get(key)
    const stemmed = stemSingleWord(rawWord)
    stemCache.set(key, stemmed)
    return stemmed
  }

  const totalLines = segmentLines.length
  const tokenScores = new Map<string, number>()
  for (let lineIdx = 0; lineIdx < totalLines; lineIdx++) {
    const positionBoost = lineIdx < Math.max(2, totalLines * 0.4) ? 1.5 : 1
    for (const token of tokenize(segmentLines[lineIdx]!.text)) {
      const df = tokenDf.get(token) ?? 1
      const idf = Math.log((chapterCount + 1) / (df + 0.5)) + 0.5
      tokenScores.set(token, (tokenScores.get(token) ?? 0) + positionBoost * idf)
    }
  }

  const phraseScores = new Map<string, { display: string, score: number }>()
  for (let lineIdx = 0; lineIdx < totalLines; lineIdx++) {
    const nonCjkLine = segmentLines[lineIdx]!.text.normalize('NFKC').replace(CJK_STRIP_RE, ' ')
    const rawWords = (nonCjkLine.match(WORD_TOKEN_RE) ?? [])
      .map(word => word.replace(/^['-]+|['-]+$/g, ''))
      .filter(Boolean)
    const earlyWeight = lineIdx < Math.max(2, totalLines * 0.35) ? 1.35 : 1

    for (let start = 0; start < rawWords.length; start++) {
      const firstStem = cachedStem(rawWords[start]!)
      if (!firstStem) continue

      for (let len = 1; len <= 3 && start + len <= rawWords.length; len++) {
        const span = rawWords.slice(start, start + len)
        if (!cachedStem(span[span.length - 1]!)) continue

        let contentCount = 0
        let sumScore = 0
        for (const word of span) {
          const stemmed = cachedStem(word)
          const score = stemmed ? tokenScores.get(stemmed) : undefined
          if (score !== undefined) {
            contentCount++
            sumScore += score
          }
        }
        if (contentCount === 0) continue
        if (len === 3 && contentCount < 2) continue

        const display = formatTitleWords(span)
        if (display.length < 2) continue
        const key = display.toLowerCase()
        const phraseBonus = len === 3 ? 1.35 : len === 2 ? 1.2 : 0.9
        const candidateScore = (sumScore / Math.sqrt(len)) * phraseBonus * earlyWeight
        const existing = phraseScores.get(key)
        if (!existing || candidateScore > existing.score) {
          phraseScores.set(key, { display, score: candidateScore })
        }
      }
    }
  }

  const ranked = [...phraseScores.values()]
    .sort((a, b) => b.score - a.score || b.display.length - a.display.length)
    .map(item => item.display)

  const transitions = extractTransitionCandidates(segmentLines)
  const openingText = segmentLines.slice(0, 2).map(line => line.text).join(' ')
  if (chapterIndex === 0 && (GREETING_INTRO_RE.test(openingText) || ranked.length === 0)) {
    return ['Introduction', ...transitions, ...ranked]
  }

  return [...transitions, ...ranked]
}

const normalizeExistingSections = (sections: readonly AutoChapterTranscriptSection[]): PlayerChapter[] => {
  const raw: PlayerChapter[] = []
  for (const section of sections) {
    const title = section.title ? cleanDisplayText(section.title) : ''
    const startSeconds = section.startSeconds ?? section.lines[0]?.startSeconds
    if (!title || startSeconds == null || !Number.isFinite(startSeconds) || startSeconds < 0) continue
    raw.push({ title, startSeconds })
  }
  if (raw.length < 2) return []

  raw.sort((a, b) => a.startSeconds - b.startSeconds)
  const deduped: PlayerChapter[] = []
  for (const chapter of raw) {
    const startSeconds = deduped.length === 0 && chapter.startSeconds <= 10 ? 0 : chapter.startSeconds
    if (deduped.some(existing => existing.startSeconds === startSeconds)) continue
    deduped.push({ title: chapter.title, startSeconds })
  }
  return deduped.length >= 2 ? deduped : []
}

const nextUniqueFallbackTitle = (index: number, usedTitles: ReadonlySet<string>) => {
  if (index === 0 && !usedTitles.has('introduction')) return 'Introduction'
  let n = index + 1
  while (usedTitles.has(`chapter ${n}`)) n++
  return `Chapter ${n}`
}

/**
 * Segments a video transcript locally into deterministic topic-aligned `PlayerChapter` items.
 * Preserves section-level YouTube chapter headings if >= 2 are already present, otherwise applies
 * lexical-cohesion TextTiling with pause, stage-cue, and transition bonuses. Returns `[]` when the
 * transcript is too short, too sparse, or lacks meaningful topic boundaries.
 */
export const segmentTranscriptToChapters = (
  sections: readonly AutoChapterTranscriptSection[] | null | undefined,
): readonly PlayerChapter[] => {
  if (!sections || sections.length === 0) return []
  const cached = segmentationCache.get(sections)
  if (cached) return cached

  const computed = computeChapters(sections)
  segmentationCache.set(sections, computed)
  return computed
}

const computeChapters = (sections: readonly AutoChapterTranscriptSection[]): PlayerChapter[] => {
  const existing = normalizeExistingSections(sections)
  if (existing.length >= 2) return existing

  const spokenLines = extractSpokenLines(sections)
  if (spokenLines.length < MIN_LINES) return []

  const firstStart = spokenLines[0]!.startSeconds
  const lastStart = spokenLines.at(-1)!.startSeconds
  const spanSeconds = lastStart - firstStart
  if (spanSeconds < MIN_SPAN_SECONDS) return []

  const minChapterGap = clamp(Math.round(spanSeconds * 0.14), 30, 150)
  const maxChapters = clamp(Math.round(Math.sqrt(spanSeconds / 11)), 2, 18)
  const unitTargetSeconds = clamp(Math.round(spanSeconds / 24), 8, 20)
  const windowSeconds = clamp(Math.round(spanSeconds * 0.14), 25, 80)

  const medianGap = medianPositiveGap(spokenLines)
  const units = buildUnits(spokenLines, unitTargetSeconds, medianGap)
  if (units.length < 4) return []

  const idf = computeIdf(units)
  const candidates = scoreBoundaries(units, idf, minChapterGap, windowSeconds)
  const splitUnits = selectSplitIndices(candidates, minChapterGap, maxChapters - 1)
  if (splitUnits.length === 0) return []

  const boundaries = [0, ...splitUnits, units.length]
  const segmentLinesList: SpokenLine[][] = []
  const chapterStarts: number[] = []
  for (let i = 0; i < boundaries.length - 1; i++) {
    const groupUnits = units.slice(boundaries[i], boundaries[i + 1])
    segmentLinesList.push(groupUnits.flatMap(unit => unit.lines))
    chapterStarts.push(i === 0 ? 0 : groupUnits[0]!.startSeconds)
  }

  const allChaptersTokens = segmentLinesList.map(
    group => new Set(group.flatMap(line => tokenize(line.text))),
  )
  const usedTitles = new Set<string>()

  return segmentLinesList.map((group, index) => {
    const candidatesForChapter = extractPhraseCandidates(group, index, allChaptersTokens)
    const picked = candidatesForChapter.find(title => !usedTitles.has(title.toLowerCase()))
      ?? nextUniqueFallbackTitle(index, usedTitles)
    usedTitles.add(picked.toLowerCase())
    return {
      title: picked,
      startSeconds: chapterStarts[index]!,
    }
  })
}

/**
 * Groups untitled transcript sections under derived `chapters` so `TranscriptPanel` renders matching
 * chapter headings and clickable chapter jumps. Pre-chapter lines stay in a leading untitled
 * section, and already-titled sections are returned unchanged.
 */
export const applyChaptersToTranscriptSections = <
  TLine extends { startSeconds: number },
>(
  sections: readonly GroupedTranscriptSection<TLine>[],
  chapters: readonly PlayerChapter[],
): readonly GroupedTranscriptSection<TLine>[] => {
  if (chapters.length === 0 || sections.length === 0) return sections
  if (sections.some(section => Boolean(section.title))) return sections

  const leading: TLine[] = []
  const buckets: TLine[][] = chapters.map(() => [])
  for (const section of sections) {
    for (const line of section.lines) {
      const idx = chapterIndexAt(chapters, line.startSeconds)
      if (idx < 0) leading.push(line)
      else buckets[idx]!.push(line)
    }
  }

  const grouped: GroupedTranscriptSection<TLine>[] = []
  if (leading.length > 0) {
    grouped.push({ title: undefined, startSeconds: undefined, lines: leading })
  }
  for (let i = 0; i < chapters.length; i++) {
    const lines = buckets[i]!
    if (lines.length === 0) continue
    grouped.push({
      title: chapters[i]!.title,
      startSeconds: chapters[i]!.startSeconds,
      lines,
    })
  }

  return grouped.length > 0 ? grouped : sections
}
