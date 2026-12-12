import { startPlatform } from '../engine/platform'
import { createPartyStore } from './store'

export type {
  PartyChatLine,
  PartyEndReason,
  PartyMessageMeta,
  PartyRole,
  PartyRosterMember,
  PartyState,
  PartyStore,
  SocialPresenceApi,
} from './store'
export type { Person } from '../social'
export type { PartyMessage, PlaybackState } from './protocol'

export { inviteFromHash, PARTY_PATH, partyLink } from './invite'

// Imported lazily after startPlatform() mounts the single broker frame, for the same reason src/groups/sync-live.ts
// does: `@fkn/lib` and `@banou/social`, which pulls it in, adopt that frame as they load.
export const party = createPartyStore(async () => {
  await startPlatform()
  return import('@fkn/lib/rooms')
}, undefined, async () => {
  await startPlatform()
  const { social } = await import('../social')
  return social
})
