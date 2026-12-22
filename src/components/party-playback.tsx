import type { PlaybackLink, PlaybackState } from '@banou/watch-together/playback'

import { toLocalTime } from '@banou/watch-together/clock'
import { advance, expectedTime, linkMedia } from '@banou/watch-together/playback'
import { useEffect, useRef } from 'preact/hooks'

import { party } from '../party'
import { videoIdOfPath } from '../party/protocol'
import { useParty, usePartyMessages } from '../party/use-party'

/** What the host told, with `at` on this clock. While the clocks are not compared yet, it counts as told just now. */
const onThisClock = (told: PlaybackState): PlaybackState => {
  const clock = party.hostClock()
  if (clock) return { ...told, at: toLocalTime(told.at, clock.offset) }
  const now = Date.now()
  return { ...told, time: expectedTime(told, now), at: now }
}

/**
 * Keeps `<video>` with the active Watch Together room: play, pause, position and speed.
 * The host tells from the undocked watch page only. A follower stays with it on the watch page and in the docked miniplayer.
 */
export const PartyPlayback = ({ video, videoId, isLive, docked, onUserPause }: { video: HTMLVideoElement, videoId: string, isLive: boolean, docked: boolean, onUserPause?: () => void }) => {
  const state = useParty()
  const role = state.status === 'active' ? state.role : undefined
  const invite = state.status === 'active' ? state.invite : undefined
  const publish = role === 'host' && !isLive && !docked
  const follow = role === 'guest' && !isLive
  const following = party.following()
  const link = useRef<PlaybackLink | undefined>(undefined)
  const heard = useRef<PlaybackState | undefined>(undefined)

  const keepUp = (exact = false) => {
    if (!follow || !link.current || !party.following()) return
    const told = heard.current ? undefined : party.hostPlayback()
    if (told && videoIdOfPath(told.path) === videoId) heard.current = onThisClock(told.state)
    if (!heard.current) return
    const { pause } = link.current.follow(advance(heard.current, heard.current.at, Date.now()), exact)
    if (pause) onUserPause?.()
  }
  const latest = useRef(keepUp)
  latest.current = keepUp

  useEffect(() => {
    heard.current = undefined
    if (!publish && !follow) return
    const made = linkMedia(video)
    link.current = made
    const stop = made.onReport((own) => {
      if (!publish) return latest.current()
      party.setPlayback(own)
      party.send({ t: 'playback', s: own })
    })
    return () => {
      stop()
      made.dispose()
      link.current = undefined
      if (publish) party.setPlayback(undefined)
    }
  }, [publish, follow, video, videoId, invite])

  // Follow turned back on: go where the host is at once.
  useEffect(() => {
    if (following) latest.current(true)
  }, [following])

  usePartyMessages((message, { replayed }) => {
    if (!follow || (message.t !== 'playback' && message.t !== 'state') || !message.s) return
    if (videoIdOfPath(message.t === 'state' ? message.path : party.hostPath()) !== videoId) return
    heard.current = onThisClock(message.s)
    keepUp(replayed)
  })

  return null
}

export default PartyPlayback
