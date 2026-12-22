import type { RoomsLoader, SocialLoader, StorageLike } from '@banou/watch-together'

import { createParty } from '@banou/watch-together'
import { chatFeature } from '@banou/watch-together/chat'

import { followFeature } from './follow'

export const PARTY_SESSION_KEY = 'yt-client:party-invite'
export const PARTY_NAME_KEY = 'yt-client:party-name'

/**
 * FTube's watch together: the shared library's party, its chat, and following whoever leads from page to page. A tab is in
 * one party, comes back to it after a reload, and the party ends for everybody when its host leaves.
 */
export const createPartyStore = (rooms: RoomsLoader, storage?: StorageLike | null, social?: SocialLoader) => {
  const party = createParty({
    rooms, sessionKey: PARTY_SESSION_KEY, nameKey: PARTY_NAME_KEY, onOwnerLeave: 'end',
    ...(storage === undefined ? {} : { storage }),
    ...(social ? { social } : {}),
  })
  return { ...party, chat: party.use(chatFeature()).api, follow: party.use(followFeature).api }
}

export type PartyStore = ReturnType<typeof createPartyStore>
