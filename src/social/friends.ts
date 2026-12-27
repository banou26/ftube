import type { PartyState } from '../party'
import type { Access, FriendActivity } from './index'

import { useEffect, useState } from 'preact/hooks'

import { dismissToast, showToast } from '../components/ui/toast'
import { formatClockSeconds } from '../downloads/trim'
import { party } from '../party'
import { inviteOfLink, joinParty } from '../party/join'
import { getSettings } from '../settings'
import { loadedLiveActivitySocial, loadLiveActivitySocial } from './live-activity-bridge'

/** Whether Social told FTube on this device who the viewer's friends are, so their number can show before the menu opens. */
export const FRIENDS_ALLOWED_KEY = 'yt-client:friends-allowed'

type Friends = {
  /** Who plays something in FTube now, as Social last told it. Empty as well while friends are not allowed. */
  playing: readonly FriendActivity[]
  /** Those this page asks to join, by name. A pause takes a friend out of `playing` in seconds, and the ask goes on. */
  asked: ReadonlyMap<string, FriendActivity>
}

/** How long a friend's answer waits for a press, as long as the ask itself waits for an answer. */
const OFFER_MS = 120_000

let friends: Friends = { playing: [], asked: new Map() }
const listeners = new Set<(friends: Friends) => void>()
const offers = new Set<number>()

const update = (next: Partial<Friends>) => {
  friends = { ...friends, ...next }
  for (const listener of listeners) listener(friends)
}

const rememberAllowed = (access: Access) => {
  if (!access.ready && (access.reason === 'unavailable' || access.reason === 'locked')) return
  try {
    if (access.ready && access.friends) localStorage.setItem(FRIENDS_ALLOWED_KEY, 'true')
    else localStorage.removeItem(FRIENDS_ALLOWED_KEY)
  } catch {}
}

export const friendsAllowedHere = () => {
  try {
    return localStorage.getItem(FRIENDS_ALLOWED_KEY) === 'true'
  } catch {
    return false
  }
}

/** Whether Social allows live activity, as it last said. */
let shares = false
let watching = false

/**
 * Follows who plays something, from the first call until the page closes. It loads FKN's frame and Social, and where that
 * failed, the next call tries again.
 */
export const watchFriends = () => {
  if (watching) return
  watching = true
  loadLiveActivitySocial().then((social) => {
    let allowed = true
    social.onAccess((access) => {
      if (!access.ready && access.reason === 'unavailable') return
      shares = access.ready && access.activity
      allowed = access.ready && access.friends
      rememberAllowed(access)
      if (allowed) return
      // A different account may use this tab before an answer arrives.
      for (const id of offers) dismissToast(id)
      offers.clear()
      update({ playing: [], asked: new Map() })
    })
    social.onFriendActivity(playing => {
      if (allowed) update({ playing })
    })
  }, () => {
    watching = false
  })
}

export const useFriends = () => {
  const [value, setValue] = useState(friends)
  useEffect(() => {
    listeners.add(setValue)
    setValue(friends)
    return () => {
      listeners.delete(setValue)
    }
  }, [])
  return value
}

/** "12:40 of 31:05": where a friend is by now, from when their video would have begun and will end at this rate. */
export const progressOf = ({ startedAt, endsAt, rate }: NonNullable<FriendActivity['playback']>, now: number) => {
  const at = (time: number) => formatClockSeconds((time - startedAt) / 1000 * rate)
  return `${at(Math.min(now, endsAt))} of ${at(endsAt)}`
}

/** Whether leaving this party leaves nobody behind. Somebody may be on the way to any but the one that Auto-start opened. */
const isNobodys = (state: PartyState) => {
  if (state.status !== 'active' && state.status !== 'joining') return true
  return shares && getSettings().liveActivity.autoWatchTogether && (state.status === 'active' ? state.members.length < 2 : !state.invite)
}

/** Asks a friend to let this page into what they play, for up to two minutes, and goes there with their answer. */
export const askToJoin = async (friend: FriendActivity) => {
  const { name, displayName } = friend
  const social = loadedLiveActivitySocial()
  if (!social || friends.asked.has(name)) return
  const pending = { ...friend }
  update({ asked: new Map(friends.asked).set(name, pending) })
  const answer = await social.askToJoin(name)
  if (friends.asked.get(name) !== pending) return
  const asked = new Map(friends.asked)
  asked.delete(name)
  update({ asked })
  const invite = answer.ok ? inviteOfLink(answer.link) : undefined
  if (!invite) {
    showToast(answer.ok || answer.reason === 'no-answer' ? `No answer from ${displayName}` : `Could not ask to join ${displayName}`)
    return
  }
  // two minutes are long enough to have gone to this party with another friend, or into any other
  const now = party.getState()
  if ('invite' in now && now.invite === invite) return
  if (isNobodys(now)) return void joinParty(invite)
  const forget = () => { offers.delete(id) }
  const id = showToast(`${displayName} lets you join`, [
    { label: 'Join', onAction: () => { if (offers.delete(id)) void joinParty(invite) } },
    { label: 'Not now', onAction: forget },
  ], { durationMs: OFFER_MS, onExpire: forget })
  offers.add(id)
}
