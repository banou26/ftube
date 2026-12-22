import type { QueueEntry } from '../player/queue'

import { defineFeature } from '@banou/watch-together'

import { addTo } from './follow'

/** A video that `from`, a member of the party, would like to watch next, and said so at `at`. */
export type Suggestion = QueueEntry & { from: string, at: number }

/** What whoever leads did with a suggestion. */
export type Verdict = 'played' | 'queued' | 'declined'

const MOST_EACH = 10
const TITLE_CHARS = 200
const REPEAT_AFTER_MS = 500
/** What a tab hears this soon after it came in was suggested before, which is no news. */
const CATCH_UP_MS = 3_000

const keyOf = ({ from, id, at }: Suggestion) => `${from} ${id} ${at}`

const decode = (raw: unknown, from: string): Suggestion | undefined => {
  const { id, title, durationSeconds, at } = (raw ?? {}) as Record<string, unknown>
  if (typeof id !== 'string' || !/^[\w-]{11}$/.test(id) || typeof title !== 'string' || !title.trim()) return undefined
  if (typeof at !== 'number') return undefined
  return {
    id,
    title: title.slice(0, TITLE_CHARS),
    // never an address of the member's choice, which every browser in the party would open
    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    ...(typeof durationSeconds === 'number' && durationSeconds > 0 ? { durationSeconds } : {}),
    from,
    at,
  }
}

/**
 * The videos members would like next. Every tab keeps the list, so that it is there for whoever leads next. Each member
 * says all of its own again when somebody comes in or comes back, who then takes nothing else for the list.
 */
export const suggestFeature = defineFeature('suggest', ({ party, send, onMessage, onActive, onLeaderChange, onMemberLeave, onEnd }) => {
  // two members can suggest one video at once, and both hear what became of it
  let all: readonly Suggestion[] = []
  // each video once, the oldest first
  let list: readonly Suggestion[] = []
  // each one heard of, and what became of it, for a member that was away then and says it again
  const heard = new Map<string, Verdict | undefined>()
  let cameIn = 0
  let repeating: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()
  const askedListeners = new Set<(suggestion: Suggestion) => void>()
  const settledListeners = new Set<(suggestion: Suggestion, verdict: Verdict) => void>()
  const set = (next: readonly Suggestion[]) => {
    all = next
    list = [...next].sort((a, b) => a.at - b.at).filter(({ id }, index, sorted) => sorted.findIndex(one => one.id === id) === index)
    for (const listener of listeners) listener()
  }
  const by = (member: string | undefined) => all.filter(({ from }) => from === member)
  const drop = (member: string) => set(all.filter(({ from }) => from !== member))
  const say = (own: readonly Suggestion[]) =>
    send({ own: own.map(({ id, title, durationSeconds, at }) => ({ id, title, durationSeconds, at })) })
  // one round reaches everybody who asked meanwhile
  const repeat = () => {
    repeating ??= setTimeout(() => {
      repeating = undefined
      const own = by(party.selfId())
      if (own.length) say(own)
    }, REPEAT_AFTER_MS)
  }

  onMessage((payload, { from, self }) => {
    const { own } = (payload ?? {}) as { own?: unknown }
    if (!Array.isArray(own)) return
    const told = own.flatMap(one => decode(one, from) ?? [])
    const settled = told.map(keyOf).filter(key => heard.get(key))
    if (settled.length && party.isLeader()) send({ settled: Object.fromEntries(settled.map(key => [key, heard.get(key)])) })
    const known = new Set([...settled, ...by(from).map(keyOf)])
    const fresh = told.filter(one => !known.has(keyOf(one))).slice(0, MOST_EACH - by(from).length)
    if (!fresh.length) return
    const news = self || Date.now() - cameIn < CATCH_UP_MS
      ? []
      : fresh.filter(one => !heard.has(keyOf(one)) && !list.some(({ id }) => id === one.id))
    for (const one of fresh) heard.set(keyOf(one), undefined)
    set([...all, ...fresh])
    for (const one of news) for (const listener of askedListeners) listener(one)
  })
  onMessage((payload) => {
    const { settled } = (payload ?? {}) as { settled?: unknown }
    if (!settled || typeof settled !== 'object') return
    for (const [key, said] of Object.entries(settled)) heard.set(key, said === 'played' || said === 'queued' ? said : 'declined')
    const gone = all.filter(one => heard.get(keyOf(one)))
    if (!gone.length) return
    set(all.filter(one => !gone.includes(one)))
    for (const one of gone) for (const listener of settledListeners) listener(one, heard.get(keyOf(one))!)
  }, { leaderOnly: true })

  onActive(() => { cameIn = Date.now() })
  // it missed what was said while it was away, or what a leader said that it did not know as one yet
  onLeaderChange(({ reason }) => {
    if (reason !== 'init' && reason !== 'sync') return
    set(by(party.selfId()))
    send(null)
  })
  onMessage((payload, { from, self }) => {
    if (payload !== null) return
    if (!self) drop(from)
    repeat()
  })
  onMemberLeave(drop)
  onEnd(() => set([]))

  return {
    list: () => list,
    /** Suggests a video to whoever leads, unless it is on the list already or this member's part of it is full. */
    ask: (video: QueueEntry): 'asked' | 'known' | 'full' | 'failed' => {
      const from = party.selfId()
      const own = by(from)
      if (list.some(({ id }) => id === video.id)) return 'known'
      if (own.length >= MOST_EACH) return 'full'
      if (!from) return 'failed'
      const suggestion = { ...video, from, at: Date.now() }
      if (!say([...own, suggestion])) return 'failed'
      // on this list at once, so that it is said again if nobody hears it now
      heard.set(keyOf(suggestion), undefined)
      set([...all, suggestion])
      return 'asked'
    },
    /** Takes a video off everybody's list, as whoever leads. */
    settle: (id: string, verdict: Verdict) =>
      send({ settled: Object.fromEntries(all.filter(one => one.id === id).map(one => [keyOf(one), verdict])) }),
    /** Told when the list changed. */
    subscribe: (listener: () => void) => addTo(listeners, listener),
    /** Told of a new suggestion from somebody else. */
    onAsked: (listener: (suggestion: Suggestion) => void) => addTo(askedListeners, listener),
    onSettled: (listener: (suggestion: Suggestion, verdict: Verdict) => void) => addTo(settledListeners, listener),
  }
})
