// The pages a party can be on, and the link to it. Pure, so it can be tested alone.

import { DEFAULT_PARTY_PATH as PARTY_PATH, partyLink } from '@banou/watch-together/invite'

const MAX_PATH_LENGTH = 1024

/** Validates a relative in-app route path and rejects external URLs, control chars, and `/party`. */
export const sanitizePath = (raw: unknown): string | undefined => {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_PATH_LENGTH) return undefined
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return undefined
  for (let index = 0; index < raw.length; index++) {
    const code = raw.charCodeAt(index)
    if (code < 0x20 || code === 0x7f) return undefined
  }
  const pathname = raw.split(/[?#]/, 1)[0] ?? ''
  if (pathname === PARTY_PATH || pathname.startsWith(`${PARTY_PATH}/`)) return undefined
  return raw
}

/** Normalizes the current route for party sync, stripping `/watch`'s `t` position query parameter. */
export const normalizePartyPath = (pathname: string, search: string): string | undefined => {
  const cleanSearch = search.startsWith('?') ? search.slice(1) : search
  if (pathname === '/watch') {
    const params = new URLSearchParams(cleanSearch)
    params.delete('t')
    const rest = params.toString()
    return sanitizePath(rest ? `${pathname}?${rest}` : pathname)
  }
  return sanitizePath(cleanSearch ? `${pathname}?${cleanSearch}` : pathname)
}

/** Extracts the YouTube video ID from a `/watch` route path, if present. */
export const videoIdOfPath = (path: string | undefined): string | undefined => {
  if (!path) return undefined
  const queryStart = path.indexOf('?')
  const pathname = queryStart === -1 ? path : path.slice(0, queryStart)
  if (pathname !== '/watch' || queryStart === -1) return undefined
  const id = new URLSearchParams(path.slice(queryStart + 1)).get('v')
  return id || undefined
}

/**
 * The link that invites to a party. The video in it is only for the card that chat apps make of the link, as the invite
 * behind the # never reaches the server that they ask. Whoever opens the link goes where the party is.
 */
export const inviteLink = (origin: string, invite: string, videoId?: string): string =>
  partyLink(origin, invite, videoId ? `${PARTY_PATH}?v=${encodeURIComponent(videoId)}` : undefined)
