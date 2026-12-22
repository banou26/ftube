import type { PlaybackState } from '@banou/watch-together/playback'

import { defineFeature } from '@banou/watch-together'
import { toLocalTime } from '@banou/watch-together/clock'
import { advance, isPlaybackState } from '@banou/watch-together/playback'

import { sanitizePath, videoIdOfPath } from './path'

/** What whoever leads tells: the page it went to, its player there, or both to a member that asked, which `null` does. */
export type Told =
  | { t: 'nav', path: string }
  | { t: 'playback', s: PlaybackState }
  | { t: 'state', path: string, s?: PlaybackState }

const ANSWER_AFTER_MS = 100
const REPEAT_EVERY_MS = 10_000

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
export const followFeature = defineFeature('follow', ({ party, send, onMessage, onLeaderChange, onMemberJoin, onActive, onEnd }) => {
  let ownPage: string | undefined
  let ownPlayer: PlaybackState | undefined
  // where the leader is, and its player there with `at` on this clock
  let page: string | undefined
  let player: PlaybackState | undefined
  let following = true
  // told to go there before anybody listened
  let unheard = false
  // this member asked where the leader is and was not told yet
  let asking = false
  // another page than `page`, named by the last repeat
  let elsewhere: string | undefined
  let answering: ReturnType<typeof setTimeout> | undefined
  let repeating: ReturnType<typeof setInterval> | undefined
  const pageListeners = new Set<(path: string) => void>()
  const playerListeners = new Set<(exact: boolean) => void>()
  const listeners = new Set<() => void>()
  const add = <Listener>(set: Set<Listener>, listener: Listener) => {
    set.add(listener)
    return () => { set.delete(listener) }
  }
  const changed = () => { for (const listener of listeners) listener() }

  const tell = () => {
    if (!party.isLeader() || !ownPage) return
    send({ t: 'state', path: ownPage, ...(ownPlayer ? { s: advance(ownPlayer, ownPlayer.at, Date.now()) } : {}) } satisfies Told)
  }
  const goToPage = () => {
    if (!page || !following) return
    unheard = !pageListeners.size
    for (const listener of pageListeners) listener(page)
  }
  const goToPlayer = (exact: boolean) => {
    if (player && following) for (const listener of playerListeners) listener(exact)
  }

  // one answer reaches everybody who asked meanwhile
  const answer = () => {
    answering ??= setTimeout(() => {
      answering = undefined
      tell()
    }, ANSWER_AFTER_MS)
  }

  onMessage((payload) => { if (payload === null) answer() }, { ignoreSelf: true })
  // a tab from before the shared library does not ask, and waits for the repeat (APP-2030, both go with legacy-wire.ts)
  onMemberJoin(answer)
  onActive(() => {
    clearInterval(repeating)
    repeating = setInterval(tell, REPEAT_EVERY_MS)
  })
  onMessage((payload) => {
    const told = decode(payload)
    if (!told) return
    if (told.t !== 'playback' && told.path !== page) {
      // Twice in a row, the leader went there while nobody heard it. A leader with two tabs names them in turn.
      if (told.t === 'state' && page && !asking && told.path !== elsewhere) {
        elsewhere = told.path
        return
      }
      if (videoIdOfPath(told.path) !== videoIdOfPath(page)) player = undefined
      page = told.path
      goToPage()
    }
    if (told.t !== 'playback') {
      asking = false
      elsewhere = undefined
    }
    if (told.t === 'nav' || !page) return
    const clock = party.leaderClock()
    // while the clocks are not compared yet, it counts as told just now
    player = told.s && { ...told.s, at: clock ? toLocalTime(told.s.at, clock.offset) : Date.now() }
    goToPlayer(false)
  }, { leaderOnly: true, ignoreSelf: true })

  onLeaderChange(({ previousLeaderId, leaderId }) => {
    if (leaderId !== previousLeaderId) page = player = undefined
    asking = !party.isLeader()
    if (asking) send(null)
    else if (ownPage) {
      // it may have gone on while nobody heard it
      send({ t: 'nav', path: ownPage } satisfies Told)
      tell()
    }
  })
  onEnd(() => {
    clearTimeout(answering)
    clearInterval(repeating)
    answering = elsewhere = page = player = undefined
    following = true
    changed()
  })

  return {
    /** Where this tab is, told while it leads. A page that is no place to go, such as /party itself, is left out. */
    setPage: (path: string | undefined) => {
      if (!path || path === ownPage) return
      if (videoIdOfPath(path) !== videoIdOfPath(ownPage)) ownPlayer = undefined
      ownPage = path
      if (!party.isLeader()) return
      send({ t: 'nav', path } satisfies Told)
      if (ownPlayer) tell()
    },
    /** This tab's player, told while it leads. Undefined once it has none to tell, which lets the others go. */
    setPlayer: (state: PlaybackState | undefined) => {
      const had = ownPlayer
      ownPlayer = state
      if (state && party.isLeader()) send({ t: 'playback', s: state } satisfies Told)
      else if (had && !state) tell()
    },
    /** Where the leader's player is now, for somebody on the same video. */
    player: (videoId: string) => player && videoIdOfPath(page) === videoId ? advance(player, player.at, Date.now()) : undefined,
    following: () => following,
    /** Follow the leader or not. Turning it on, or on again, goes to its page and place at once. */
    set: (on: boolean) => {
      following = on
      goToPage()
      goToPlayer(true)
      changed()
    },
    /** Told when to go to another page. */
    onPage: (listener: (path: string) => void) => {
      const stop = add(pageListeners, listener)
      if (unheard) goToPage()
      return stop
    },
    /** Told when the leader's player said something new. `exact` asks to be where it is at once. */
    onPlayer: (listener: (exact: boolean) => void) => add(playerListeners, listener),
    /** Told when following was turned on or off. */
    subscribe: (listener: () => void) => add(listeners, listener),
  }
})
