import type { PartyMember, PartyStore } from '../party'

import { party } from '../party'
import { showToast } from './ui/toast'

/** Hands the lead to `member`, or back to whoever opened the room. Drawn only for those who may. */
export const PartyHostButton = ({ store = party, member, name, className }: {
  store?: PartyStore
  member: PartyMember
  name: string
  className?: string
}) => {
  const state = store.getState()
  if (state.status !== 'active' || member.leader || !(state.isLeader || state.isOwner)) return null
  const change = async () => {
    try {
      await (member.self ? store.reclaimLeader() : store.transferLeader(member.id))
    } catch {
      showToast('Could not change the host')
    }
  }
  return (
    <button type='button' className={className} aria-label={member.self ? undefined : `Make host: ${name}`} onClick={() => void change()}>
      {member.self ? 'Host again' : 'Make host'}
    </button>
  )
}
