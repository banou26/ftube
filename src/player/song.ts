import type { Track } from '@banou/magni'

import { exitFullscreen } from '@banou/ponyfill/fullscreen'

import { waitForBroker } from '../engine/platform'
import { getFullscreenElement } from './fullscreen'
import { keepForOneVideo } from './video-pool'

const MAGNI = 'https:magni.fkn.app'

export type SongAnswer = Pick<Track, 'title' | 'artist' | 'url'> | 'none' | 'silent' | 'paused' | 'failed' | 'cancelled'

/**
 * Whether the page can listen to its own video. Safari cannot, and older Firefox has only `mozCaptureStream`, which
 * takes the sound away from the speakers for good.
 */
export const canListen = () =>
  typeof HTMLMediaElement === 'function' && 'captureStream' in HTMLMediaElement.prototype && typeof MediaRecorder === 'function'

/**
 * Names the song playing in `video`. Magni, an app on FKN, listens for eight seconds and sends Shazam a fingerprint. FKN
 * asks the person to add Magni the first time, and `cancelled` also answers a no to that.
 */
export const identifySong = async (
  video: HTMLVideoElement, signal: AbortSignal, onPhase: (phase: 'listening' | 'searching') => void,
): Promise<SongAnswer> => {
  if (video.paused) return 'paused'
  let stream: MediaStream | undefined
  const release = () => { for (const track of stream?.getTracks() ?? []) track.stop() }
  try {
    stream = (video as HTMLVideoElement & { captureStream: () => MediaStream }).captureStream()
    keepForOneVideo(video)
    for (const picture of stream.getVideoTracks()) picture.stop()
    // the broker first, since FKN's library adopts it as it loads
    await waitForBroker()
    const [{ identify }, { connect, install }] = await Promise.all([import('@banou/magni'), import('@fkn/lib/packages')])
    const result = await identify(stream, {
      uri: MAGNI,
      signal,
      onPhase,
      packages: {
        connect,
        // FKN asks on the page, which full screen would cover
        install: async (uri, options) => {
          if (getFullscreenElement()) await exitFullscreen(document)
          return install(uri, options)
        },
      },
    })
    if (result.status === 'match') return result.track
    if (result.status === 'no-match') return 'none'
    if (result.status === 'cancelled') return 'cancelled'
    return ['no-audio', 'sparse', 'too-short'].includes(result.reason) ? 'silent' : 'failed'
  } catch {
    return signal.aborted ? 'cancelled' : 'failed'
  } finally {
    release()
    // Chrome captures into the same stream again at every replay
    stream?.addEventListener('addtrack', release)
  }
}
