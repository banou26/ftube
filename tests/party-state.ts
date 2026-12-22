import type { PartyState } from '@banou/watch-together'

/** The state of a party with `people` in it, whose first one opened the room and leads. */
export const partyOf = (self: string, people: readonly string[], invite: string): PartyState => {
  const owner = people[0]!
  return {
    status: 'active', invite, roomId: 'room-1', self, owner, leader: owner, leaderSeq: 0,
    isOwner: self === owner, isLeader: self === owner, members: people,
  }
}
