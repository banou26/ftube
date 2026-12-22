import { linkMedia } from '@banou/watch-together/playback'
import { useEffect, useRef } from 'preact/hooks'

import { party } from '../party'
import { paced, patient } from '../party/pacing'
import { useParty } from '../party/use-party'

/** How often a guest's own moves are undone at most. */
const OWN_MOVES_MS = 1_000
/** How long the leader's video buffers before the others wait with it. */
const HOLD_MS = 1_000

/**
 * Keeps `<video>` with the party: play, pause, position and speed. Whoever leads tells from the undocked watch page only.
 * The others stay with it on the watch page and in the docked miniplayer.
 */
export const PartyPlayback = ({ video, videoId, isLive, docked, onUserPause }: { video: HTMLVideoElement, videoId: string, isLive: boolean, docked: boolean, onUserPause?: () => void }) => {
  const state = useParty()
  const tells = state.status === 'active' && state.isLeader && !isLive && !docked
  const follows = state.status === 'active' && !state.isLeader && !isLive
  const paused = useRef(onUserPause)
  paused.current = onUserPause

  useEffect(() => {
    if (!tells && !follows) return
    const { follow } = party
    const link = linkMedia(video)
    const keepUp = (exact = false) => {
      const there = follow.following() ? follow.player(videoId) : undefined
      if (there && link.follow(there, exact).pause) paused.current?.()
    }
    // a clip or a repeat of the viewer's own moves the video again after each correction
    const own = paced(() => keepUp(), OWN_MOVES_MS)
    const tell = patient(video, follow.setPlayer, HOLD_MS)
    const stops = follows ? [follow.onPlayer(keepUp), link.onReport(own), own.stop] : [link.onReport(tell), tell.stop]
    return () => {
      for (const stop of stops) stop()
      link.dispose()
      if (tells) follow.setPlayer(undefined)
    }
  }, [tells, follows, video, videoId])

  return null
}

export default PartyPlayback
