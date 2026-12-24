import { onStartupMilestone } from '../perf'

// how late the app's own code runs only on a first visit over a slow line: after 3.4 to 4.1 s on 2 Mbit/s (measured 2026-12-25)
const SLOW_MS = 2_500

let busy = false

/** Says when the app's own code began to run, in ms since the navigation. */
export const noteStart = (startedAt: number) => {
  busy = startedAt > SLOW_MS
  if (busy) onStartupMilestone('first-frame', freeLine)
}

/** What the page was opened for is there. */
export const freeLine = () => { busy = false }

/**
 * Whether what the page was opened for is still on its way over a slow line. YouTube's check waits for it: it takes 1.8 MB
 * with the page it runs in, and a video needs it only after its first minute.
 */
export const lineIsBusy = () => busy
