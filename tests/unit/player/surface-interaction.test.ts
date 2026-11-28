import { describe, expect, it } from 'vite-plus/test'

import {
  decideSurfaceClick,
  isExplicitNonTouchPointer,
  isRecentTouch,
  isTouchPointer,
  resolveSurfacePointerType,
  shouldAutoHideControlsOnLoad,
  shouldIgnoreHoverPointer,
  TOUCH_COMPAT_WINDOW_MS,
} from '../../../src/player/surface-interaction'

describe('player surface interaction', () => {
  it('identifies touch pointers, explicit non-touch pointers, and suppresses hover wake/leave only on touch', () => {
    expect(isTouchPointer('touch')).toBe(true)
    expect(isTouchPointer('mouse')).toBe(false)
    expect(isTouchPointer('pen')).toBe(false)
    expect(isTouchPointer(undefined)).toBe(false)

    expect(isExplicitNonTouchPointer('mouse')).toBe(true)
    expect(isExplicitNonTouchPointer('pen')).toBe(true)
    expect(isExplicitNonTouchPointer('touch')).toBe(false)
    expect(isExplicitNonTouchPointer('')).toBe(false)
    expect(isExplicitNonTouchPointer(undefined)).toBe(false)

    expect(shouldIgnoreHoverPointer('touch')).toBe(true)
    expect(shouldIgnoreHoverPointer('mouse')).toBe(false)
    expect(shouldIgnoreHoverPointer('pen')).toBe(false)

    expect(shouldAutoHideControlsOnLoad(query => ({ matches: query === '(pointer: coarse)' }))).toBe(true)
    expect(shouldAutoHideControlsOnLoad(query => ({ matches: query === '(hover: none)' }))).toBe(true)
    expect(shouldAutoHideControlsOnLoad(() => ({ matches: false }))).toBe(false)
    expect(shouldAutoHideControlsOnLoad(undefined)).toBe(false)
  })

  it('keeps slow touch taps and post-touchend synthetic clicks classified as touch while allowing immediate mouse/pen clicks', () => {
    expect(isRecentTouch(0, 1000)).toBe(false)
    expect(isRecentTouch(1000, 1000 + TOUCH_COMPAT_WINDOW_MS - 1)).toBe(true)
    expect(isRecentTouch(1000, 1000 + TOUCH_COMPAT_WINDOW_MS)).toBe(false)

    // Slow tap: touchend updated lastTouchTimestampMs at t = 2000, click arrives 900ms later.
    expect(resolveSurfacePointerType({
      touchGesture: true,
      lastTouchTimestampMs: 2000,
      eventPointerType: '',
      lastPointerType: '',
      now: 2900,
    })).toBe('touch')

    // Synthetic mouse-compat click arriving within TOUCH_COMPAT_WINDOW_MS after touchend even if pointermove cleared touchGesture.
    expect(resolveSurfacePointerType({
      touchGesture: false,
      lastTouchTimestampMs: 2000,
      eventPointerType: '',
      lastPointerType: '',
      now: 2900,
    })).toBe('touch')

    // Explicit mouse/pen click right after touch resolves to mouse/pen immediately.
    expect(resolveSurfacePointerType({
      touchGesture: false,
      lastTouchTimestampMs: 2000,
      eventPointerType: 'mouse',
      lastPointerType: '',
      now: 2050,
    })).toBe('mouse')
    expect(resolveSurfacePointerType({
      touchGesture: false,
      lastTouchTimestampMs: 2000,
      eventPointerType: 'pen',
      lastPointerType: '',
      now: 2050,
    })).toBe('pen')

    // Expired touch with empty eventPointerType falls back to lastPointerType.
    expect(resolveSurfacePointerType({
      touchGesture: false,
      lastTouchTimestampMs: 1000,
      eventPointerType: '',
      lastPointerType: 'mouse',
      now: 1000 + TOUCH_COMPAT_WINDOW_MS + 100,
    })).toBe('mouse')
  })

  it('reveals or hides controls on touch taps without toggling playback', () => {
    expect(decideSurfaceClick({
      pointerType: 'touch',
      activeAtPress: false,
      paused: false,
      settingsOpen: false,
      menuAtPress: false,
    })).toBe('show-controls')

    expect(decideSurfaceClick({
      pointerType: 'touch',
      activeAtPress: true,
      paused: false,
      settingsOpen: false,
      menuAtPress: false,
    })).toBe('hide-controls')

    expect(decideSurfaceClick({
      pointerType: 'touch',
      activeAtPress: true,
      paused: true,
      settingsOpen: false,
      menuAtPress: false,
    })).toBe('show-controls')

    expect(decideSurfaceClick({
      pointerType: 'touch',
      activeAtPress: true,
      paused: false,
      settingsOpen: true,
      menuAtPress: false,
    })).toBe('show-controls')
  })

  it('toggles playback on mouse, pen, or synthetic keyboard clicks unless dismissing a menu', () => {
    for (const pointerType of ['mouse', 'pen', '', undefined]) {
      expect(decideSurfaceClick({
        pointerType,
        activeAtPress: false,
        paused: false,
        settingsOpen: false,
        menuAtPress: false,
      })).toBe('toggle-play')
    }

    expect(decideSurfaceClick({
      pointerType: 'mouse',
      activeAtPress: true,
      paused: false,
      settingsOpen: false,
      menuAtPress: true,
    })).toBe('ignore')

    expect(decideSurfaceClick({
      pointerType: 'touch',
      activeAtPress: false,
      paused: false,
      settingsOpen: false,
      menuAtPress: true,
    })).toBe('ignore')
  })
})
