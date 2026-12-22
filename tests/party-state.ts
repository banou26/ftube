import type { PartyState } from '@banou/watch-together'

/** The state of a party with `people` in it, whose first one opened the room and leads unless told otherwise. */
export const partyOf = (self: string, people: readonly string[], invite: string, leader = people[0]!): PartyState => {
  const owner = people[0]!
  return {
    status: 'active', invite, roomId: 'room-1', self, owner, leader, leaderSeq: 0,
    isOwner: self === owner, isLeader: self === leader, members: people,
  }
}
