import type { QueueEntry } from '../player/queue'

import { defineFeature } from '@banou/watch-together'

/** A video that `from`, a member of the party, would like to watch next. */
export type Suggestion = QueueEntry & { from: string }

/** What whoever leads did with a suggestion. */
export type Verdict = 'played' | 'queued' | 'declined'

const MOST_EACH = 10
const TITLE_CHARS = 200
const REPEAT_AFTER_MS = 500

const decode = (raw: unknown): QueueEntry | undefined => {
  const { id, title, durationSeconds } = (raw ?? {}) as Record<string, unknown>
  if (typeof id !== 'string' || !/^[\w-]{11}$/.test(id) || typeof title !== 'string' || !title.trim()) return undefined
  return {
    id,
    title: title.slice(0, TITLE_CHARS),
    // never an address of the member's choice, which every browser in the party would open
    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    ...(typeof durationSeconds === 'number' && durationSeconds > 0 ? { durationSeconds } : {}),
  }
}

/** The videos members would like next. Every tab keeps the list, so that it is there for whoever leads next. */
export const suggestFeature = defineFeature('suggest', ({ party, send, onMessage, onLeaderChange, onEnd }) => {
  let list: readonly Suggestion[] = []
  // what became of those settled, for a member that was away then and says them again
  const verdicts = new Map<string, Verdict>()
  let repeating: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()
  const askedListeners = new Set<(suggestion: Suggestion) => void>()
  const settledListeners = new Set<(suggestion: Suggestion, verdict: Verdict) => void>()
  const add = <Listener>(set: Set<Listener>, listener: Listener) => {
    set.add(listener)
    return () => { set.delete(listener) }
  }
  const set = (next: readonly Suggestion[]) => {
    list = next
    for (const listener of listeners) listener()
  }
  const by = (member: string | undefined) => list.filter(({ from }) => from === member)
  const say = ({ id, title, durationSeconds }: QueueEntry, again?: true) => send({ id, title, durationSeconds, again })
  // one round reaches everybody who asked meanwhile
  const repeat = () => {
    repeating ??= setTimeout(() => {
      repeating = undefined
      for (const suggestion of by(party.selfId())) say(suggestion, true)
    }, REPEAT_AFTER_MS)
  }

  onMessage((payload, { from }) => {
    const video = decode(payload)
    if (!video) return
    const key = `${from} ${video.id}`
    const again = (payload as { again?: unknown }).again === true
    const verdict = again && verdicts.get(key)
    if (verdict) {
      if (party.isLeader()) send({ settled: video.id, verdict })
      return
    }
    verdicts.delete(key)
    if (list.some(({ id }) => id === video.id) || by(from).length >= MOST_EACH) return
    const suggestion = { ...video, from }
    set([...list, suggestion])
    if (!again) for (const listener of askedListeners) listener(suggestion)
  })
  onMessage((payload) => {
    const { settled, verdict: said } = (payload ?? {}) as Record<string, unknown>
    const suggestion = list.find(({ id }) => id === settled)
    if (!suggestion) return
    const verdict = said === 'played' || said === 'queued' ? said : 'declined'
    verdicts.set(`${suggestion.from} ${suggestion.id}`, verdict)
    set(list.filter(one => one !== suggestion))
    for (const listener of settledListeners) listener(suggestion, verdict)
  }, { leaderOnly: true })

  // a tab that comes in, or comes back, asks with `null` and says its own again, as the others do
  onLeaderChange(({ reason }) => {
    if (reason !== 'init') return
    send(null)
    repeat()
  })
  onMessage((payload) => { if (payload === null) repeat() }, { ignoreSelf: true })
  onEnd(() => {
    clearTimeout(repeating)
    repeating = undefined
    verdicts.clear()
    set([])
  })

  return {
    list: () => list,
    /** Suggests a video to whoever leads. False when it is on the list already, or when there is no room for it. */
    ask: (video: QueueEntry) => {
      const from = party.selfId()
      if (!from || list.some(({ id }) => id === video.id) || by(from).length >= MOST_EACH || !say(video)) return false
      // on this list at once, so that it is said again if nobody hears it now
      set([...list, { ...video, from }])
      return true
    },
    /** Takes a suggestion off everybody's list, as whoever leads. */
    settle: (id: string, verdict: Verdict) => send({ settled: id, verdict }),
    /** Told when the list changed. */
    subscribe: (listener: () => void) => add(listeners, listener),
    /** Told of a new suggestion from somebody else. */
    onAsked: (listener: (suggestion: Suggestion) => void) => add(askedListeners, listener),
    onSettled: (listener: (suggestion: Suggestion, verdict: Verdict) => void) => add(settledListeners, listener),
  }
})
