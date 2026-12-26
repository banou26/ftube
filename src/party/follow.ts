import type { PlaybackState } from '@banou/watch-together/playback'

import { defineFeature } from '@banou/watch-together'
import { toLocalTime } from '@banou/watch-together/clock'
import { advance, isPlaybackState } from '@banou/watch-together/playback'

import { partyPath, videoIdOfPath } from './path'

/**
 * What whoever leads tells: the page it went to, its player there, or both to a member that asked, which `null` does. Asked by
 * the leader itself, the others tell where their players are.
 */
export type Told =
  | { t: 'nav', path: string }
  | { t: 'playback', s: PlaybackState }
  | { t: 'state', path: string, s?: PlaybackState }
  | { t: 'place', videoId: string, s: PlaybackState }

const ANSWER_AFTER_MS = 100
const REPEAT_EVERY_MS = 10_000
/** A leader not heard for this long is gone, or this computer slept. A tab in the background still repeats once a minute. */
const SILENT_MS = 90_000
/** A page in front speaks every ten seconds. One that was silent for so long slept with its computer. */
const SLEPT_MS = 20_000
/** How long the others may take to tell a leader that slept where they are, and how long it may take to get there. */
const TELL_WITHIN_MS = 1_000
const GO_WITHIN_MS = 10_000
/** A follower closes this much by speed, without a jump. */
const NEAR_S = 1

/** Adds a listener, and answers with what takes it off again. */
export const addTo = <Listener>(set: Set<Listener>, listener: Listener) => {
  set.add(listener)
  return () => { set.delete(listener) }
}

const decode = (raw: unknown): Told | undefined => {
  if (!raw || typeof raw !== 'object') return undefined
  const { t, path: rawPath, s, videoId } = raw as Record<string, unknown>
  if (t === 'playback') return isPlaybackState(s) ? { t, s } : undefined
  if (t === 'place') return isPlaybackState(s) && typeof videoId === 'string' ? { t, videoId, s } : undefined
  const path = partyPath(rawPath)
  if (!path) return undefined
  if (t === 'nav') return { t, path }
  if (t !== 'state' || (s !== undefined && !isPlaybackState(s))) return undefined
  return { t, path, ...(s ? { s } : {}) }
}

/**
 * Keeps a party on one video or Short and at one place in it. Whoever leads tells where it is, and the others go there
 * when that changes. Somebody who looked around on their own is left alone until it changes again.
 */
export const followFeature = defineFeature('follow', ({ party, send, onMessage, onLeaderChange, onActive, onEnd }) => {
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
  // It leads and its computer slept, or its page was loaded anew, so the others went on without it. It asks where they are, and
  // tells nothing until it is there.
  let behind = false
  let others: PlaybackState | undefined
  // one of them stands still, as on a phone that is locked, which counts only when nobody plays
  let resting: PlaybackState | undefined
  let waiting: ReturnType<typeof setTimeout> | undefined
  let awakeAt = Date.now()
  const pageListeners = new Set<(path: string) => void>()
  const playerListeners = new Set<(exact: boolean) => void>()
  const placeListeners = new Set<(place: PlaybackState) => void>()
  const listeners = new Set<() => void>()
  const changed = () => { for (const listener of listeners) listener() }

  // a player can come before its page, and the page before its player
  const ownPlayerHere = () => ownPlayer?.videoId === videoIdOfPath(ownPage) ? ownPlayer?.state : undefined
  const speaks = () => {
    const silent = Date.now() - awakeAt
    awakeAt = Date.now()
    if (!party.isLeader()) return false
    behind ||= silent > (globalThis.document?.hidden ? SILENT_MS : SLEPT_MS)
    // until the room has the question, which it may not while the connection is coming back
    if (behind && !waiting) send(null)
    return !behind
  }
  const caughtUp = () => {
    clearTimeout(waiting)
    waiting = others = resting = undefined
    behind = false
  }
  const tell = () => {
    if (!speaks() || !ownPage) return
    const s = ownPlayerHere()
    send({ t: 'state', path: ownPage, ...(s ? { s: advance(s, s.at, Date.now()) } : {}) } satisfies Told)
  }
  const goThere = () => {
    if (others) for (const listener of placeListeners) listener(advance(others, others.at, Date.now()))
  }
  const join = (place: PlaybackState) => {
    others = place
    clearTimeout(waiting)
    waiting = setTimeout(goOn, GO_WITHIN_MS)
    goThere()
  }
  const goOn = () => {
    if (resting && !others) return join(resting)
    // its video still loads
    if (others && !ownPlayerHere()) return join(others)
    caughtUp()
    tell()
  }
  /** Whether a leader that slept plays where the others are by now. If not, it goes there again, as they went on while it loaded. */
  const isThere = (s: PlaybackState) => {
    if (s.paused !== others?.paused) return false
    if (Math.abs(advance(others, others.at, Date.now()).time - s.time) > NEAR_S) {
      goThere()
      return false
    }
    caughtUp()
    return true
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

  onMessage((payload, { self }) => {
    if (payload === null) {
      if (!self) answer()
      else if (behind) waiting ??= setTimeout(goOn, TELL_WITHIN_MS)
      return
    }
    const told = behind && !others && !self ? decode(payload) : undefined
    if (told?.t !== 'place' || told.videoId !== videoIdOfPath(ownPage)) return
    const place = { ...told.s, at: Date.now() }
    if (place.paused) resting ??= place
    else join(place)
  })
  onActive(() => {
    // one that starts on /party begins nowhere, not where this tab was before it
    ownPage = here
    // whoever leads a room with others in it from the start was here before
    behind = party.isLeader() && party.roster().length > 1
    clearInterval(repeating)
    awakeAt = Date.now()
    repeating = setInterval(tell, REPEAT_EVERY_MS)
  })
  onMessage((payload) => {
    // a leader that asks is on no page itself, as after it opened /party anew, or its computer slept
    if (payload === null) {
      player = undefined
      if (following && ownPlayer) {
        const { videoId, state } = ownPlayer
        send({ t: 'place', videoId, s: advance(state, state.at, Date.now()) } satisfies Told)
      }
    }
    const told = decode(payload)
    if (!told || told.t === 'place') return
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
    // one that had been made the leader learns it from the others, a moment after its page was loaded anew
    if (reason === 'sync' && party.isLeader()) behind = party.roster().length > 1
    const [left, was] = [page, player]
    // a place from before this tab was away is long out of date
    player = undefined
    if (leaderId !== previousLeaderId) page = undefined
    asking = !party.isLeader()
    if (asking || !ownPage) send(null)
    else if (reason === 'fallback' && left && left !== here && party.roster().length > 1) {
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
    caughtUp()
    answering = elsewhere = page = player = undefined
    following = true
    changed()
  })

  return {
    /** Where this tab is, told while it leads. While it is on any other page than a video's or a Short's, the others stay where they are. */
    setPage: (raw: string | undefined) => {
      const path = here = partyPath(raw)
      if (!path || path === ownPage) return
      // where the others are in one video is no place in the next
      if (ownPage && videoIdOfPath(path) !== videoIdOfPath(ownPage)) caughtUp()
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
      if (!s) { if (had) tell() }
      // the others told where they are before its video was there
      else if (!had && others) join(others)
      else if (speaks() || isThere(s)) send({ t: 'playback', s } satisfies Told)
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
    /** Told where the others are in the video, once this tab leads them again after its computer slept. */
    onPlace: (listener: (place: PlaybackState) => void) => addTo(placeListeners, listener),
    /** Told when following was turned on or off, or the leader is on another page. */
    subscribe: (listener: () => void) => addTo(listeners, listener),
  }
})
