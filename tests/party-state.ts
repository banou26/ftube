import type { PartyState } from '@banou/watch-together'

// The room name has the same length and alphabet as one made by rooms.create().
export const ROOM_NAME = '1b4e28ba2fa111d2883f0016'
export const SHORT_INVITE = `${'A'.repeat(43)}.${ROOM_NAME}`

/** The state of a party with `people` in it, whose first one opened the room and leads unless told otherwise. */
export const partyOf = (self: string, people: readonly string[], invite: string, leader = people[0]!): PartyState => {
  const owner = people[0]!
  return {
    status: 'active', invite, roomId: ROOM_NAME, self, owner, leader, leaderSeq: 0,
    isOwner: self === owner, isLeader: self === leader, members: people,
  }
}
