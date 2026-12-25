import type { PlaybackRefusal } from '../frame/protocol'

import { startEngine } from '../engine/client'
import { isComing } from '../frame/protocol'

const LEAST_WAIT_MS = 15_000
const MOST_WAIT_MS = 5 * 60_000

// a twentieth of the time that is left, so that "Live in 59 minutes" is never far off
const waitFor = ({ startsAt = 0, pollMs = 0 }: PlaybackRefusal) =>
  Math.max(LEAST_WAIT_MS, pollMs, Math.min(MOST_WAIT_MS, (startsAt - Date.now()) / 20))

/**
 * Asks why YouTube does not play a video, and again for as long as it is a stream or premiere that has not begun.
 * `onAnswer` gets every answer, undefined for a video that plays. With `known`, what YouTube said already, the first
 * question waits its turn too. A question that fails, or whose answer another try can change, changes nothing.
 * Returns what stops it.
 */
export const followRefusal = (
  videoId: string,
  onAnswer: (refusal: PlaybackRefusal | undefined) => void,
  known?: PlaybackRefusal,
) => {
  let last = known
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const ask = async () => {
    try {
      const refusal = await (await startEngine()).askRefusal(videoId)
      if (stopped) return
      if (!refusal || refusal.final || isComing(refusal)) {
        last = refusal
        onAnswer(refusal)
      }
    } catch {}
    askLater()
  }
  const askLater = () => {
    if (!stopped && last && isComing(last)) timer = setTimeout(ask, waitFor(last))
  }
  if (known) askLater()
  else void ask()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
