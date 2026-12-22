import type { PlaybackState } from '@banou/watch-together/playback'

import { defineFeature } from '@banou/watch-together'
import { toLocalTime } from '@banou/watch-together/clock'
import { advance, expectedTime, isPlaybackState } from '@banou/watch-together/playback'

import { sanitizePath, videoIdOfPath } from './path'

/** What whoever leads tells: the page it went to, its player there, or both to a member that asked, which `null` does. */
export type Told =
  | { t: 'nav', path: string }
  | { t: 'playback', s: PlaybackState }
  | { t: 'state', path: string, s?: PlaybackState }

const ANSWER_AFTER_MS = 100

const decode = (raw: unknown): Told | undefined => {
  if (!raw || typeof raw !== 'object') return undefined
  const { t, path: rawPath, s } = raw as Record<string, unknown>
  if (t === 'playback') return isPlaybackState(s) ? { t, s } : undefined
  const path = sanitizePath(rawPath)
  if (!path) return undefined
  if (t === 'nav') return { t, path }
  if (t !== 'state' || (s !== undefined && !isPlaybackState(s))) return undefined
  return { t, path, ...(s ? { s } : {}) }
}

/**
 * Keeps a party on one page and at one place in its video. Whoever leads tells where it is, and the others go there
 * when that changes. Somebody who looked around on their own is left alone until it changes again.
 */
export const followFeature = defineFeature('follow', ({ party, send, onMessage, onLeaderChange, onMemberJoin, onEnd }) => {
  let ownPage: string | undefined
  let ownPlayer: PlaybackState | undefined
  // where the leader is, and its player there with `at` on this clock
  let page: string | undefined
  let player: PlaybackState | undefined
  let following = true
  let answering: ReturnType<typeof setTimeout> | undefined
  const pageListeners = new Set<(path: string) => void>()
  const playerListeners = new Set<(exact: boolean) => void>()
  const listeners = new Set<() => void>()
  const add = <Listener>(set: Set<Listener>, listener: Listener) => {
    set.add(listener)
    return () => { set.delete(listener) }
  }
  const changed = () => { for (const listener of listeners) listener() }

  const tell = () => {
    answering = undefined
    if (!party.isLeader() || !ownPage) return
    send({ t: 'state', path: ownPage, ...(ownPlayer ? { s: advance(ownPlayer, ownPlayer.at, Date.now()) } : {}) } satisfies Told)
  }
  const go = (exact: boolean) => {
    if (!following) return
    if (page) for (const listener of pageListeners) listener(page)
    if (player) for (const listener of playerListeners) listener(exact)
  }

  // one answer reaches everybody who asked meanwhile
  const answer = () => { answering ??= setTimeout(tell, ANSWER_AFTER_MS) }

  onMessage((payload) => { if (payload === null) answer() }, { ignoreSelf: true })
  // a tab from before the shared library does not ask (APP-2030, goes with legacy-wire.ts)
  onMemberJoin(answer)
  onMessage((payload) => {
    const told = decode(payload)
    if (!told) return
    if (told.t !== 'playback' && told.path !== page) {
      page = told.path
      player = undefined
      if (following) for (const listener of pageListeners) listener(page)
      changed()
    }
    if (told.t === 'nav' || !told.s || !page) return
    const clock = party.leaderClock()
    const now = Date.now()
    // while the clocks are not compared yet, it counts as told just now
    player = clock ? { ...told.s, at: toLocalTime(told.s.at, clock.offset) } : { ...told.s, time: expectedTime(told.s, now), at: now }
    if (following) for (const listener of playerListeners) listener(false)
  }, { leaderOnly: true, ignoreSelf: true })

  onLeaderChange(({ previousLeaderId, leaderId }) => {
    if (leaderId !== previousLeaderId) page = player = undefined
    if (party.isLeader()) tell()
    else send(null)
    changed()
  })
  onEnd(() => {
    clearTimeout(answering)
    answering = page = player = undefined
    following = true
    changed()
  })

  return {
    /** Where this tab is, told while it leads. A page that is no place to go, such as /party itself, is left out. */
    setPage: (path: string | undefined) => {
      if (!path || path === ownPage) return
      ownPage = path
      ownPlayer = undefined
      if (party.isLeader()) send({ t: 'nav', path } satisfies Told)
      changed()
    },
    /** This tab's player, told while it leads. Undefined once it has none to tell. */
    setPlayer: (state: PlaybackState | undefined) => {
      ownPlayer = state
      if (state && party.isLeader()) send({ t: 'playback', s: state } satisfies Told)
    },
    /** The video the party is on. */
    videoId: () => videoIdOfPath(party.isLeader() ? ownPage : page),
    /** Where the leader's player is now, for somebody on the same video. */
    player: (videoId: string) => player && videoIdOfPath(page) === videoId ? advance(player, player.at, Date.now()) : undefined,
    following: () => following,
    /** Follow the leader or not. Turning it on, or on again, goes to its page and place at once. */
    set: (on: boolean) => {
      following = on
      go(true)
      changed()
    },
    /** Told when to go to another page. */
    onPage: (listener: (path: string) => void) => add(pageListeners, listener),
    /** Told when the leader's player said something new. `exact` asks to be where it is at once. */
    onPlayer: (listener: (exact: boolean) => void) => add(playerListeners, listener),
    /** Told when what `following` or `videoId` answer changed. */
    subscribe: (listener: () => void) => add(listeners, listener),
  }
})
