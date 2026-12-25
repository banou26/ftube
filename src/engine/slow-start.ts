import { onStartupMilestone } from '../perf'

// how late the app's own code runs only on a first visit over a slow line: after 3.4 to 4.1 s on 2 Mbit/s (measured 2026-12-25)
const SLOW_MS = 2_500

/** How long the rest of the app waits for a page that never gets what it was opened for. */
export const GIVE_UP_MS = 30_000

let busy = false

/** Says when the app's own code began to run, in ms since the navigation. */
export const noteStart = (startedAt: number) => {
  busy = startedAt > SLOW_MS
  if (!busy) return
  document.documentElement.dataset.line = 'busy'
  onStartupMilestone('first-frame', freeLine)
  setTimeout(freeLine, GIVE_UP_MS)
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
