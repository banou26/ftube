import type { PlaybackState } from '@banou/watch-together/playback'
import type { PartyStore } from './store'

import { advance, linkMedia } from '@banou/watch-together/playback'

import { waitsForPreview } from '../player/audio-coordinator'
import { getPlayerSession } from '../player/session'
import { paced, patient } from './pacing'

/** How long the leader's video buffers before the others wait with it. */
const HOLD_MS = 1_000
/** How often a guest's own moves are undone at most. */
const OWN_MOVES_MS = 1_000
/** A gap past this is jumped, since a video that had to load for 2 s would need most of a minute to close it by speed. */
const JUMP_PAST_S = 1.5

/** Whether this tab's video is elsewhere for now: a card's preview has the sound, or a clip is cut out of it. */
const isAway = (video: HTMLVideoElement) => waitsForPreview(video) || Boolean(getPlayerSession().clipSuspended)

const isLoaded = ({ buffered }: HTMLVideoElement, time: number) =>
  Array.from({ length: buffered.length }, (_, index) => buffered.start(index) <= time && time < buffered.end(index)).includes(true)

/** Tells the others where the leader's `<video>` is, and brings it to where they are when they went on without it. */
export const lead = (video: HTMLVideoElement, videoId: string, follow: Pick<PartyStore['follow'], 'onPlace' | 'setPlayer'>) => {
  const link = linkMedia(video)
  let told: PlaybackState | undefined
  let wasAway = false
  const tell = patient(video, (state) => {
    const away = isAway(video)
    // the others play on meanwhile
    if (wasAway && !away && told) link.follow(advance(told, told.at, Date.now()), true)
    else if (!away) follow.setPlayer(videoId, told = state)
    wasAway = away
  }, HOLD_MS)
  link.onReport(tell)
  const off = follow.onPlace(place => link.follow(place, true))
  return () => {
    off()
    tell.stop()
    link.dispose()
    follow.setPlayer(videoId)
  }
}

/**
 * Keeps a guest's `<video>` where the leader's player is, while there is one to follow, and gives it its own speed back
 * afterwards. `paused` is told each time the party pauses it. One that `waitsForPress` is moved along until its viewer starts it.
 */
export const keepUp = (
  video: HTMLVideoElement,
  videoId: string,
  follow: Pick<PartyStore['follow'], 'player' | 'onPlayer' | 'setPlayer'>,
  paused: () => void,
  waitsForPress = () => false,
) => {
  const link = linkMedia(video, { tuning: { catchUpLimitS: JUMP_PAST_S } })
  let led = false
  let landing = true
  const letGo = () => {
    if (led) video.playbackRate = video.defaultPlaybackRate
    led = false
  }
  const go = (exact = false) => {
    const there = follow.player(videoId)
    if (!there) return letGo()
    led = true
    if (isAway(video)) return
    // The leader's video is over. A pause just before the end would leave this one without its end screen, so it goes there as it plays.
    if (there.paused && !video.paused && there.time > video.duration - 0.1) {
      video.currentTime = video.duration
      return
    }
    // a start or a jump is behind by the time that it took to load, which one more jump closes at no cost where that is loaded
    const lands = landing && !video.seeking && isLoaded(video, there.time)
    // a start that the browser refuses is tried again without sound, and a press right then would leave the video without it
    const waits = video.paused && waitsForPress()
    const { pause, seek } = link.follow(waits ? { ...there, paused: true } : there, exact || lands)
    landing = !lands && (landing || seek !== undefined)
    if (pause) paused()
  }
  // a clip or a repeat of the viewer's own moves the video again after each correction
  const own = paced(() => go(), OWN_MOVES_MS)
  const off = follow.onPlayer(go)
  link.onReport((state) => {
    follow.setPlayer(videoId, state)
    own()
  })
  video.addEventListener('playing', own)
  return () => {
    off()
    own.stop()
    video.removeEventListener('playing', own)
    link.dispose()
    follow.setPlayer(videoId)
    letGo()
  }
}
