import { INTERFACE_LANGUAGE } from './accept-language'
import { WEB_CLIENT_VERSION } from '../sources/youtube/client-version'

export const LAST_PLAYER_KEY = 'yt-client:last-player'
export const PLAYER_ENDPOINT = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false'

// YouTube played with players of up to 32 days, and with none of 51 or more (measured 2026-12-25)
const PLAYER_DAYS = 21
const PLAYER_ID_RE = /^[\w-]+$/

export type StoredLastPlayer = {
  playerId: string
  signatureTimestamp: number
  directSafe: boolean
}

/** Whether YouTube is sure to take a player still. It numbers them by the day since 1970. */
export const isYoung = (signatureTimestamp: number, now = Date.now) =>
  Math.abs(now() / 86_400_000 - signatureTimestamp) < PLAYER_DAYS

/** Reads the last resolved player id and signature timestamp from localStorage, or undefined if missing or too old. */
export const readLastPlayer = (now = Date.now): StoredLastPlayer | undefined => {
  try {
    const raw = localStorage.getItem(LAST_PLAYER_KEY)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as Partial<StoredLastPlayer>
    if (typeof parsed.playerId !== 'string' || !PLAYER_ID_RE.test(parsed.playerId)) return undefined
    if (typeof parsed.signatureTimestamp !== 'number' || !isYoung(parsed.signatureTimestamp, now)) return undefined
    return {
      playerId: parsed.playerId,
      signatureTimestamp: parsed.signatureTimestamp,
      directSafe: Boolean(parsed.directSafe),
    }
  } catch {
    return undefined
  }
}

/** Persists the last resolved player id and signature timestamp for fast warm-reload and SPA /player opens. */
export const writeLastPlayer = (playerId: string, signatureTimestamp: number, directSafe: boolean) => {
  if (!PLAYER_ID_RE.test(playerId) || !Number.isFinite(signatureTimestamp) || signatureTimestamp <= 0) return false
  try {
    localStorage.setItem(LAST_PLAYER_KEY, JSON.stringify({ playerId, signatureTimestamp, directSafe }))
    return true
  } catch {
    return false
  }
}

let clearRevision = 0

/** Removes the persisted player hint when resetting identity or after a 403 / player mismatch. */
export const clearLastPlayer = () => {
  clearRevision += 1
  try {
    localStorage.removeItem(LAST_PLAYER_KEY)
  } catch {}
}

/** Monotonic counter incremented on every `clearLastPlayer()` call so memory hints drop even when storage throws. */
export const lastPlayerClearRevision = () => clearRevision

/**
 * Signed-out `/youtubei/v1/player` body. A playback leaves out `visitorData` and `X-Goog-Visitor-Id`, which eliminates
 * YouTube's pre-roll `CONTENT_ADS` hold (~4.8 s backoff on `rn=0`) while preserving full SABR playback with BotGuard tokens.
 */
export const fastPlayerRequestBody = (videoId: string, signatureTimestamp: number, visitorData?: string) => JSON.stringify({
  context: {
    client: {
      clientName: 'WEB',
      clientVersion: WEB_CLIENT_VERSION,
      hl: INTERFACE_LANGUAGE,
      visitorData,
    },
  },
  videoId,
  racyCheckOk: true,
  contentCheckOk: true,
  playbackContext: {
    contentPlaybackContext: {
      signatureTimestamp,
      html5Preference: 'HTML5_PREF_WANTS',
    },
  },
})
