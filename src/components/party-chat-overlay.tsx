import type { ChatRow, OverlayChatEvent } from './use-live-chat-session'
import type { PartyStore } from '../party'
import type { PartyChatSettingsStore } from '../party/over-screen'

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { party } from '../party'
import {
  partyChatMessageToRow,
  partyChatSettings,
  partySenderLabel,
  shouldProjectPartyMessage,
  usePartyChatSettings,
} from '../party/over-screen'
import { useParty, usePartyMessages, usePartyPresence } from '../party/use-party'
import { safeAvatarSrc } from '../social/avatar'
import { OverScreenOverlay } from './over-screen-overlay'

/**
 * Portaled viewport-wide Watch Together chat overlay powered by `OverScreenOverlay` so party
 * messages inherit Live Chat animations, message-type styling, fonts, sizes, opacity, speed, and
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
  const [previewSeq, setPreviewSeq] = useState(0)
  const [previewActive, setPreviewActive] = useState(() => settingsStore.getPreviewActive())

  const msgSeqRef = useRef(0)
  const eventSeqRef = useRef(0)
  const pendingRowsRef = useRef<ChatRow[]>([])
  const flushScheduledRef = useRef(false)
  const stateRef = useRef(state)
  stateRef.current = state

  const activeParty = state.status === 'active'
  const invite = activeParty ? state.invite : ''

  useLayoutEffect(() => {
    pendingRowsRef.current = []
    flushScheduledRef.current = false
    setOverlayEvent(undefined)
    setResetSeq((seq) => seq + 1)
  }, [activeParty, invite])

  useEffect(() => {
    return settingsStore.subscribePreview(() => {
      if (stateRef.current.status !== 'active') return
      setPreviewSeq((seq) => seq + 1)
    })
  }, [settingsStore])

  useEffect(() => {
    setPreviewActive(settingsStore.getPreviewActive())
    return settingsStore.subscribePreviewActive((next) => {
      setPreviewActive(stateRef.current.status === 'active' ? next : false)
    })
  }, [settingsStore])

  usePartyMessages((message, meta) => {
    const liveState = store.getState()
    const liveSettings = settingsStore.get()
    if (liveState.status !== 'active' || !liveSettings.overScreen.enabled) return
    if (!shouldProjectPartyMessage(message, meta)) return

    const participant = store.identityOf(meta.from)
    const authorName = partySenderLabel({
      from: meta.from,
      self: meta.self,
      resolvedName: store.nameOf(meta.from),
      owner: liveState.owner,
    })
    const avatar = safeAvatarSrc(participant?.identity?.avatar)
      ?? safeAvatarSrc(participant?.identity?.identicon)
      ?? null

    pendingRowsRef.current.push(partyChatMessageToRow({
      id: `party:${meta.from}:${++msgSeqRef.current}`,
      from: meta.from,
      authorName,
      avatar,
      text: message.text,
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
  }, store)

  if (!activeParty) return null

  return (
    <OverScreenOverlay
      settings={settings.overScreen}
      event={overlayEvent}
      resetSeq={resetSeq}
      previewSeq={previewSeq}
      previewActive={previewActive}
      source='party'
    />
  )
}

export default PartyChatOverlay
