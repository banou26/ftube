import { linkMedia } from '@banou/watch-together/playback'
import { useEffect, useRef } from 'preact/hooks'

import { party } from '../party'
import { keepUp } from '../party/keep-up'
import { patient } from '../party/pacing'
import { useParty } from '../party/use-party'
import { playerHost } from '../player/session'
import { showToast } from './ui/toast'

/** How long the leader's video buffers before the others wait with it. */
const HOLD_MS = 1_000

/** The party in which a guest was told that the host plays and pauses. */
let told: string | undefined

/** Says once in a party why the press of a guest to play or pause this video is undone. */
export const tellGuest = (videoId: string, plays: boolean) => {
  const invite = party.invite()
  // nobody reads it in a tab in the background
  if (party.follow.player(videoId)?.paused !== plays || invite === told || playerHost().ownerDocument.hidden) return
  told = invite
  showToast('The host controls playback', {
    label: 'Stop following',
    onAction: () => { if (party.invite() === invite) party.follow.set(false) },
  })
}

/**
 * Keeps `<video>` with the party: play, pause, position and speed. Whoever leads tells from the undocked watch page only.
 * The others stay with it on the watch page and in the docked miniplayer, and get their own speed back afterwards.
 */
export const PartyPlayback = ({ video, videoId, isLive, docked, onUserPause }: { video: HTMLVideoElement, videoId: string, isLive: boolean, docked: boolean, onUserPause?: () => void }) => {
  const state = useParty()
  const tells = state.status === 'active' && state.isLeader && !isLive && !docked
  const follows = state.status === 'active' && !state.isLeader && !isLive
  const paused = useRef(onUserPause)
  paused.current = onUserPause

  useEffect(() => {
    if (!tells) return
    const { follow } = party
    const link = linkMedia(video)
    const tell = patient(video, state => follow.setPlayer(videoId, state), HOLD_MS)
    link.onReport(tell)
    const off = follow.onPlace(place => link.follow(place, true))
    return () => {
      off()
      tell.stop()
      link.dispose()
      follow.setPlayer(videoId)
    }
  }, [tells, video, videoId])

  useEffect(
    () => follows ? keepUp(video, videoId, party.follow, () => paused.current?.()) : undefined,
    [follows, video, videoId],
  )

  return null
}

export default PartyPlayback
