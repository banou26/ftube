/** How long a press must be held before playback accelerates to 2x. */
export const LONG_PRESS_DELAY_MS = 350

/** Pointer movement tolerance in CSS pixels before cancelling a pending hold. */
export const LONG_PRESS_MOVE_SLOP_PX = 10

/** Temporary playback rate applied while a long-press hold is active. */
export const LONG_PRESS_SPEED = 2

/** Minimum seconds behind live edge before 2x long-press acceleration is allowed on a stream. */
export const LIVE_EDGE_MARGIN_SEC = 5

/** Seconds behind live edge at which an active 2x long-press stops so playback does not run past live. */
export const LIVE_EDGE_STOP_SEC = 1.5

/** Maximum window after pointer release during which a trailing click or touch contextmenu is absorbed. */
export const CLICK_SUPPRESS_MS = 400

export type SpeedBoostEligibility = {
  enabled: boolean
  paused: boolean
  ended: boolean
  currentRate: number
  isLive?: boolean
  behindLiveEdgeSec?: number
}

/** Whether starting a 2x long-press hold is valid for the player's current playback state. */
export const canStartSpeedBoost = ({
  enabled,
  paused,
  ended,
  currentRate,
  isLive = false,
  behindLiveEdgeSec,
}: SpeedBoostEligibility): boolean =>
  enabled
  && !paused
  && !ended
  && Number.isFinite(currentRate)
  && currentRate > 0
  && currentRate < LONG_PRESS_SPEED
  && (!isLive || (behindLiveEdgeSec !== undefined && behindLiveEdgeSec > LIVE_EDGE_MARGIN_SEC))

/** Whether pointer movement exceeded `slop` CSS pixels from the press origin. */
export const exceededMoveSlop = (
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
  slop = LONG_PRESS_MOVE_SLOP_PX,
): boolean => Math.hypot(currentX - startX, currentY - startY) > slop

type LongPressSpeedState = {
  enabled: boolean
  isLive?: boolean
  behindLiveEdgeSec?: number
}

export type LongPressControllerOptions = {
  getVideo: () => HTMLVideoElement | null
  getState: () => LongPressSpeedState
  isEligibleTarget: (target: EventTarget | null) => boolean
  onBoostChange: (boosted: boolean) => void
  eventWindow?: Window
  eventDocument?: Document
}

/**
 * Coordinates pointer hold detection, temporary 2x playback rate application, restoration on release or interruption,
 * and single-click / touch-contextmenu suppression without touching persisted playback rate preferences.
 */
export const createLongPressSpeedController = ({
  getVideo,
  getState,
  isEligibleTarget,
  onBoostChange,
  eventWindow = window,
  eventDocument = document,
}: LongPressControllerOptions) => {
  let activePointerId: number | null = null
  let pointerType = ''
  let interruptedPointerId: number | null = null
  let interruptedPointerType = ''
  let startX = 0
  let startY = 0
  let delayTimer: ReturnType<typeof setTimeout> | undefined
  let boostActive = false
  let savedRate = 1
  let boundVideo: HTMLVideoElement | null = null
  let suppressClick = false
  let suppressClickTimer: ReturnType<typeof setTimeout> | undefined
  let suppressContextUntil = 0
  let windowListenersAttached = false
  let interruptedListenersAttached = false
  let touchListenersAttached = false
  let destroyed = false
  const touchPointers = new Set<number>()

  const clearDelayTimer = () => {
    if (delayTimer === undefined) return
    clearTimeout(delayTimer)
    delayTimer = undefined
  }

  const clearSuppressedClick = () => {
    suppressClick = false
    if (suppressClickTimer === undefined) return
    clearTimeout(suppressClickTimer)
    suppressClickTimer = undefined
  }

  const armSuppressedClick = () => {
    clearSuppressedClick()
    suppressClick = true
    suppressClickTimer = setTimeout(() => {
      suppressClick = false
      suppressClickTimer = undefined
    }, CLICK_SUPPRESS_MS)
  }

  const detachVideoListeners = () => {
    if (!boundVideo) return
    boundVideo.removeEventListener('pause', onVideoInterrupt)
    boundVideo.removeEventListener('ended', onVideoInterrupt)
    boundVideo.removeEventListener('ratechange', onVideoRateChange)
    boundVideo.removeEventListener('timeupdate', onVideoTimeUpdate)
    boundVideo = null
  }

  const detachTouchListeners = () => {
    if (!touchListenersAttached) return
    touchListenersAttached = false
    eventWindow.removeEventListener('pointerup', onTouchTrackerEnd)
    eventWindow.removeEventListener('pointercancel', onTouchTrackerEnd)
    eventWindow.removeEventListener('blur', onTouchTrackerClear)
  }

  function onTouchTrackerEnd(event: Event) {
    const pointer = event as PointerEvent
    touchPointers.delete(pointer.pointerId)
    if (touchPointers.size === 0) detachTouchListeners()
  }

  function onTouchTrackerClear() {
    touchPointers.clear()
    detachTouchListeners()
  }

  const trackTouchDown = (id: number) => {
    touchPointers.add(id)
    if (touchListenersAttached) return
    touchListenersAttached = true
    eventWindow.addEventListener('pointerup', onTouchTrackerEnd)
    eventWindow.addEventListener('pointercancel', onTouchTrackerEnd)
    eventWindow.addEventListener('blur', onTouchTrackerClear)
  }

  const detachInterruptedListeners = () => {
    if (!interruptedListenersAttached) return
    interruptedListenersAttached = false
    eventWindow.removeEventListener('pointerup', onInterruptedPointerEnd)
    eventWindow.removeEventListener('pointercancel', onInterruptedPointerEnd)
  }

  const clearInterruptedPointer = () => {
    interruptedPointerId = null
    interruptedPointerType = ''
    detachInterruptedListeners()
  }

  function onInterruptedPointerEnd(event: Event) {
    const pointer = event as PointerEvent
    if (interruptedPointerId === null || pointer.pointerId !== interruptedPointerId) return
    const heldType = interruptedPointerType
    clearInterruptedPointer()
    if (pointer.type === 'pointerup') {
      armSuppressedClick()
      if (heldType && heldType !== 'mouse') {
        suppressContextUntil = Date.now() + CLICK_SUPPRESS_MS
      }
    }
  }

  const detachWindowListeners = () => {
    if (!windowListenersAttached) return
    windowListenersAttached = false
    eventWindow.removeEventListener('pointermove', onPointerMove)
    eventWindow.removeEventListener('pointerup', onPointerEnd)
    eventWindow.removeEventListener('pointercancel', onPointerEnd)
    eventWindow.removeEventListener('blur', onWindowBlur)
    eventDocument.removeEventListener('visibilitychange', onVisibilityChange)
  }

  function endHold({ restore = true, suppressNextClick = false, fromPointerEnd = false }: { restore?: boolean, suppressNextClick?: boolean, fromPointerEnd?: boolean } = {}) {
    const wasBoostActive = boostActive
    const heldPointerId = activePointerId
    const heldPointerType = pointerType
    clearDelayTimer()
    detachWindowListeners()
    detachVideoListeners()
    activePointerId = null
    pointerType = ''
    boostActive = false

    if (wasBoostActive) {
      if (restore) {
        const video = getVideo()
        if (video && video.playbackRate === LONG_PRESS_SPEED) {
          video.playbackRate = savedRate
        }
      }
      if (fromPointerEnd) {
        if (heldPointerType && heldPointerType !== 'mouse') {
          suppressContextUntil = Date.now() + CLICK_SUPPRESS_MS
        }
        if (suppressNextClick) armSuppressedClick()
      } else if (!destroyed && heldPointerId !== null) {
        interruptedPointerId = heldPointerId
        interruptedPointerType = heldPointerType
        if (!interruptedListenersAttached) {
          interruptedListenersAttached = true
          eventWindow.addEventListener('pointerup', onInterruptedPointerEnd)
          eventWindow.addEventListener('pointercancel', onInterruptedPointerEnd)
        }
      }
      if (!destroyed) onBoostChange(false)
    }
  }

  function onVideoInterrupt() {
    endHold({ restore: true, suppressNextClick: false })
  }

  function onVideoRateChange() {
    const video = boundVideo
    if (!video || !boostActive) return
    // Yield cleanly if the user or Watch Together changed speed during the hold.
    if (video.playbackRate !== LONG_PRESS_SPEED) {
      endHold({ restore: false, suppressNextClick: false })
    }
  }

  function onVideoTimeUpdate() {
    if (!boostActive) return
    const state = getState()
    if (state.isLive && state.behindLiveEdgeSec !== undefined && state.behindLiveEdgeSec <= LIVE_EDGE_STOP_SEC) {
      endHold({ restore: true, suppressNextClick: false })
    }
  }

  function onPointerMove(event: Event) {
    const move = event as PointerEvent
    if (activePointerId === null || move.pointerId !== activePointerId) return
    if (move.pointerType === 'mouse' && move.buttons === 0) {
      endHold({ restore: true, suppressNextClick: boostActive, fromPointerEnd: true })
      return
    }
    if (!boostActive && exceededMoveSlop(startX, startY, move.clientX, move.clientY)) {
      endHold({ restore: true, suppressNextClick: false })
    }
  }

  function onPointerEnd(event: Event) {
    const pointer = event as PointerEvent
    if (activePointerId === null || pointer.pointerId !== activePointerId) return
    endHold({ restore: true, suppressNextClick: boostActive && pointer.type === 'pointerup', fromPointerEnd: true })
  }

  function onWindowBlur() {
    endHold({ restore: true, suppressNextClick: false })
  }

  function onVisibilityChange() {
    if (eventDocument.hidden) endHold({ restore: true, suppressNextClick: false })
  }

  const attachWindowListeners = () => {
    if (windowListenersAttached) return
    windowListenersAttached = true
    eventWindow.addEventListener('pointermove', onPointerMove)
    eventWindow.addEventListener('pointerup', onPointerEnd)
    eventWindow.addEventListener('pointercancel', onPointerEnd)
    eventWindow.addEventListener('blur', onWindowBlur)
    eventDocument.addEventListener('visibilitychange', onVisibilityChange)
  }

  const activateBoost = (expectedPointerId: number) => {
    delayTimer = undefined
    if (destroyed || activePointerId !== expectedPointerId || boostActive) return
    if (pointerType === 'touch' && touchPointers.size > 1) {
      endHold({ restore: true, suppressNextClick: false })
      return
    }
    const video = getVideo()
    const state = getState()
    if (!video || !canStartSpeedBoost({
      enabled: state.enabled,
      paused: video.paused,
      ended: video.ended,
      currentRate: video.playbackRate,
      isLive: state.isLive,
      behindLiveEdgeSec: state.behindLiveEdgeSec,
    })) {
      endHold({ restore: false, suppressNextClick: false })
      return
    }
    savedRate = video.playbackRate
    boostActive = true
    video.playbackRate = LONG_PRESS_SPEED
    boundVideo = video
    video.addEventListener('pause', onVideoInterrupt)
    video.addEventListener('ended', onVideoInterrupt)
    video.addEventListener('ratechange', onVideoRateChange)
    video.addEventListener('timeupdate', onVideoTimeUpdate)
    onBoostChange(true)
  }

  const onPointerDown = (event: PointerEvent) => {
    if (destroyed) return
    if (event.pointerType === 'touch') {
      trackTouchDown(event.pointerId)
      if (touchPointers.size > 1) {
        endHold({ restore: true, suppressNextClick: false })
        return
      }
    }
    if (event.isPrimary === false) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (event.ctrlKey || event.metaKey || event.altKey) return
    clearSuppressedClick()
    clearInterruptedPointer()
    if (!isEligibleTarget(event.target)) return

    const video = getVideo()
    const state = getState()
    if (!video || !canStartSpeedBoost({
      enabled: state.enabled,
      paused: video.paused,
      ended: video.ended,
      currentRate: video.playbackRate,
      isLive: state.isLive,
      behindLiveEdgeSec: state.behindLiveEdgeSec,
    })) {
      return
    }

    endHold({ restore: true, suppressNextClick: false, fromPointerEnd: true })
    clearSuppressedClick()
    clearInterruptedPointer()
    activePointerId = event.pointerId
    pointerType = event.pointerType || 'mouse'
    startX = event.clientX
    startY = event.clientY
    attachWindowListeners()
    const id = event.pointerId
    delayTimer = setTimeout(() => activateBoost(id), LONG_PRESS_DELAY_MS)
  }

  const consumeSuppressedClick = () => {
    if (!suppressClick) return false
    clearSuppressedClick()
    return true
  }

  const suppressesContextMenu = () =>
    (activePointerId !== null && pointerType !== 'mouse')
    || (interruptedPointerId !== null && interruptedPointerType !== 'mouse')
    || Date.now() < suppressContextUntil

  const cancel = (options?: { restore?: boolean }) => {
    endHold({ restore: options?.restore ?? true, suppressNextClick: false })
  }

  const destroy = () => {
    destroyed = true
    endHold({ restore: true, suppressNextClick: false, fromPointerEnd: true })
    clearSuppressedClick()
    clearInterruptedPointer()
    onTouchTrackerClear()
  }

  return {
    onPointerDown,
    consumeSuppressedClick,
    suppressesContextMenu,
    cancel,
    destroy,
  }
}
