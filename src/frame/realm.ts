/**
 * What the engine reads YouTube with, set by main.ts before it imports `./index`, whose modules read it at import.
 * `fetch` is the engine's lanes (lanes.ts); `anonymousFetch` uses only unauthenticated catalog/direct lanes (never the
 * signed-in session lane); `cookie` the FKN page's `document.cookie` when its jar holds a session, from which
 * youtubei.js signs its requests (SAPISIDHASH); `signedOut` turns true when an answer says that session has ended.
 * The defaults read nothing signed in, and fetch with the frame's own fetch.
 */
export const realm: { fetch: typeof fetch, anonymousFetch: typeof fetch, cookie?: string, signedOut: boolean } = {
  fetch: (input, init) => globalThis.fetch(input, init),
  anonymousFetch: (input, init) => globalThis.fetch(input, init),
  cookie: undefined,
  signedOut: false,
}

/** Matches a `document.cookie` that holds a YouTube session. */
export const SESSION_COOKIE = /(?:^|;\s*)SAPISID=/
const DEFAULT_SESSION_RETRIES = 2
const DEFAULT_RETRY_DELAY_MS = 500

/** Retry and lifecycle controls for reading the FKN session jar at engine boot. */
export type SessionReadOptions = {
  retries?: number
  retryDelayMs?: number
  timeoutMs?: number
  wait?: (ms: number) => Promise<void>
  isActive?: () => boolean
}

/**
 * Reads the FKN page's `document.cookie` with short retries across transient bridge/restore races: signed in with
 * `SAPISID`, signed out only when a non-empty YouTube cookie string explicitly lacks `SAPISID`. A failed read or a
 * completely empty string leaves `signedOut` false so persistent auth survives transient IndexedDB or attach failures.
 */
export const readSession = async (
  cookie: () => Promise<string>,
  options?: SessionReadOptions,
): Promise<{ cookie?: string, signedOut: boolean }> => {
  const retries = options?.retries ?? DEFAULT_SESSION_RETRIES
  const retryDelayMs = options?.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS
  const timeoutMs = options?.timeoutMs
  const wait = options?.wait ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  const isActive = options?.isActive ?? (() => true)

  let expired = false
  const deadline = timeoutMs === undefined ? undefined : setTimeout(() => { expired = true }, timeoutMs)
  let lastValue: string | undefined
  let lastThrew = false
  try {
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (expired || !isActive()) return { signedOut: false }
      try {
        lastValue = await cookie()
        lastThrew = false
      } catch {
        lastThrew = true
        lastValue = undefined
      }
      if (lastValue !== undefined && SESSION_COOKIE.test(lastValue)) {
        return { cookie: lastValue, signedOut: false }
      }
      if (expired || !isActive()) return { signedOut: false }
      if (attempt < retries) await wait(retryDelayMs * (attempt + 1))
    }
  } finally {
    clearTimeout(deadline)
  }
  if (expired || !isActive() || lastThrew || lastValue === undefined || lastValue.trim() === '') {
    return { signedOut: false }
  }
  return { signedOut: true }
}
