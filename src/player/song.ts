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

/** Magni samples the playing video for up to eight seconds and sends Shazam a fingerprint. */
export const identifySong = async (
  video: HTMLVideoElement, signal: AbortSignal, onPhase: (phase: 'listening' | 'searching') => void,
): Promise<SongAnswer> => {
  if (signal.aborted) return 'cancelled'
  if (video.paused || video.ended) return 'paused'
  try {
    // The broker first, since FKN's library adopts it as it loads.
    await waitForBroker()
    if (signal.aborted) return 'cancelled'
    const { identify } = await import('@banou/magni')
    if (signal.aborted) return 'cancelled'
    if (video.paused || video.ended) return 'paused'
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
