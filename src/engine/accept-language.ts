/** Fixed English locale used for YouTube interface metadata requests (`hl` and `Accept-Language`). */
export const INTERFACE_LANGUAGE = 'en'

/** HTTP Accept-Language header sent on YouTube interface metadata endpoints. */
export const INTERFACE_ACCEPT_LANGUAGE = 'en-US,en;q=0.9'

/** The browser's first language, which youtube.com shows a video's title and description in, or undefined when it is English. */
export const ownLanguage = () => /^en\b/i.test(navigator.language) ? undefined : navigator.language

/**
 * How long a page that has all else waits for its texts in that language. They take 0.3 s from the United States and
 * 0.5 to 1.3 s from Japan (measured 2026-12-26).
 */
const PATIENCE_MS = 1_500

/** What `texts` brings in that time, or undefined. */
export const inTime = <Texts>(texts: Promise<Texts>) =>
  Promise.race([texts, new Promise<undefined>((resolve) => { setTimeout(resolve, PATIENCE_MS) })])

/**
 * `headers` with the browser's languages as Accept-Language when they name none, in the browser's own form and order.
 * A request that leaves through FKN carries only the headers it names, and YouTube answers it in that language: a
 * watch page read with none recommends no captions to a Japanese browser that youtube.com recommends Japanese ones to.
 */
export const withLanguage = (headers: Record<string, string> = {}, languages: readonly string[] = navigator.languages) => {
  if (Object.keys(headers).some((name) => name.toLowerCase() === 'accept-language')) return { ...headers }
  return {
    ...headers,
    'accept-language': languages
      .map((language, index) => index === 0 ? language : `${language};q=${Math.max(0.1, 1 - index * 0.1).toFixed(1)}`)
      .join(','),
  }
}

/**
 * Replaces or sets `accept-language` on `headers` to English so YouTube interface metadata (Home chips, notifications,
 * timestamps, and search UI copy) stays English even when the device locale or account defaults to another language.
 */
export const withInterfaceLanguage = (headers: Record<string, string> = {}): Record<string, string> => {
  const next: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() !== 'accept-language') next[name] = value
  }
  next['accept-language'] = INTERFACE_ACCEPT_LANGUAGE
  return next
}
