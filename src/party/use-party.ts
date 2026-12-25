import type { PartyStore } from './index'

import { useEffect, useState } from 'preact/hooks'

import { party } from './index'

/** Current Watch Together state, re-rendering on changes. */
export const useParty = (store: PartyStore = party) => {
  const [state, setState] = useState(() => store.getState())
  useEffect(() => {
    const unsubscribe = store.subscribe(setState)
    setState(store.getState())
    return unsubscribe
  }, [store])
  return state
}

/** Whether this tab is in a party that somebody else leads. */
export const useGuest = () => {
  const state = useParty()
  return state.status === 'active' && !state.isLeader
}

const useTick = (subscribe: (listener: () => void) => () => void) => {
  const [tick, setTick] = useState(0)
  useEffect(() => subscribe(() => setTick(value => value + 1)), [subscribe])
  return tick
}

/** Increments whenever a name, or who Social proves somebody to be, changes. */
export const usePartyPresence = (store: PartyStore = party) => useTick(store.onPresence)

/** The party's chat, newest last. */
export const usePartyChat = (store: PartyStore = party) => {
  useTick(store.chat.subscribe)
  return store.chat.lines()
}

/** The videos members would like next, the oldest first. */
export const useSuggestions = (store: PartyStore = party) => {
  useTick(store.suggest.subscribe)
  return store.suggest.list()
}

/** Whether this tab follows whoever leads. */
export const useFollowing = (store: PartyStore = party) => {
  useTick(store.follow.subscribe)
  return store.follow.following()
}
