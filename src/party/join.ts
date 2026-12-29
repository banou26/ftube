import { failMessage } from '../components/party-widget'
import { showToast } from '../components/ui/toast'
import { FTUBE_PACKAGE_APP, isFtubeHostname, parseLink, partyShareOrigin } from '../origins'
import { inviteFromHash, party, PARTY_PATH, partyLink } from './index'
import { videoIdOf } from './video'

/**
 * Recognize the party page even when its invite was cut short. Search must never send that
 * fragment for suggestions. A short invite uses the link's origin, never the reader's.
 * Links through fkn.app need the full scope, since no room belongs to fkn.app itself.
 */
export const readPartyLink = (link: string) => {
  if (!link.includes(PARTY_PATH)) return undefined
  const url = parseLink(link)
  if (!url) return undefined
  const { origin, pathname, hash } = url
  const packaged = `${origin}${pathname}` === `${FTUBE_PACKAGE_APP}${PARTY_PATH}`
  const site = url.protocol === 'https:' && !url.port && isFtubeHostname(url.hostname)
  if (!packaged && (pathname !== PARTY_PATH || !(site || origin === location.origin))) return undefined
  const videoId = videoIdOf(url.searchParams.get('v'))
  return {
    invite: inviteFromHash(hash, packaged ? '' : origin),
    fallback: videoId ? `${PARTY_PATH}?v=${videoId}` : hash ? undefined : PARTY_PATH,
  }
}

export const inviteOfLink = (link: string) => readPartyLink(link)?.invite

/** Joins a party from any page, leaving the one this tab is in, and says why when it cannot. PartySync then goes to its page. */
export const joinParty = async (invite: string) => {
  const now = party.getState()
  if ((now.status === 'active' || now.status === 'joining') && now.invite === invite) return
  await party.join(invite)
  const state = party.getState()
  if (state.status === 'failed') showToast(failMessage(state.code))
}

/** A link into the party this tab is in, or into one it opens now, or undefined when none opened. */
export const partyLinkNow = async (): Promise<string | undefined> => {
  const current = party.getState()
  if (current.status === 'active') return partyLink(partyShareOrigin(), current.invite)
  // create() enters 'joining' synchronously. A second 'joining' means the host chose a different room.
  if (current.status !== 'joining') void party.create()
  return new Promise((resolve) => {
    const stop = party.subscribe((next) => {
      stop()
      resolve(next.status === 'active' ? partyLink(partyShareOrigin(), next.invite) : undefined)
    })
  })
}
