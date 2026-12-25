import type { RoomsLoader, SocialLoader, StorageLike } from '@banou/watch-together'

import { createParty } from '@banou/watch-together'
import { chatFeature } from '@banou/watch-together/chat'

import { followFeature } from './follow'
import { queueFeature } from './queue'
import { suggestFeature } from './suggest'

export const PARTY_SESSION_KEY = 'yt-client:party-invite'
export const PARTY_NAME_KEY = 'yt-client:party-name'

/** The invite of the party that this tab is in, or goes back to once it is loaded anew. */
export const storedInvite = () => {
  try {
    return sessionStorage.getItem(PARTY_SESSION_KEY) ?? undefined
  } catch {
    return undefined
  }
}

/** The party that this tab was in already as its page was loaded. */
export const RESUMED_INVITE = storedInvite()

/**
 * FTube's watch together: the shared library's party, its chat, following whoever leads from page to page, its queue, and the
 * videos the others suggest. A tab is in one party and comes back to it after a reload. When whoever leads leaves, the party
 * goes on under somebody else.
 */
export const createPartyStore = (rooms: RoomsLoader, storage?: StorageLike | null, social?: SocialLoader) => {
  const party = createParty({
    rooms, sessionKey: PARTY_SESSION_KEY, nameKey: PARTY_NAME_KEY,
    ...(storage === undefined ? {} : { storage }),
    ...(social ? { social } : {}),
  })
  return {
    ...party,
    chat: party.use(chatFeature()).api,
    follow: party.use(followFeature).api,
    queue: party.use(queueFeature).api,
    suggest: party.use(suggestFeature).api,
  }
}

export type PartyStore = ReturnType<typeof createPartyStore>
