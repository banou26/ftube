// The pages a party can be on, and the link to it. Pure, so it can be tested alone.

import { DEFAULT_PARTY_PATH as PARTY_PATH, partyLink } from '@banou/watch-together/invite'

const MAX_PATH_LENGTH = 1024
/** What names a watch page. The rest of its address is the place in the video, or says where a link came from. */
const WATCH_PARTS = ['v', 'list', 'index', 'start', 'end']

/**
 * The page of a video or a Short, written in one way, as a party goes nowhere else. Undefined for any other page, where the others
 * stay with what they watch, and for whatever else somebody could send.
 */
export const partyPath = (raw: unknown): string | undefined => {
  if (typeof raw !== 'string' || raw.length > MAX_PATH_LENGTH) return undefined
  const [page = '', search] = raw.split('?')
  if (/^\/shorts\/[\w-]+$/.test(page)) return page
  const given = new URLSearchParams(search)
  if (page !== '/watch' || !given.get('v')) return undefined
  return `/watch?${new URLSearchParams(WATCH_PARTS.flatMap(name => given.has(name) ? [[name, given.get(name)!]] : []))}`
}

/** The video of a watch page. */
export const videoIdOfPath = (path: string | undefined): string | undefined =>
  path?.startsWith('/watch?') ? new URLSearchParams(path.slice('/watch'.length)).get('v') || undefined : undefined

/**
 * The link that invites to a party. The video in it is only for the card that chat apps make of the link, as the invite
 * behind the # never reaches the server that they ask. Whoever opens the link goes where the party is.
 */
export const inviteLink = (origin: string, invite: string, videoId?: string): string =>
  partyLink(origin, invite, videoId ? `${PARTY_PATH}?v=${encodeURIComponent(videoId)}` : undefined)
