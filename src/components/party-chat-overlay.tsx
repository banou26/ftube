import type { OverlayChatEvent } from './use-live-chat-session'
import type { PartyStore } from '../party'

import { css } from '@emotion/react'
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'

import { party } from '../party'
import {
  computePartyOverlayBand,
  getPartyOverScreenEnabled,
  isPartyChatOpen,
  partyChatMessageToRow,
  partySenderLabel,
  resolvePartyOverlaySettings,
  shouldProjectPartyMessage,
  shouldShowPartyOverScreen,
  usePartyChatOpen,
  usePartyOverScreenEnabled,
} from '../party/over-screen'
import { useParty, usePartyMessages, usePartyPresence } from '../party/use-party'
import { getFullscreenElement, subscribeFullscreen } from '../player/fullscreen'
import { useSetting } from '../settings'
import { useOverScreenSettings } from './over-screen-messages'
import { OverScreenOverlay } from './over-screen-overlay'

const zoneCss = css`
  position: absolute;
  left: 0;
  right: 0;
  top: 1.2rem;
  bottom: clamp(14.8rem, 34%, 20rem);
  overflow: hidden;
  pointer-events: none;
  z-index: 1;

  &.docked .overlay-item {
    max-width: calc(100% - 1.2rem);
  }

  &.docked .overlay-item.text-bubble {
    padding: 0.2em 0.48em;
    border-radius: 1rem;
    line-height: 1.18;
  }
`

/**
 * Projects live Watch Together messages from other participants over the visible shared player,
 * following into the miniplayer while keeping clear of controls and live/dragged captions.
 */
export const PartyChatOverlay = ({
  videoId,
  docked,
  compact = false,
  inPip = false,
  store = party,
}: {
  videoId: string
  docked: boolean
  compact?: boolean
  inPip?: boolean
  store?: PartyStore
}) => {
  const state = useParty(store)
  usePartyPresence(store)
  const toggleEnabled = usePartyOverScreenEnabled()
  const chatOpen = usePartyChatOpen()
  const overScreen = useOverScreenSettings()
  const captionPosition = useSetting('captionPosition')

  const active = shouldShowPartyOverScreen({
    status: state.status,
    toggleEnabled,
    chatOpen,
    videoId,
    sharedVideoId: store.sharedVideoId(),
    compact,
    inPip,
  })
  const invite = state.status === 'active' ? state.invite : ''
  const owner = state.status === 'active' ? state.owner : ''

  const [overlayEvent, setOverlayEvent] = useState<OverlayChatEvent | undefined>(undefined)
  const [resetSeq, setResetSeq] = useState(0)
  const [band, setBand] = useState<{ topPx: number, bottomPx: number } | undefined>(undefined)
  const zoneRef = useRef<HTMLDivElement>(null)
  const eventSeqRef = useRef(0)
  const lastCommittedSeqRef = useRef(0)
  const msgSeqRef = useRef(0)

  const ownerRef = useRef(owner)
  ownerRef.current = owner
  const dockedRef = useRef(docked)
  dockedRef.current = docked
  const videoIdRef = useRef(videoId)
  videoIdRef.current = videoId
  const compactRef = useRef(compact)
  compactRef.current = compact
  const inPipRef = useRef(inPip)
  inPipRef.current = inPip

  useLayoutEffect(() => {
    lastCommittedSeqRef.current = overlayEvent?.seq ?? lastCommittedSeqRef.current
  }, [overlayEvent])

  useLayoutEffect(() => {
    if (active) return
    lastCommittedSeqRef.current = eventSeqRef.current
    setOverlayEvent(undefined)
    setResetSeq((seq) => seq + 1)
  }, [active])

  useLayoutEffect(() => {
    lastCommittedSeqRef.current = eventSeqRef.current
    setOverlayEvent(undefined)
    setResetSeq((seq) => seq + 1)
  }, [invite, videoId])

  useLayoutEffect(() => {
    const zone = zoneRef.current
    const surface = zone?.closest('[data-player-surface]')
    if (!zone || !surface) return

    const updateBand = () => {
      const surfaceRect = surface.getBoundingClientRect()
      if (surfaceRect.height <= 0) return
      const captionEl = surface.querySelector('[data-caption-window], .caption-sample')
      const captionRect = captionEl ? captionEl.getBoundingClientRect() : null
      const rootEl = surface.closest('[data-player-root]')
      const fullscreen = Boolean(rootEl && getFullscreenElement() === rootEl)
      const next = computePartyOverlayBand({
        surfaceTop: surfaceRect.top,
        surfaceHeight: surfaceRect.height,
        docked,
        fullscreen,
        captionRect,
      })
      setBand((prev) => (prev && prev.topPx === next.topPx && prev.bottomPx === next.bottomPx ? prev : next))
    }

    updateBand()
    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateBand) : undefined
    resizeObserver?.observe(surface)
    const captionLayer = surface.querySelector('[data-caption-overlay]')
    if (captionLayer) resizeObserver?.observe(captionLayer)

    const mutationObserver = typeof MutationObserver !== 'undefined' ? new MutationObserver(updateBand) : undefined
    if (mutationObserver) {
      mutationObserver.observe(captionLayer ?? surface, {
        attributes: true,
        attributeFilter: ['style', 'class', 'data-dragging'],
        childList: true,
        subtree: true,
      })
    }
    const offFullscreen = subscribeFullscreen(updateBand)
    return () => {
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
      offFullscreen()
    }
  }, [docked, captionPosition, active])

  usePartyMessages((message, meta) => {
    const liveState = store.getState()
    const liveActive = shouldShowPartyOverScreen({
      status: liveState.status,
      toggleEnabled: getPartyOverScreenEnabled(),
      chatOpen: isPartyChatOpen(),
      videoId: videoIdRef.current,
      sharedVideoId: store.sharedVideoId(),
      compact: compactRef.current,
      inPip: inPipRef.current,
    })
    if (!liveActive || !shouldProjectPartyMessage(message, meta)) return
    const liveOwner = liveState.status === 'active' ? liveState.owner : ownerRef.current
    const authorName = partySenderLabel({
      from: meta.from,
      self: meta.self,
      resolvedName: store.nameOf(meta.from),
      owner: liveOwner,
    })
    const avatar = store.identityOf(meta.from)?.identity?.avatar
    const row = partyChatMessageToRow({
      id: `party:${meta.from}:${++msgSeqRef.current}`,
      from: meta.from,
      authorName,
      avatar,
      text: message.text,
      docked: dockedRef.current,
    })
    // Carry items queued inside the same Preact render tick before commit (pattern matches use-live-chat-session).
    setOverlayEvent((previous) => {
      const carry = previous && previous.seq > lastCommittedSeqRef.current ? previous.items : []
      return {
        seq: ++eventSeqRef.current,
        items: [...carry, row],
        removedIds: [],
        removedAuthorIds: [],
      }
    })
  }, store)

  const overlaySettings = useMemo(
    () => resolvePartyOverlaySettings(overScreen, { active, docked }),
    [overScreen, active, docked],
  )

  return (
    <div
      ref={zoneRef}
      css={zoneCss}
      className={docked ? 'docked' : undefined}
      data-party-over-screen-zone='true'
      style={band ? { top: `${band.topPx}px`, bottom: `${band.bottomPx}px` } : undefined}
    >
      <OverScreenOverlay
        settings={overlaySettings}
        event={overlayEvent}
        resetSeq={resetSeq}
        previewSeq={0}
        contained
        source='party'
      />
    </div>
  )
}

export default PartyChatOverlay
