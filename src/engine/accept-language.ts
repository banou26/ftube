/** Fixed English locale used for YouTube interface metadata requests (`hl` and `Accept-Language`). */
export const INTERFACE_LANGUAGE = 'en'

/** HTTP Accept-Language header sent on YouTube interface metadata endpoints. */
export const INTERFACE_ACCEPT_LANGUAGE = 'en-US,en;q=0.9'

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
