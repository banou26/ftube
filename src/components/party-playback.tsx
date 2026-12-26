import { useEffect, useRef } from 'preact/hooks'

import { party } from '../party'
import { keepUp, lead } from '../party/keep-up'
import { useParty } from '../party/use-party'
import { playerHost } from '../player/session'
import { showToast } from './ui/toast'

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
 * Keeps `<video>` with the party: play, pause, position and speed. Whoever leads tells, and the others stay with it, on the watch
 * page and in the miniplayer alike. They get their own speed back afterwards.
 */
export const PartyPlayback = ({ video, videoId, isLive, startsOnPress, onUserPause }: {
  video: HTMLVideoElement
  videoId: string
  isLive: boolean
  startsOnPress: boolean
  onUserPause?: () => void
}) => {
  const state = useParty()
  const tells = state.status === 'active' && state.isLeader && !isLive
  const follows = state.status === 'active' && !state.isLeader && !isLive
  const paused = useRef(onUserPause)
  paused.current = onUserPause
  const waits = useRef(startsOnPress)
  waits.current = startsOnPress

  useEffect(() => tells ? lead(video, videoId, party.follow) : undefined, [tells, video, videoId])
  useEffect(
    () => follows ? keepUp(video, videoId, party.follow, () => paused.current?.(), () => waits.current) : undefined,
    [follows, video, videoId],
  )

  return null
}

export default PartyPlayback
