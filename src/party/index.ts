import { startPlatform } from '../engine/platform'
import { loadPartyRooms } from './rooms-bridge'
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

export { DEFAULT_PARTY_PATH as PARTY_PATH, inviteFromHash, partyLink } from '@banou/watch-together/invite'

// Imported lazily after startPlatform() mounts the single broker frame, for the same reason src/groups/sync-live.ts
// does: `@fkn/lib` and `@banou/social`, which pulls it in, adopt that frame as they load.
export const party = createPartyStore(loadPartyRooms, undefined, async () => {
  await startPlatform()
  const { social } = await import('../social')
  return social
})
