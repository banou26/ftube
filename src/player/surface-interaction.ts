export type SurfaceClickInput = {
  pointerType?: string
  activeAtPress: boolean
  paused: boolean
  settingsOpen: boolean
  menuAtPress: boolean
}

export type SurfaceClickAction = 'ignore' | 'toggle-play' | 'show-controls' | 'hide-controls'

/** Compatibility window after touch events during which synthetic clicks still count as touch input. */
export const TOUCH_COMPAT_WINDOW_MS = 1200

/** Returns whether a pointer event came from touch input, whose taps toggle controls rather than playback. */
export const isTouchPointer = (pointerType?: string) => pointerType === 'touch'

/** Returns whether a pointer type explicitly identifies a non-touch device such as mouse or pen. */
export const isExplicitNonTouchPointer = (pointerType?: string) => Boolean(pointerType && !isTouchPointer(pointerType))

/** Returns whether a touch gesture started or finished recently enough to own trailing compatibility events. */
export const isRecentTouch = (
  lastTouchTimestampMs: number,
  now: number,
  windowMs = TOUCH_COMPAT_WINDOW_MS,
) => lastTouchTimestampMs > 0 && now - lastTouchTimestampMs < windowMs

/** Resolves the effective pointer type for a surface click across native touch gestures and trailing synthetic clicks. */
export const resolveSurfacePointerType = (
  {
    touchGesture,
    lastTouchTimestampMs,
    eventPointerType,
    lastPointerType,
    now = Date.now(),
    windowMs = TOUCH_COMPAT_WINDOW_MS,
  }: {
    touchGesture: boolean
    lastTouchTimestampMs: number
    eventPointerType?: string
    lastPointerType: string
    now?: number
    windowMs?: number
  },
) => {
  if (touchGesture || isTouchPointer(eventPointerType)) return 'touch'
  if (isExplicitNonTouchPointer(eventPointerType)) return eventPointerType!
  if (isRecentTouch(lastTouchTimestampMs, now, windowMs)) return 'touch'
  return lastPointerType
}

/** Hover wake/hide only tracks non-touch pointers so a tap's move/leave cannot hide controls right away. */
export const shouldIgnoreHoverPointer = (pointerType?: string) => isTouchPointer(pointerType)

/** Initial controls auto-hide runs on touch-primary devices where no mouse activity wakes/hides the bar. */
export const shouldAutoHideControlsOnLoad = (matchMedia?: (query: string) => { matches: boolean }) =>
  Boolean(matchMedia?.('(pointer: coarse)').matches || matchMedia?.('(hover: none)').matches)

/**
 * Decides what tapping or clicking the video surface does: touch reveals hidden controls or hides visible
 * controls while playing (never pausing playback), whereas mouse/pen toggles play/pause.
 */
export const decideSurfaceClick = (
  { pointerType, activeAtPress, paused, settingsOpen, menuAtPress }: SurfaceClickInput,
): SurfaceClickAction => {
  if (menuAtPress) return 'ignore'
  if (isTouchPointer(pointerType)) {
    if (!activeAtPress) return 'show-controls'
    return !paused && !settingsOpen ? 'hide-controls' : 'show-controls'
  }
  return 'toggle-play'
}

const SPACE_TARGET_SELECTOR = 'select, summary, [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="checkbox"], [role="radio"], [role="option"], [role="combobox"], [role="dialog"] button, [data-song-note]'

/** Whether Space should activate the focused control instead of toggling player playback. */
export const isSpaceTarget = (target: EventTarget | null) => {
  const element = target as Element | null
  return Boolean(element && typeof element.closest === 'function' && element.closest(SPACE_TARGET_SELECTOR))
}

/** Whether keystrokes belong to an editable field rather than player shortcuts. */
export const isTypingTarget = (target: EventTarget | null) => {
  const element = target as HTMLElement | null
  return Boolean(element && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.isContentEditable))
}
