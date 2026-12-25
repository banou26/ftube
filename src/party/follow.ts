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
/** A leader not heard for this long is gone, or this computer slept. A tab in the background still repeats once a minute. */
const SILENT_MS = 90_000

/** Adds a listener, and answers with what takes it off again. */
export const addTo = <Listener>(set: Set<Listener>, listener: Listener) => {
  set.add(listener)
  return () => { set.delete(listener) }
}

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
  // where this tab is, and the last place to go it was at during this party
  let here: string | undefined
  let ownPage: string | undefined
  let ownPlayer: { videoId: string, state: PlaybackState } | undefined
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
  const changed = () => { for (const listener of listeners) listener() }

  // a player can come before its page, and the page before its player
  const ownPlayerHere = () => ownPlayer?.videoId === videoIdOfPath(ownPage) ? ownPlayer?.state : undefined
  const tell = () => {
    if (!party.isLeader() || !ownPage) return
    const s = ownPlayerHere()
    send({ t: 'state', path: ownPage, ...(s ? { s: advance(s, s.at, Date.now()) } : {}) } satisfies Told)
  }
  const goToPage = () => {
    if (!page || !following) return
    unheard = !pageListeners.size
    for (const listener of pageListeners) listener(page)
  }
  const goToPlayer = (exact: boolean) => { for (const listener of playerListeners) listener(exact) }
  /** Whether the leader is on this video, whether this member follows it or not. */
  const isOn = (videoId: string) => videoIdOfPath(page) === videoId
  /** Whether the leader is on this video and this member follows it. */
  const leads = (videoId: string) => following && isOn(videoId)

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
    // one that starts on /party begins nowhere, not where this tab was before it
    ownPage = here
    clearInterval(repeating)
    repeating = setInterval(tell, REPEAT_EVERY_MS)
  })
  onMessage((payload) => {
    // a leader that asks is on no page itself, as after it opened /party anew
    if (payload === null) player = undefined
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
      changed()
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

  onLeaderChange(({ previousLeaderId, leaderId, reason }) => {
    const [left, was] = [page, player]
    // a place from before this tab was away is long out of date
    player = undefined
    if (leaderId !== previousLeaderId) page = undefined
    asking = !party.isLeader()
    if (asking || !ownPage) send(null)
    else if (reason === 'fallback' && left && left !== ownPage && party.roster().length > 1) {
      // The leader left, so this one goes where the others are, rather than they to what it looked up on its own.
      ownPage = left
      const to = was && videoIdOfPath(left) ? `${left}&t=${Math.floor(advance(was, was.at, Date.now()).time)}` : left
      for (const listener of pageListeners) listener(to)
    } else {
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
      here = path
      if (!path || path === ownPage) return
      ownPage = path
      if (!party.isLeader()) return
      send({ t: 'nav', path } satisfies Told)
      if (ownPlayerHere()) tell()
      changed()
    },
    /** This tab's player of a video, told while it leads. Without a state it has nothing to tell any more, which lets the others go. */
    setPlayer: (videoId: string, state?: PlaybackState) => {
      // a player can close after the next one opened
      if (!state && ownPlayer?.videoId !== videoId) return
      const had = ownPlayerHere()
      ownPlayer = state && { videoId, state }
      const s = ownPlayerHere()
      if (s && party.isLeader()) send({ t: 'playback', s } satisfies Told)
      else if (had && !s) tell()
    },
    /** Where the leader's player is now, for somebody who follows it on the same video. */
    player: (videoId: string) => leads(videoId) && player && Date.now() - player.at < SILENT_MS
      ? advance(player, player.at, Date.now())
      : undefined,
    /** The page that the leader is on, or was on last, for the others. Undefined until it tells one. */
    page: () => page,
    /** The video that the leader is on, for everybody, the leader too. */
    videoId: () => videoIdOfPath(party.isLeader() ? ownPage : page),
    isOn,
    leads,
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
      const stop = addTo(pageListeners, listener)
      if (unheard) goToPage()
      return stop
    },
    /** Told when the leader's player said something new, or following changed. `exact` asks to be where it is at once. */
    onPlayer: (listener: (exact: boolean) => void) => addTo(playerListeners, listener),
    /** Told when following was turned on or off, or the leader is on another page. */
    subscribe: (listener: () => void) => addTo(listeners, listener),
  }
})
