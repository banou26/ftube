/* Marking is deliberately one-shot per name: a playback restart would otherwise overwrite
   the startup timings, and the number this is here to protect is the FIRST one. */

const marked = new Set<string>()
const listeners = new Map<Milestone, Set<() => void>>()

/** Every startup milestone worth a budget, in the order they can happen. */
export type Milestone =
  /** The engine frame answers, so the app can query YouTube at all. */
  | 'engine-ready'
  /** The page has its code and every answer it asked for (`awaitAnswer`). */
  | 'answered'
  /** Home has its cards, an error, or where YouTube has nothing for it the answers of Explore's rows. */
  | 'feed-ready'
  /** Shaka is attached to the media element and owns the stream. */
  | 'player-attached'
  /** The media element has actually advanced: the first frame a viewer sees. */
  | 'first-frame'

export const markStartup = (milestone: Milestone) => {
  if (marked.has(milestone)) return
  marked.add(milestone)
  try {
    performance.mark(`yt:${milestone}`)
  } catch {
  }
  const waiting = listeners.get(milestone)
  if (!waiting) return
  listeners.delete(milestone)
  for (const listener of waiting) {
    try {
      listener()
    } catch {
    }
  }
}

// an answer often lets the page ask for more, as a search does once it knows who is signed in
const SETTLED_MS = 500
let awaited = 0
let settling: ReturnType<typeof setTimeout> | undefined

/** Says that the page waits for something it was opened for, until the function this returns is called. */
export const awaitAnswer = () => {
  awaited += 1
  clearTimeout(settling)
  return () => {
    awaited -= 1
    if (!awaited) settling = setTimeout(() => markStartup('answered'), SETTLED_MS)
  }
}

/** Runs `listener` once `milestone` is reached (or immediately if it already fired). */
export const onStartupMilestone = (milestone: Milestone, listener: () => void): (() => void) => {
  if (marked.has(milestone)) {
    listener()
    return () => {}
  }
  const waiting = listeners.get(milestone) ?? new Set()
  waiting.add(listener)
  listeners.set(milestone, waiting)
  return () => {
    waiting.delete(listener)
  }
}

/**
 * When a milestone happened, in ms since navigation, or undefined if it has
 * not. Reading through `performance` rather than a local map so a test or a
 * console can ask the same question the same way.
 */
export const startupTiming = (milestone: Milestone) => {
  try {
    return performance.getEntriesByName(`yt:${milestone}`, 'mark')[0]?.startTime
  } catch {
    return undefined
  }
}
