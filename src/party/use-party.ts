import type { PartyMessage, PartyMessageMeta, PartyStore } from './index'

import { useEffect, useRef, useState } from 'preact/hooks'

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

/** Increments whenever verified FKN Social room presence changes (names, avatars, friend badges). */
export const usePartyPresence = (store: PartyStore = party) => {
  const [tick, setTick] = useState(0)
  useEffect(() => store.onPresence(() => setTick((value) => value + 1)), [store])
  return tick
}

/** Subscribes to decoded party messages with a ref-backed listener that stays current across renders. */
export const usePartyMessages = (listener: (message: PartyMessage, meta: PartyMessageMeta) => void, store: PartyStore = party) => {
  const latest = useRef(listener)
  latest.current = listener
  useEffect(() => store.onMessage((message, meta) => latest.current(message, meta)), [store])
}
