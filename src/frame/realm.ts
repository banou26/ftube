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

/** A blank or deleted cookie cannot authenticate a request. */
export const SESSION_COOKIE = /(?:^|;\s*)SAPISID=[^;\s]+/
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
 * Read the current session if available. A jar can already have preferences while its
 * persistent contents are still being restored. Only the account check can confirm sign-out.
 */
export const readSession = async (
  cookie: () => Promise<string>,
  options?: SessionReadOptions,
): Promise<string | undefined> => {
  const retries = options?.retries ?? DEFAULT_SESSION_RETRIES
  const retryDelayMs = options?.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS
  const timeoutMs = options?.timeoutMs
  const wait = options?.wait ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  const isActive = options?.isActive ?? (() => true)

  let expired = false
  const read = async () => {
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (expired || !isActive()) return
      try {
        const value = await cookie()
        if (!expired && isActive() && SESSION_COOKIE.test(value)) return value
      } catch {
        // An interrupted bridge read is inconclusive.
      }
      if (expired || !isActive()) return
      if (attempt < retries) await wait(retryDelayMs * (attempt + 1))
    }
  }
  if (timeoutMs === undefined) return read()
  // Each bridge call has its own timeout. A retry must not extend the whole startup budget.
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<undefined>(resolve => {
    timer = setTimeout(() => {
      expired = true
      resolve(undefined)
    }, timeoutMs)
  })
  try {
    return await Promise.race([read(), deadline])
  } finally {
    clearTimeout(timer)
  }
}
