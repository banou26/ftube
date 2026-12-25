import type { QueueState } from '../player/queue'

import { defineFeature } from '@banou/watch-together'

import { addTo } from './follow'
import { paced } from './pacing'
import { decodeVideo, encodeVideo } from './video'

/** What plays next: the videos, and the place of the first one still to come. */
export type PartyQueue = Pick<QueueState, 'items' | 'resumeIndex'>

/** As many as fit a room's message, however long their names are. */
const MOST = 250
const TELL_EVERY_MS = 500
/** How long whoever leads takes the queue from the others, after it asked them for it. */
const ANSWERED_WITHIN_MS = 3_000

const decode = ({ items, next }: Record<string, unknown>): PartyQueue | undefined => {
  if (!Array.isArray(items) || typeof next !== 'number') return undefined
  return { items: items.slice(0, MOST).flatMap(one => decodeVideo(one) ?? []), resumeIndex: next }
}

/**
 * The queue, which belongs to the party: whoever leads tells what is in it, and every other tab has the same, so that the next
 * one to lead goes on with it. What such a tab had lined up itself comes back once the party is over.
 */
export const queueFeature = defineFeature('queue', ({ party, send, onMessage, onLeaderChange, onEnd }) => {
  // two tabs of whoever leads are one member to the room, and tell each other
  const tab = Math.random()
  let here: PartyQueue = { items: [], resumeIndex: 0 }
  // whether this tab knows the party's, which one opened anew does not
  let known = false
  // the party's as another tab told it, until this one changes it
  let told: PartyQueue | undefined
  let own: PartyQueue | undefined
  let askedAt = 0
  const listeners = new Set<(queue: PartyQueue) => void>()
  const take = (queue: PartyQueue) => { for (const listener of listeners) listener(queue) }

  const tell = paced(() => {
    const queue = party.isLeader() ? here : told
    if (queue) send({ tab, items: queue.items.slice(0, MOST).map(encodeVideo), next: queue.resumeIndex })
  }, TELL_EVERY_MS)

  onLeaderChange(() => {
    const leads = party.isLeader()
    if (leads) told = undefined
    if (leads && known) return tell()
    // the others can tell whoever leads as well what was in it before
    askedAt = Date.now()
    send({ tab })
  })
  onMessage((payload, { from }) => {
    const said = (payload ?? {}) as Record<string, unknown>
    if (said.tab === tab) return
    const leads = party.isLeader()
    const byLeader = from === party.leaderId()
    if (!said.items) {
      if (leads || byLeader) tell()
      return
    }
    const asked = leads && !known && Date.now() - askedAt < ANSWERED_WITHIN_MS
    const queue = byLeader || asked ? decode(said) : undefined
    if (!queue) return
    if (byLeader) {
      own ??= here
      told = queue
    }
    known = true
    take(queue)
  })
  onEnd(() => {
    const before = told && own
    told = own = undefined
    if (before) take(before)
    known = false
  })

  return {
    /** What is in this tab's queue now, told while it leads. While somebody else does, it is the party's and stays so. */
    set: (queue: PartyQueue) => {
      here = queue
      if (queue.items === told?.items) return
      if (party.isLeader()) {
        told = undefined
        known = true
        tell()
      } else if (told) take(told)
    },
    /** Told of what has to be in this tab's queue from now on. */
    onTake: (listener: (queue: PartyQueue) => void) => addTo(listeners, listener),
  }
})
