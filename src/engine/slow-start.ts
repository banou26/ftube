import { onStartupMilestone } from '../perf'

// how late the app's own code runs only on a first visit over a slow line: after 3.4 to 4.1 s on 2 Mbit/s (measured 2026-12-25)
const SLOW_MS = 2_500

const LINE_SPEED_KEY = 'yt-client:line-speed'
// what a video in 720p needs at the least. A video tells of 0.5 to 1.1 Mbit/s on a line of 2, of 0.7 to 4.3 on one of 3, of 3.3
// or more on one of 5, and of 2.4 or more on a normal one (measured 2026-12-25)
const SLOW_LINE_BPS = 1_500_000

let busy = false
let slow = false

/**
 * How long the rest of the app waits for a page that never gets what it was opened for. A first video takes 50 s over 800 kbit/s
 * and 98 s over 400, and 18 and 28 s more beside the rest (measured 2026-12-26).
 */
export const giveUpMs = () => slow ? 120_000 : 30_000

/** Remembers the bits a second that the line brought for a video, for the next one and for later visits. */
export const noteLineSpeed = (bitsPerSecond: number) => {
  try {
    localStorage.setItem(LINE_SPEED_KEY, String(Math.round(bitsPerSecond)))
  } catch {}
}

/** Whether the line brought the last video too slowly for 720p. */
export const lineWasSlow = () => {
  try {
    const kept = localStorage.getItem(LINE_SPEED_KEY)
    return kept !== null && Number(kept) < SLOW_LINE_BPS
  } catch {
    return false
  }
}

/**
 * Says when the app's own code began to run, in ms since the navigation. A later visit has it at once, on a slow line too, so
 * there the last video tells: on 2 Mbit/s the first one of the visit then plays 1.3 s sooner (measured 2026-12-25).
 */
export const noteStart = (startedAt: number) => {
  slow = startedAt > SLOW_MS || lineWasSlow()
  busy = slow
  if (!busy) return
  document.documentElement.dataset.line = 'busy'
  onStartupMilestone('first-frame', freeLine)
  // not from the start on, since a video can be pressed after any time in a list
  onStartupMilestone('player-attached', () => setTimeout(freeLine, giveUpMs()))
}

/** What the page was opened for is there, or never comes. */
export const freeLine = () => {
  busy = false
  delete document.documentElement.dataset.line
}

/**
 * Whether what the page was opened for is still on its way over a slow line. YouTube's check waits for it: it takes 1.8 MB
 * with the page it runs in, and a video needs it only after its first minute. So do the pictures on a video's page, by its
 * styles (`data-line`): they are 450 KB, and without them the video plays 2 s sooner on 2 Mbit/s (measured 2026-12-25).
 */
export const lineIsBusy = () => busy

/** Whether the page started over a slow line, however long ago. */
export const startedSlowly = () => slow
