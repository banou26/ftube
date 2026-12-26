import { createMediaElementSource } from '@banou/ponyfill/web-audio'

import { keepForOneVideo } from './video-pool'

/** How many times louder than it is a video can play. */
export const LOUDEST = 2

let context: AudioContext | undefined
const louder = new WeakMap<object, { times: number, gain: GainNode, off: AbortController }>()

/** How many times louder than it is `video` plays: 1 unless a person asked for more. */
export const timesLouder = (video: object) => louder.get(video)?.times ?? 1

const start = (video: HTMLMediaElement) => {
  const sound = context ??= new AudioContext()
  const gain = sound.createGain(), off = new AbortController()
  createMediaElementSource(sound, video).connect(gain).connect(sound.destination)
  keepForOneVideo(video)
  // it keeps the computer awake for as long as it runs
  video.addEventListener('pause', () => void sound.suspend(), { signal: off.signal })
  video.addEventListener('play', () => void sound.resume(), { signal: off.signal })
  void sound.resume()
  return { times: 1, gain, off }
}

/**
 * Plays `video` up to `LOUDEST` times louder than it is, for a person who is using the page: a browser may keep the
 * sound back from any other. Safari cannot, and stays at 1.
 */
export const playLouder = (video: object, times: number) => {
  if (times === timesLouder(video)) return
  const media = video as HTMLMediaElement
  let playing = louder.get(video)
  try {
    playing ??= start(media)
  } catch {
    void context?.suspend()
    return
  }
  playing.times = times
  playing.gain.gain.value = times
  louder.set(video, playing)
  // the element itself stays at 100%
  media.dispatchEvent(new Event('volumechange'))
}

/** For a video that closes. */
export const endLouder = (video: object) => {
  const playing = louder.get(video)
  if (!playing) return
  playing.off.abort()
  playing.gain.disconnect()
  void context?.suspend()
  louder.delete(video)
}
