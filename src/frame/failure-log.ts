import type { FrameMethod } from './protocol'

// The in-process frame rethrows the same object to the player. Each retry
// can fail independently with identical text, and other calls may interleave.
const reported = new WeakSet<Error>()
let lastLogged: unknown

/** Keep the method-qualified diagnostic when a playback failure reaches both layers. */
export const logFrameFailure = (method: FrameMethod, error: unknown) => {
  // Later segments of an already refused stream can reject with the same error.
  if (error === lastLogged) return
  lastLogged = error
  if ((method === 'openPlayback' || method === 'requestSegment') && error instanceof Error) reported.add(error)
  console.error(`yt-client: ${method} failed`, error)
}

/** Report failures that originated in the player or arrived without a frame diagnostic. */
export const logPlayerFailure = (error: unknown) => {
  if (error instanceof Error && reported.has(error)) return
  console.error(error)
}
