import { startPlatform } from '../engine/platform'
import { loadPartyRooms } from './rooms-bridge'
import { createPartyStore } from './store'

export type { PartyEndReason, PartyMember, PartyState } from '@banou/watch-together'
export type { ChatLine } from '@banou/watch-together/chat'
export type { PartyStore } from './store'
export type { Suggestion, Verdict } from './suggest'
export type { Person } from '../social'

export { DEFAULT_PARTY_PATH as PARTY_PATH, inviteFromHash, partyLink } from '@banou/watch-together/invite'

// Imported lazily after startPlatform() mounts the single broker frame, for the same reason src/groups/sync-live.ts
// does: `@fkn/lib` and `@banou/social`, which pulls it in, adopt that frame as they load.
export const party = createPartyStore(loadPartyRooms, undefined, async () => {
  await startPlatform()
  return (await import('../social')).social
})
