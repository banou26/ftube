import { freshHeaders } from '../engine/relay-nonce'
import { readSignedIn } from '../engine/signed-in'
import { readAgain } from '../read-again'
import { answerFromDevice, realm } from './realm'

/**
 * A watch page's attestation challenge and the `ytcfg` it was issued with, which BotGuard reads as
 * `yt.config_` (its `EVENT_ID` among it). The two are only used together. Measured on an enforced
 * video: sessions on att/get's challenge with no `yt.config_` stopped at the preview limit 10 of 10
 * times signed out (2026-10-10) and 40 of 40 signed in (2026-10-13); sessions on the page's played
 * through 10 of 10 and 39 of 39.
 */
export type PageChallenge = {
  config: Record<string, unknown>
  program: string
  globalName: string
  interpreterUrl: string
}

const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' }

// a single-quoted JS string literal from its opening quote, or undefined until its closing quote has arrived
const readQuoted = (text: string, open: number) => {
  const parts: string[] = []
  let from = open + 1
  for (let index = from; index < text.length; index += 1) {
    const character = text[index]
    if (character === '\'') {
      parts.push(text.slice(from, index))
      return parts.join('')
    }
    if (character !== '\\') continue
    parts.push(text.slice(from, index))
    const kind = text[index + 1] ?? ''
    if (kind === 'x' || kind === 'u') {
      const width = kind === 'x' ? 2 : 4
      parts.push(String.fromCharCode(parseInt(text.slice(index + 2, index + 2 + width), 16)))
      index += 1 + width
    } else {
      parts.push(ESCAPES[kind] ?? kind)
      index += 1
    }
    from = index + 1
  }
  return undefined
}

/** The JSON object whose opening brace is at `open`, or undefined until its closing brace has arrived. */
export const readJsonObject = (text: string, open: number) => {
  let depth = 0
  let quoted = false
  let escaped = false
  for (let index = open; index < text.length; index += 1) {
    const character = text[index]
    if (quoted) {
      if (escaped) escaped = false
      else if (character === '\\') escaped = true
      else if (character === '"') quoted = false
    } else if (character === '"') quoted = true
    else if (character === '{') depth += 1
    else if (character === '}' && --depth === 0) return JSON.parse(text.slice(open, index + 1)) as Record<string, unknown>
  }
  return undefined
}

const OVERLAP = 64
const HOME_URL = 'https://www.youtube.com/?app=desktop'
/* An embed without a video brings the same challenge in 65 KB, Home in 266 (2026-12-26). Home stays for somebody signed in,
   with whom it was not tried, and where this one does not come. */
const EMBED_URL = 'https://www.youtube.com/embed/'
const PLAYER_RESPONSE_START = /\b(?:ytInitialPlayerResponse|window\[['"]ytInitialPlayerResponse['"]\])\s*=\s*\{/g

const readPlayerResponse = (html: string, fromIndex = 0): { parsed?: Record<string, unknown>, nextFrom: number } => {
  PLAYER_RESPONSE_START.lastIndex = Math.max(0, fromIndex)
  let match: RegExpExecArray | null
  let firstIncompleteStart: number | undefined
  while ((match = PLAYER_RESPONSE_START.exec(html)) !== null) {
    try {
      const parsed = readJsonObject(html, match.index + match[0].length - 1)
      if (parsed) return { parsed, nextFrom: match.index }
      firstIncompleteStart ??= match.index
    } catch {
      // Skip non-JSON brace blocks (e.g. inline scripts following `ytInitialPlayerResponse = null`) and keep scanning.
    }
  }
  return { nextFrom: firstIncompleteStart ?? Math.max(fromIndex, html.length - OVERLAP) }
}

/**
 * The challenge and config of a watch page once both are in `html`, undefined until then. The page
 * carries the challenge as `window.ytAtN({'R': '<the att/get answer, as a JS string>'})`, after
 * `ytInitialPlayerResponse`, and its config as its first `ytcfg.set({...})`. Throws on a page whose
 * challenge is incomplete, or that carries no complete ytcfg.
 */
export const readPageChallenge = (html: string, fromIndex = 0): PageChallenge | undefined => {
  const call = html.indexOf('window.ytAtN({', Math.max(0, fromIndex))
  if (call < 0) return undefined
  const key = /'R'\s*:\s*'/g
  key.lastIndex = call
  const found = key.exec(html)
  if (!found) return undefined
  const raw = readQuoted(html, found.index + found[0].length - 1)
  if (raw === undefined) return undefined
  const challenge = (JSON.parse(raw) as {
    bgChallenge?: { program?: string, globalName?: string, interpreterUrl?: { privateDoNotAccessOrElseTrustedResourceUrlWrappedValue?: string } }
  }).bgChallenge
  const interpreterUrl = challenge?.interpreterUrl?.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue
  if (!challenge?.program || !challenge.globalName || !interpreterUrl) throw new Error('youtube: the watch page\'s challenge is incomplete')
  const set = html.indexOf('ytcfg.set({')
  if (set < 0) throw new Error('youtube: the watch page carries no ytcfg')
  const config = readJsonObject(html, set + 'ytcfg.set('.length)
  if (!config) throw new Error('youtube: the watch page\'s ytcfg is incomplete')
  return {
    config,
    program: challenge.program,
    globalName: challenge.globalName,
    interpreterUrl: interpreterUrl.startsWith('//') ? `https:${interpreterUrl}` : interpreterUrl,
  }
}

const pagePlayers = new WeakMap<object, string>()
const pageJsUrls = new WeakMap<object, string>()
const pageStsValues = new WeakMap<object, number>()

// Live watch HTML emits `"jsUrl":"/s/player/<id>/..."` around 65 KB, well ahead of `"PLAYER_JS_URL"` around 818 KB.
const PLAYER_ID_KEY = /(?:"jsUrl"|"PLAYER_JS_URL")\s*:\s*"([^"]*)"/g
const PAGE_STS_KEY = /"STS"\s*:\s*(\d+)(?=\D)/g

const readPagePlayer = (html: string, fromIndex = 0) => {
  PLAYER_ID_KEY.lastIndex = Math.max(0, fromIndex)
  let match: RegExpExecArray | null
  while ((match = PLAYER_ID_KEY.exec(html)) !== null) {
    const jsUrl = match[1]?.replace(/\\\//g, '/')
    const playerId = jsUrl?.match(/\/s\/player\/([\w-]+)\//)?.[1]
    if (playerId && jsUrl) return { playerId, jsUrl }
  }
  return undefined
}

const findPagePlayer = (html: string, fromIndex: number) => {
  const start = Math.max(0, fromIndex)
  const jsUrlAt = html.indexOf('"jsUrl"', start)
  const legacyAt = html.indexOf('"PLAYER_JS_URL"', start)
  const marker = jsUrlAt < 0 ? legacyAt : legacyAt < 0 ? jsUrlAt : Math.min(jsUrlAt, legacyAt)
  if (marker < 0) return { nextFrom: Math.max(fromIndex, html.length - OVERLAP) }
  const player = readPagePlayer(html, marker)
  if (player) return { player, nextFrom: marker }
  const colonAt = html.indexOf(':', marker)
  const openQuoteAt = colonAt >= 0 ? html.indexOf('"', colonAt + 1) : -1
  const closeQuoteAt = openQuoteAt >= 0 ? html.indexOf('"', openQuoteAt + 1) : -1
  return { nextFrom: closeQuoteAt >= 0 ? Math.max(marker + 1, html.length - OVERLAP) : marker }
}

const findPageSts = (html: string, fromIndex: number) => {
  const start = Math.max(0, fromIndex)
  const marker = html.indexOf('"STS"', start)
  if (marker < 0) return { nextFrom: Math.max(fromIndex, html.length - OVERLAP) }
  PAGE_STS_KEY.lastIndex = marker
  let matched: RegExpExecArray | null
  let lastInvalidEnd: number | undefined
  while ((matched = PAGE_STS_KEY.exec(html)) !== null) {
    const sts = Number(matched[1])
    if (Number.isSafeInteger(sts) && sts > 0) return { sts, nextFrom: marker }
    lastInvalidEnd = matched.index + matched[0].length
  }
  const tailMarker = lastInvalidEnd !== undefined ? html.indexOf('"STS"', lastInvalidEnd) : marker
  if (tailMarker < 0) return { nextFrom: Math.max(lastInvalidEnd ?? marker + 5, html.length - OVERLAP) }
  const colonAt = html.indexOf(':', tailMarker + 5)
  if (colonAt >= 0 && html.slice(tailMarker + 5, colonAt).trim() === '') {
    const rest = html.slice(colonAt + 1).trimStart()
    if (rest.length > 0 && !/^\d+$/.test(rest)) {
      return { nextFrom: Math.max(tailMarker + 5, html.length - OVERLAP) }
    }
    return { nextFrom: tailMarker }
  }
  const tail = html.slice(tailMarker + 5).trimStart()
  if (tail.length > 0 && tail[0] !== ':') {
    return { nextFrom: Math.max(tailMarker + 5, html.length - OVERLAP) }
  }
  return { nextFrom: tailMarker }
}

const scanChallenge = (html: string, fromIndex: number) => {
  const marker = html.indexOf('window.ytAtN({', Math.max(0, fromIndex))
  if (marker < 0) return { nextFrom: Math.max(fromIndex, html.length - OVERLAP) }
  return { challenge: readPageChallenge(html, marker), nextFrom: marker }
}

/** The id of the player the watch page answering `raw` was rendered with, from its PLAYER_JS_URL; undefined when it names none. */
export const pagePlayerOf = (raw: object) => pagePlayers.get(raw)

/** The unescaped player script URL (`jsUrl` / `PLAYER_JS_URL`) the watch page answering `raw` named; undefined when absent. */
export const pageJsUrlOf = (raw: object) => pageJsUrls.get(raw)

/** The `STS` signature timestamp the watch page answering `raw` carried in `ytcfg`; undefined when absent. */
export const pageStsOf = (raw: object) => pageStsValues.get(raw)

const fetchYoutubePage = async (url: string, visitorData: string | undefined, fresh = false, signal?: AbortSignal) => {
  const response = await readAgain(
    () => {
      signal?.throwIfAborted()
      return realm.fetch(url, {
        signal,
        headers: { ...(visitorData && { 'X-Goog-Visitor-Id': visitorData }), ...(fresh && freshHeaders()) },
      })
    },
    ({ status }) => status === 429 || status >= 500,
    ({ status }) => console.warn(`youtube: the watch page returned ${status}, reading it again`),
  )
  if (response.ok) return response
  void response.body?.cancel().catch(() => {})
  throw new Error(`youtube: the watch page returned ${response.status}`)
}

const watchUrl = (videoId: string, playerParams: string | undefined) => {
  const params = playerParams ? `&pp=${encodeURIComponent(playerParams)}` : ''
  return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}${params}&app=desktop`
}

// Each part (PLAYER_JS_URL, STS, ytInitialPlayerResponse, window.ytAtN) resolves as soon as its chunk arrives so player deciphering and BotGuard start without waiting for the rest of the document.
const readWatchPage = (
  videoId: string,
  visitorData: Promise<string> | undefined,
  playerParams: string | undefined,
  onPlayerId?: (playerId: string, jsUrl: string, sts: Promise<number>) => void,
  signal?: AbortSignal,
) => {
  const playerResponse = Promise.withResolvers<Record<string, unknown>>()
  const signatureTimestamp = Promise.withResolvers<number>()
  const challenge = Promise.withResolvers<PageChallenge>()
  void (async () => {
    const response = await fetchYoutubePage(watchUrl(videoId, playerParams), await visitorData, false, signal)
    const reader = response.body?.getReader()
    const cancel = () => { void reader?.cancel().catch(() => {}) }
    if (signal?.aborted) { cancel(); throw signal.reason }
    signal?.addEventListener('abort', cancel, { once: true })
    const decoder = new TextDecoder()
    let html = reader ? '' : await response.text()
    let player: Record<string, unknown> | undefined
    let pagePlayer: { playerId: string, jsUrl: string } | undefined
    let pageSts: number | undefined
    let foundChallenge: PageChallenge | undefined
    let playerIdFrom = 0
    let stsFrom = 0
    let playerFrom = 0
    let challengeFrom = 0
    for (;;) {
      const chunk = reader ? await reader.read() : { done: true as const }
      html += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true })
      if (!pagePlayer) {
        const scannedPlayer = findPagePlayer(html, playerIdFrom)
        playerIdFrom = scannedPlayer.nextFrom
        pagePlayer = scannedPlayer.player
        if (pagePlayer) {
          if (player) {
            pagePlayers.set(player, pagePlayer.playerId)
            pageJsUrls.set(player, pagePlayer.jsUrl)
          }
          onPlayerId?.(pagePlayer.playerId, pagePlayer.jsUrl, signatureTimestamp.promise)
        }
      }
      if (pageSts === undefined) {
        const scannedSts = findPageSts(html, stsFrom)
        stsFrom = scannedSts.nextFrom
        if (scannedSts.sts !== undefined) {
          pageSts = scannedSts.sts
          signatureTimestamp.resolve(pageSts)
          if (player) pageStsValues.set(player, pageSts)
        }
      }
      if (!player) {
        const scannedResponse = readPlayerResponse(html, playerFrom)
        playerFrom = scannedResponse.nextFrom
        player = scannedResponse.parsed
        if (player) {
          const fromDevice = answerFromDevice.get(response)
          if (fromDevice !== undefined) answerFromDevice.set(player, fromDevice)
          if (pagePlayer) {
            pagePlayers.set(player, pagePlayer.playerId)
            pageJsUrls.set(player, pagePlayer.jsUrl)
          }
          if (pageSts !== undefined) pageStsValues.set(player, pageSts)
          playerResponse.resolve(player)
        }
      }
      if (!foundChallenge) {
        const scannedChallenge = scanChallenge(html, challengeFrom)
        challengeFrom = scannedChallenge.nextFrom
        foundChallenge = scannedChallenge.challenge
        if (foundChallenge) challenge.resolve(foundChallenge)
      }
      if (player && foundChallenge) {
        void reader?.cancel().catch(() => {})
        return
      }
      if (chunk.done) throw new Error(player ? 'youtube: the watch page carries no challenge' : 'youtube: player response is missing')
    }
  })().catch((error: unknown) => {
    playerResponse.reject(error)
    challenge.reject(error)
  })
  void playerResponse.promise.catch(() => {})
  void challenge.promise.catch(() => {})
  return { playerResponse: playerResponse.promise, challenge: challenge.promise }
}

const readChallengePage = (
  visitorData: Promise<string> | undefined,
  onPlayerId?: (playerId: string, jsUrl: string) => void,
  fresh?: boolean,
) => {
  const challenge = Promise.withResolvers<PageChallenge>()
  void (async () => {
    const response = await fetchYoutubePage(fresh || readSignedIn() ? HOME_URL : EMBED_URL, await visitorData, fresh)
    const reader = response.body?.getReader()
    const decoder = new TextDecoder()
    let html = reader ? '' : await response.text()
    let pagePlayer: { playerId: string, jsUrl: string } | undefined
    let playerIdFrom = 0
    let challengeFrom = 0
    for (;;) {
      const chunk = reader ? await reader.read() : { done: true as const }
      html += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true })
      if (!pagePlayer) {
        const scannedPlayer = findPagePlayer(html, playerIdFrom)
        playerIdFrom = scannedPlayer.nextFrom
        pagePlayer = scannedPlayer.player
        if (pagePlayer) onPlayerId?.(pagePlayer.playerId, pagePlayer.jsUrl)
      }
      const scannedChallenge = scanChallenge(html, challengeFrom)
      challengeFrom = scannedChallenge.nextFrom
      const page = scannedChallenge.challenge
      if (page) {
        challenge.resolve(page)
        void reader?.cancel().catch(() => {})
        return
      }
      if (chunk.done) throw new Error('youtube: the watch page carries no challenge')
    }
  })().catch((error: unknown) => {
    challenge.reject(error)
  })
  void challenge.promise.catch(() => {})
  return challenge.promise
}

let lastRead: { videoId: string, visitorData: Promise<string> | undefined, playerParams: string | undefined } | undefined
let lastWarm: { visitorData: Promise<string> | undefined } | undefined
let unusedChallenge: Promise<PageChallenge> | undefined
let hasStartedRead = false
let firstRead = Promise.withResolvers<void>()

/** Resets module-level watch page read/challenge state when restarting the in-process engine. */
export const resetWatchPageState = () => {
  const previous = firstRead
  lastRead = undefined
  lastWarm = undefined
  unusedChallenge = undefined
  hasStartedRead = false
  failures = 0
  pause = undefined
  firstRead = Promise.withResolvers<void>()
  void firstRead.promise.then(() => previous.resolve())
}

/**
 * A watch page's player response, read as the visitor `visitorData` names when given (omitting `X-Goog-Visitor-Id`
 * when absent), and with a card's inline playback params as its `pp` when `playerParams` is given. The page's
 * challenge is kept for the next BotGuard session (`takePageChallenge`), and `onPlayerId` fires as soon as
 * `jsUrl` or `PLAYER_JS_URL` arrives in the stream. Its `sts` follows with the page's `STS`, and never on a page without one.
 */
export const fetchPlayerResponse = (
  videoId: string,
  visitorData?: Promise<string>,
  playerParams?: string,
  onPlayerId?: (playerId: string, jsUrl: string, sts: Promise<number>) => void,
  signal?: AbortSignal,
) => {
  const page = readWatchPage(videoId, visitorData, playerParams, onPlayerId, signal)
  hasStartedRead = true
  lastRead = { videoId, visitorData, playerParams }
  unusedChallenge = page.challenge
  firstRead.resolve()
  return page.playerResponse
}

/**
 * Reads a small page of youtube.com once before any watch page has been opened, to feed its `window.ytAtN` challenge and
 * its player's id to BotGuard and the player cache while the viewer is browsing non-watch pages. Returns false if a
 * watch read or warmup has already started. With `later` it is read once the check asks for it (`takePageChallenge`).
 */
export const warmChallengePage = (
  visitorData?: Promise<string>,
  onPlayerId?: (playerId: string, jsUrl: string) => void,
  later = false,
) => {
  if (hasStartedRead) return false
  hasStartedRead = true
  lastWarm = { visitorData }
  if (!later) unusedChallenge = readChallengePage(visitorData, onPlayerId)
  firstRead.resolve()
  return true
}

/* A stream wants a token with every segment, so where YouTube gave no page at all, a new session each time asked for 140 of
   them in 100 s (measured 2026-12-24). The next try waits 1 s, then 2, 4 and 8. */
const MAX_PAUSE_MS = 8_000
let failures = 0
let pause: Promise<void> | undefined

/**
 * The challenge for a new BotGuard session: the last page read when no session took it yet, else a
 * new read of the last video's page. Before any watch page was read, it waits for the first. Where
 * YouTube does not give the video's page, it is the one of a page without a video.
 */
export const takePageChallenge = async () => {
  await firstRead.promise
  if (!unusedChallenge) await pause
  const unused = unusedChallenge
  unusedChallenge = undefined
  try {
    const challenge = await (lastRead
      ? (unused ?? readWatchPage(lastRead.videoId, lastRead.visitorData, lastRead.playerParams).challenge)
        .catch(() => readChallengePage(undefined, undefined, failures > 0))
      : unused ?? readChallengePage(lastWarm?.visitorData, undefined, failures > 0))
    failures = 0
    return challenge
  } catch (error) {
    const ms = Math.min(1_000 * 2 ** failures, MAX_PAUSE_MS)
    failures += 1
    pause = new Promise((resolve) => { setTimeout(resolve, ms) })
    throw error
  }
}
