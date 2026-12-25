// how long a line that gave no answer counts as one that has just been gone. After 90 s without it Chromium goes on for another 17
// to 55 s with the connections that fell silent, FTube's own among them (measured 2026-12-25)
const JUST_GONE_MS = 30_000

let heardAt = -Infinity
let goneAt = -Infinity

/** Tells that something came over the line just now. */
export const noteLine = () => {
  heardAt = Date.now()
}

/** Whether the line gave no answer a moment ago, be it back since or not. */
export const lineWasGone = () => Date.now() - goneAt < JUST_GONE_MS

/** The same, and nothing came over it since. */
export const lineIsGone = () => lineWasGone() && heardAt < goneAt

/**
 * Whether something comes over the line: FTube's own address answers within `patienceMs`, with whatever. A line can go silent
 * without failing anything, and then no request ever ends.
 */
export const lineAnswers = async (patienceMs = 10_000) => {
  const askedAt = Date.now()
  if (askedAt - heardAt < 1_000) return true
  const answered = navigator.onLine !== false
    // The service worker answers no HEAD. Without credentials it has a connection of its own in Chromium, which nothing else that
    // loads holds up: the longest answer over 400 kbit/s took 8 s there, and 58 s with them (measured 2026-12-25).
    && await fetch('/', { method: 'HEAD', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(patienceMs) }).then(() => true, () => false)
  if (answered) noteLine()
  // over a slow line the answer waits behind what comes for a video
  if (heardAt >= askedAt) return true
  goneAt = Date.now()
  return false
}

/** Whether the line is why something failed or got no answer just now, which then says nothing of anything else. */
export const lineIsToBlame = async () => lineWasGone() || !await lineAnswers()
