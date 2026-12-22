import type { ChatRow, OverlayChatEvent } from './use-live-chat-session'
import type { PartyStore } from '../party'
import type { PartyChatSettingsStore } from '../party/over-screen'

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { party } from '../party'
import {
  partyChatMessageToRow,
  partyChatSettings,
  partySenderLabel,
  usePartyChatSettings,
} from '../party/over-screen'
import { useParty, usePartyPresence } from '../party/use-party'
import { safeAvatarSrc } from '../social/avatar'
import { OverScreenOverlay } from './over-screen-overlay'

/**
 * Portaled viewport-wide Watch Together chat overlay powered by `OverScreenOverlay` so party
 * messages inherit Live Chat animations, message-type styling, fonts, sizes, opacity, and
 * fullscreen/viewport projection while keeping Watch Together settings isolated.
 */
export const PartyChatOverlay = ({
  store = party,
  settingsStore = partyChatSettings,
}: {
  store?: PartyStore
  settingsStore?: PartyChatSettingsStore
} = {}) => {
  const state = useParty(store)
  usePartyPresence(store)
  const settings = usePartyChatSettings(settingsStore)
  const [overlayEvent, setOverlayEvent] = useState<OverlayChatEvent | undefined>(undefined)
  const [resetSeq, setResetSeq] = useState(0)
  const activeParty = state.status === 'active'
  const [previewActive, setPreviewActive] = useState(() => activeParty && settingsStore.getPreviewActive())

  const eventSeqRef = useRef(0)
  const pendingRowsRef = useRef<ChatRow[]>([])
  const flushScheduledRef = useRef(false)
  const stateRef = useRef(state)
  stateRef.current = state

  const invite = activeParty ? state.invite : ''

  useLayoutEffect(() => {
    pendingRowsRef.current = []
    flushScheduledRef.current = false
    setOverlayEvent(undefined)
    setResetSeq((seq) => seq + 1)
  }, [activeParty, invite])

  useEffect(() => {
    setPreviewActive(activeParty && settingsStore.getPreviewActive())
    return settingsStore.subscribePreviewActive((next) => {
      setPreviewActive(stateRef.current.status === 'active' ? next : false)
    })
  }, [settingsStore, activeParty])

  // only what is said while this is on screen, so nothing from before is shown again
  const project = useRef(() => {})
  project.current = () => {
    // told for each new line, and with none left once the party ends
    const line = store.chat.lines().at(-1)
    if (!line || store.getState().status !== 'active' || !settingsStore.get().overScreen.enabled) return
    const { at, seq, from, self, text } = line
    // a row keeps who sent it, and its picture is read from Social at each draw (`avatarOf`)
    pendingRowsRef.current.push(partyChatMessageToRow({
      id: `party:${from}:${at}:${seq}`,
      from,
      authorName: partySenderLabel({ from, self, resolvedName: store.nameOf(from) }),
      text,
    }))
    if (flushScheduledRef.current) return
    flushScheduledRef.current = true
    queueMicrotask(() => {
      flushScheduledRef.current = false
      const items = pendingRowsRef.current
      pendingRowsRef.current = []
      if (items.length === 0 || stateRef.current.status !== 'active') return
      setOverlayEvent({
        seq: ++eventSeqRef.current,
        items,
        removedIds: [],
        removedAuthorIds: [],
      })
    })
  }
  useEffect(() => store.chat.subscribe(() => project.current()), [store])

  if (!activeParty) return null

  return (
    <OverScreenOverlay
      settings={settings.overScreen}
      event={overlayEvent}
      resetSeq={resetSeq}
      previewActive={previewActive}
      source='party'
      avatarOf={(id: string) => safeAvatarSrc(store.personOf(id)?.picture) ?? undefined}
    />
  )
}

export default PartyChatOverlay
