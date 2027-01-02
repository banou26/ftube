import type { Track } from '@banou/magni'

import { waitForBroker } from '../engine/platform'
import { keepForOneVideo } from './video-pool'

const MAGNI = 'https:magni.fkn.app'

export type SongAnswer = Pick<Track, 'title' | 'artist' | 'url'> | 'none' | 'silent' | 'paused' | 'failed' | 'cancelled'

/**
 * Whether the page can listen to its own video. Safari cannot, and older Firefox has only `mozCaptureStream`, which
 * takes the sound away from the speakers for good. Keep this check here to load Magni only on a press.
 */
export const canListen = () =>
  typeof HTMLMediaElement === 'function' && 'captureStream' in HTMLMediaElement.prototype && typeof MediaRecorder === 'function'

// A pause or replay can come and go before either download finishes. Only Magni watches playback once capture starts.
const loadMagni = async (video: HTMLVideoElement, signal: AbortSignal) => {
  const startup = new AbortController()
  const stopped = Promise.withResolvers<undefined>()
  const stop = () => {
    startup.abort()
    stopped.resolve(undefined)
  }
  const options = { signal: startup.signal }
  signal.addEventListener('abort', stop, options)
  for (const event of ['pause', 'ended', 'emptied']) video.addEventListener(event, stop, options)
  try {
    // The broker first, since FKN's library adopts it as it loads.
    await Promise.race([waitForBroker(), stopped.promise])
    if (startup.signal.aborted) return
    const client = await Promise.race([import('@banou/magni'), stopped.promise])
    if (!startup.signal.aborted) return client?.identify
  } finally {
    stop()
  }
}

/** Magni samples the playing video for up to eight seconds and sends Shazam a fingerprint. */
export const identifySong = async (
  video: HTMLVideoElement, signal: AbortSignal, onPhase: (phase: 'listening' | 'searching') => void,
): Promise<SongAnswer> => {
  if (signal.aborted) return 'cancelled'
  if (video.paused || video.ended) return 'paused'
  try {
    const identify = await loadMagni(video, signal)
    if (signal.aborted) return 'cancelled'
    if (video.paused || video.ended) return 'paused'
    if (!identify) return 'cancelled'
    keepForOneVideo(video)
    const result = await identify(video, { uri: MAGNI, signal, onPhase })
    if (result.status === 'match') return result.track
    if (result.status === 'no-match') return 'none'
    if (result.status === 'cancelled') return 'cancelled'
    return ['no-audio', 'sparse', 'too-short'].includes(result.reason) ? 'silent' : 'failed'
  } catch {
    return signal.aborted ? 'cancelled' : 'failed'
  }
}
