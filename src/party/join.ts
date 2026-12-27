import { failMessage } from '../components/party-widget'
import { showToast } from '../components/ui/toast'
import { FTUBE_PACKAGE_APP, isFtubeHostname, partyShareOrigin } from '../origins'
import { inviteFromHash, party, PARTY_PATH, partyLink } from './index'

/**
 * The invite in a link to a party of FTube's, on either of its sites, in fkn.app's tab or on this page's own origin, else
 * undefined. A link leaves out a room scope that equals its own origin, so the invite is read with the origin of the link:
 * with this page's it would name another room. No room has fkn.app's address for its scope, so a link there names it in full.
 */
export const inviteOfLink = (link: string): string | undefined => {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return undefined
  }
  const { origin, pathname, hash } = url
  if (`${origin}${pathname}` === `${FTUBE_PACKAGE_APP}${PARTY_PATH}`) return inviteFromHash(hash, '')
  const site = url.protocol === 'https:' && !url.port && isFtubeHostname(url.hostname)
  if (pathname !== PARTY_PATH || !(site || origin === location.origin)) return undefined
  return inviteFromHash(hash, origin)
}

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
