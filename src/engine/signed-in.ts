/**
 * `localStorage['yt-client:signed-in']`, set once a sign-in ended signed in. Combined with `yt-client:auth-source`,
 * it decides the jar of the FKN page (`'synced'` for cloud sign-in, `'ephemeral'` when signed out or using
 * the browser's own session via the FKN extension). Cleared on sign-out, and by the engine once YouTube says the session
 * ended, its permission was declined or its jar stays empty, never on a transient failure.
 */
export const SIGNED_IN_KEY = 'yt-client:signed-in'

/**
 * `localStorage['yt-client:auth-source']`: `'browser'` for a session of this browser, read through the FKN extension, and
 * `'synced'` for one in the cookie jar that FTube has of its own at FKN. A sign-in without it is from before that jar
 * (December 2026), in the one that every fkn.app app shares.
 */
export const AUTH_SOURCE_KEY = 'yt-client:auth-source'

export type AuthSource = 'cloud' | 'browser'

const STORED_SOURCE: Record<AuthSource, string> = { cloud: 'synced', browser: 'browser' }

/**
 * `localStorage['yt-client:follow-sign-in']`, for a sign-in that the person saved to their FKN account on another device
 * (follow-sign-in.ts): the day or the hour in which this one looks for it no more, or `'off'` after a sign-out. A sign-in
 * here removes it.
 */
export const FOLLOW_KEY = 'yt-client:follow-sign-in'

export const BROWSER_SIGN_IN_REASON = 'Use your YouTube session on this browser in FTube'

/**
 * `localStorage['yt-client:channel']`, the page ID of the brand channel the signed-in Google account acts as, which the
 * session lane sends as X-Goog-PageId (lanes.ts). Absent for the account's own channel. It lives with the signed-in
 * flag: a sign-in starts on the account's own channel and a sign-out removes it, as does an answer that says the
 * session ended. Read only when all digits.
 */
export const CHANNEL_KEY = 'yt-client:channel'

/**
 * `localStorage['yt-client:authuser']`, the Google multi-login session index sent as X-Goog-AuthUser (lanes.ts).
 * Stored only for non-default sessions (`'1'`, `'2'`, ...); index `'0'` is stored as absence. Read only when a positive
 * integer.
 */
export const AUTH_USER_KEY = 'yt-client:authuser'

const PAGE_ID = /^\d+$/

export const normalizeAuthUser = (value?: string | null): string | undefined => {
  if (!value || !PAGE_ID.test(value)) return undefined
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? String(parsed) : undefined
}

let nobody = false

/**
 * This page plays as nobody from here on, whoever is signed in: for a player that another app shows, whose videos start by
 * themselves and belong in no one's history. The engine reads it as it starts.
 */
export const playAsNobody = () => { nobody = true }

export const playsAsNobody = () => nobody

export const readSignedIn = () => {
  if (nobody) return false
  try {
    return localStorage.getItem(SIGNED_IN_KEY) === '1'
  } catch {
    return false
  }
}

/** Ends a sign-in from before FTube had a jar of its own, where that session is not, and says whether there was one. */
export const endSharedSignIn = () => {
  try {
    if (!readSignedIn() || localStorage.getItem(AUTH_SOURCE_KEY) !== null) return false
  } catch {
    return false
  }
  clearSignedIn()
  return true
}

let noted: boolean | undefined
const listeners = new Set<() => void>()

/** Tells `listener` when the stored sign-in begins or ends on this page. */
export const subscribeSignedIn = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** A saved sign-in can change before the current player switches accounts. */
export const notifySignInChange = () => {
  for (const listener of listeners) listener()
}

/** Notes whether the page plays as a YouTube account, as the session answers. Without `signedIn`, nothing is known again. */
export const noteAccount = (signedIn?: boolean) => {
  noted = signedIn
  notifySignInChange()
}

/** Notes what an engine found as it started, where nothing else is known: a later one may find another session than the page shows. */
export const noteEngine = (signedIn: boolean) => { if (noted === undefined) noteAccount(signedIn) }

/** Whether this page plays as a YouTube account. Until the engine has started, the stored flag counts. */
export const usesAccount = () => noted ?? readSignedIn()

/**
 * Whether the playlists are FTube's own: nobody is signed in to YouTube. Not while a sign-in is stored whose session did
 * not come yet: it often comes a few seconds late, and what was saved until then would be out of sight.
 */
export const usesOwnPlaylists = () => !usesAccount() && !readSignedIn()

export const readAuthSource = (): AuthSource => {
  try {
    return localStorage.getItem(AUTH_SOURCE_KEY) === 'browser' ? 'browser' : 'cloud'
  } catch {
    return 'cloud'
  }
}

export const ensureSignedIn = (source: AuthSource = readAuthSource()) => {
  try {
    localStorage.setItem(SIGNED_IN_KEY, '1')
    localStorage.setItem(AUTH_SOURCE_KEY, STORED_SOURCE[source])
    localStorage.removeItem(FOLLOW_KEY)
  } catch {}
}

export const markSignedIn = (source: AuthSource = 'cloud') => {
  ensureSignedIn(source)
  try {
    localStorage.removeItem(CHANNEL_KEY)
    localStorage.removeItem(AUTH_USER_KEY)
  } catch {}
  noteAccount()
}

export const clearSignedIn = () => {
  try {
    localStorage.removeItem(SIGNED_IN_KEY)
    localStorage.removeItem(AUTH_SOURCE_KEY)
    localStorage.removeItem(CHANNEL_KEY)
    localStorage.removeItem(AUTH_USER_KEY)
  } catch {}
  noteAccount(false)
}

export const readFollow = () => {
  try {
    return localStorage.getItem(FOLLOW_KEY)
  } catch {
    return 'off'
  }
}

export const storeFollow = (last: string) => {
  try {
    localStorage.setItem(FOLLOW_KEY, last)
  } catch {}
}

export const readChannel = () => {
  try {
    const pageId = localStorage.getItem(CHANNEL_KEY)
    return pageId && PAGE_ID.test(pageId) ? pageId : undefined
  } catch {
    return undefined
  }
}

/** The channel the next engine acts as: a brand channel's page ID, or none for the account's own channel. */
export const storeChannel = (pageId?: string) => {
  try {
    if (pageId) localStorage.setItem(CHANNEL_KEY, pageId)
    else localStorage.removeItem(CHANNEL_KEY)
  } catch {}
}

/** Removes the stored channel only while it is still `pageId`, so a pick made since in another tab stays. */
export const forgetChannel = (pageId: string) => {
  if (readChannel() === pageId) storeChannel()
}

export const readAuthUser = (): string | undefined => {
  try {
    return normalizeAuthUser(localStorage.getItem(AUTH_USER_KEY))
  } catch {
    return undefined
  }
}

/** Numeric Google account index (`0` for the primary session when `yt-client:authuser` is absent). */
export const readAuthUserIndex = (): number => Number(readAuthUser() ?? '0')

/** The Google multi-login index the next engine acts as (`'1'`, `'2'`, ...), or none/0 for the default account. */
export const storeAuthUser = (authUser?: string) => {
  const normalized = normalizeAuthUser(authUser)
  try {
    if (normalized) localStorage.setItem(AUTH_USER_KEY, normalized)
    else localStorage.removeItem(AUTH_USER_KEY)
  } catch {}
}

/** Removes the stored authuser only while it is still `authUser`, so a pick made since in another tab stays. */
export const forgetAuthUser = (authUser: string) => {
  const normalized = normalizeAuthUser(authUser)
  if (normalized && readAuthUser() === normalized) storeAuthUser()
}
