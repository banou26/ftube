import type { PartyStore } from './store'

import { linkMedia } from '@banou/watch-together/playback'

import { waitsForPreview } from '../player/audio-coordinator'
import { paced } from './pacing'

/** How often a guest's own moves are undone at most. */
const OWN_MOVES_MS = 1_000
/** A gap past this is jumped, since a video that had to load for 2 s would need most of a minute to close it by speed. */
const JUMP_PAST_S = 1.5

/**
 * Keeps a guest's `<video>` where the leader's player is, while there is one to follow, and gives it its own speed back
 * afterwards. `paused` is told each time the party pauses it.
 */
export const keepUp = (video: HTMLVideoElement, videoId: string, follow: Pick<PartyStore['follow'], 'player' | 'onPlayer' | 'setPlayer'>, paused: () => void) => {
  const link = linkMedia(video, { tuning: { catchUpLimitS: JUMP_PAST_S } })
  let led = false
  const letGo = () => {
    if (led) video.playbackRate = video.defaultPlaybackRate
    led = false
  }
  const go = (exact = false) => {
    const there = follow.player(videoId)
    if (!there) return letGo()
    led = true
    if (waitsForPreview(video)) return
    // The leader's video is over. A pause just before the end would leave this one without its end screen, so it goes there as it plays.
    if (there.paused && !video.paused && there.time > video.duration - 0.1) {
      video.currentTime = video.duration
      return
    }
    if (link.follow(there, exact).pause) paused()
  }
  // a clip or a repeat of the viewer's own moves the video again after each correction
  const own = paced(() => go(), OWN_MOVES_MS)
  const off = follow.onPlayer(go)
  link.onReport((state) => {
    follow.setPlayer(videoId, state)
    own()
  })
  return () => {
    off()
    own.stop()
    link.dispose()
    follow.setPlayer(videoId)
    letGo()
  }
}
