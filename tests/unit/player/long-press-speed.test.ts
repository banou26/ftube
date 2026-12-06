import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  canStartSpeedBoost,
  createLongPressSpeedController,
  exceededMoveSlop,
  LONG_PRESS_DELAY_MS,
  LONG_PRESS_MOVE_SLOP_PX,
  LONG_PRESS_SPEED,
} from '../../../src/player/long-press-speed'

class FakeVideo extends EventTarget {
  paused = false
  ended = false
  playbackRate = 1
}

class FakeWindow extends EventTarget {
  clearInterval = clearInterval
}

const createPointerEvent = (overrides: {
  pointerId?: number
  pointerType?: string
  button?: number
  buttons?: number
  clientX?: number
  clientY?: number
  isPrimary?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  target?: unknown
} = {}) => ({
  pointerId: 1,
  pointerType: 'mouse',
  button: 0,
  buttons: 1,
  clientX: 100,
  clientY: 100,
  isPrimary: true,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  target: null,
  ...overrides,
})

describe('long-press 2x speed helpers (APP-1317)', () => {
  it('allows speed boost only while playing under 2x and safely behind live edge', () => {
    expect(canStartSpeedBoost({
      enabled: true,
      paused: false,
      ended: false,
      currentRate: 1,
      isLive: false,
    })).toBe(true)

    expect(canStartSpeedBoost({
      enabled: true,
      paused: false,
      ended: false,
      currentRate: 1.5,
      isLive: false,
    })).toBe(true)

    expect(canStartSpeedBoost({
      enabled: false,
      paused: false,
      ended: false,
      currentRate: 1,
    })).toBe(false)

    expect(canStartSpeedBoost({
      enabled: true,
      paused: true,
      ended: false,
      currentRate: 1,
    })).toBe(false)

    expect(canStartSpeedBoost({
      enabled: true,
      paused: false,
      ended: true,
      currentRate: 1,
    })).toBe(false)

    expect(canStartSpeedBoost({
      enabled: true,
      paused: false,
      ended: false,
      currentRate: 2,
    })).toBe(false)

    expect(canStartSpeedBoost({
      enabled: true,
      paused: false,
      ended: false,
      currentRate: 2.5,
    })).toBe(false)

    expect(canStartSpeedBoost({
      enabled: true,
      paused: false,
      ended: false,
      currentRate: 1,
      isLive: true,
      behindLiveEdgeSec: 2,
    })).toBe(false)

    expect(canStartSpeedBoost({
      enabled: true,
      paused: false,
      ended: false,
      currentRate: 1,
      isLive: true,
      behindLiveEdgeSec: 12,
    })).toBe(true)
  })

  it('detects movement beyond move slop threshold', () => {
    expect(exceededMoveSlop(100, 100, 100 + LONG_PRESS_MOVE_SLOP_PX, 100)).toBe(false)
    expect(exceededMoveSlop(100, 100, 100 + LONG_PRESS_MOVE_SLOP_PX + 1, 100)).toBe(true)
    expect(exceededMoveSlop(100, 100, 108, 108)).toBe(true)
  })
})

describe('createLongPressSpeedController (APP-1317)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('accelerates to 2x after hold delay, restores exact prior rate on release, and suppresses trailing click', () => {
    const video = new FakeVideo()
    video.playbackRate = 1.25
    const win = new FakeWindow()
    const doc = new EventTarget()
    const boostedStates: boolean[] = []
    const behindLive = 20

    const controller = createLongPressSpeedController({
      getVideo: () => video as unknown as HTMLVideoElement,
      getState: () => ({ enabled: true, isLive: false, behindLiveEdgeSec: behindLive }),
      isEligibleTarget: (target) => target === video,
      onBoostChange: (boosted) => boostedStates.push(boosted),
      eventWindow: win as unknown as Window,
      eventDocument: doc as unknown as Document,
    })

    controller.onPointerDown(createPointerEvent({ target: video }) as unknown as PointerEvent)
    expect(video.playbackRate).toBe(1.25)
    expect(boostedStates).toEqual([])

    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS - 1)
    expect(video.playbackRate).toBe(1.25)

    vi.advanceTimersByTime(1)
    expect(video.playbackRate).toBe(LONG_PRESS_SPEED)
    expect(boostedStates).toEqual([true])

    win.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 1 }))
    expect(video.playbackRate).toBe(1.25)
    expect(boostedStates).toEqual([true, false])
    expect(controller.consumeSuppressedClick()).toBe(true)
    expect(controller.consumeSuppressedClick()).toBe(false)

    controller.destroy()
  })

  it('does not boost or suppress click when released before hold delay', () => {
    const video = new FakeVideo()
    const win = new FakeWindow()
    const doc = new EventTarget()
    const boostedStates: boolean[] = []

    const controller = createLongPressSpeedController({
      getVideo: () => video as unknown as HTMLVideoElement,
      getState: () => ({ enabled: true }),
      isEligibleTarget: (target) => target === video,
      onBoostChange: (boosted) => boostedStates.push(boosted),
      eventWindow: win as unknown as Window,
      eventDocument: doc as unknown as Document,
    })

    controller.onPointerDown(createPointerEvent({ target: video }) as unknown as PointerEvent)
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS - 50)
    win.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 1 }))
    vi.advanceTimersByTime(200)

    expect(video.playbackRate).toBe(1)
    expect(boostedStates).toEqual([])
    expect(controller.consumeSuppressedClick()).toBe(false)
    controller.destroy()
  })

  it('cancels pending hold when pointer moves past slop before delay', () => {
    const video = new FakeVideo()
    const win = new FakeWindow()
    const doc = new EventTarget()
    const controller = createLongPressSpeedController({
      getVideo: () => video as unknown as HTMLVideoElement,
      getState: () => ({ enabled: true }),
      isEligibleTarget: (target) => target === video,
      onBoostChange: () => {},
      eventWindow: win as unknown as Window,
      eventDocument: doc as unknown as Document,
    })

    controller.onPointerDown(createPointerEvent({ clientX: 50, clientY: 50, target: video }) as unknown as PointerEvent)
    win.dispatchEvent(Object.assign(new Event('pointermove'), { pointerId: 1, clientX: 70, clientY: 50, pointerType: 'mouse', buttons: 1 }))
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS + 50)

    expect(video.playbackRate).toBe(1)
    expect(controller.consumeSuppressedClick()).toBe(false)
    controller.destroy()
  })

  it('cancels on multi-touch and suppresses contextmenu for touch holds', () => {
    const video = new FakeVideo()
    const win = new FakeWindow()
    const doc = new EventTarget()
    const controller = createLongPressSpeedController({
      getVideo: () => video as unknown as HTMLVideoElement,
      getState: () => ({ enabled: true }),
      isEligibleTarget: (target) => target === video,
      onBoostChange: () => {},
      eventWindow: win as unknown as Window,
      eventDocument: doc as unknown as Document,
    })

    controller.onPointerDown(createPointerEvent({ pointerId: 1, pointerType: 'touch', target: video }) as unknown as PointerEvent)
    expect(controller.suppressesContextMenu()).toBe(true)
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS)
    expect(video.playbackRate).toBe(2)

    // A second finger cancels the hold immediately and restores rate.
    controller.onPointerDown(createPointerEvent({ pointerId: 2, pointerType: 'touch', isPrimary: false, target: video }) as unknown as PointerEvent)
    expect(video.playbackRate).toBe(1)

    win.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 1 }))
    win.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 2 }))
    controller.destroy()
  })

  it('restores rate on pause, window blur, visibilitychange, and stops near live edge; yields on external ratechange', () => {
    const video = new FakeVideo()
    const win = new FakeWindow()
    let hidden = false
    const doc = new EventTarget()
    Object.defineProperty(doc, 'hidden', { get: () => hidden })
    let behindLive = 10
    const controller = createLongPressSpeedController({
      getVideo: () => video as unknown as HTMLVideoElement,
      getState: () => ({ enabled: true, isLive: true, behindLiveEdgeSec: behindLive }),
      isEligibleTarget: (target) => target === video,
      onBoostChange: () => {},
      eventWindow: win as unknown as Window,
      eventDocument: doc as unknown as Document,
    })

    // Pause restores
    controller.onPointerDown(createPointerEvent({ target: video }) as unknown as PointerEvent)
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS)
    expect(video.playbackRate).toBe(2)
    video.paused = true
    video.dispatchEvent(new Event('pause'))
    expect(video.playbackRate).toBe(1)

    // Approaching live edge restores
    video.paused = false
    controller.onPointerDown(createPointerEvent({ pointerId: 2, target: video }) as unknown as PointerEvent)
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS)
    expect(video.playbackRate).toBe(2)
    behindLive = 1
    video.dispatchEvent(new Event('timeupdate'))
    expect(video.playbackRate).toBe(1)

    // External rate change (e.g. '>' key or speed menu) is never overwritten
    behindLive = 10
    controller.onPointerDown(createPointerEvent({ pointerId: 3, target: video }) as unknown as PointerEvent)
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS)
    expect(video.playbackRate).toBe(2)
    video.playbackRate = 2.5
    video.dispatchEvent(new Event('ratechange'))
    win.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 3 }))
    expect(video.playbackRate).toBe(2.5)

    // Blur & visibilitychange restore
    video.playbackRate = 1
    controller.onPointerDown(createPointerEvent({ pointerId: 4, target: video }) as unknown as PointerEvent)
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS)
    expect(video.playbackRate).toBe(2)
    hidden = true
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(video.playbackRate).toBe(1)

    controller.destroy()
  })

  it('restores rate on pointercancel without suppressing clicks and clears stale click suppression on fresh press', () => {
    const video = new FakeVideo()
    video.playbackRate = 1.5
    const win = new FakeWindow()
    const doc = new EventTarget()
    const boostedStates: boolean[] = []
    const controller = createLongPressSpeedController({
      getVideo: () => video as unknown as HTMLVideoElement,
      getState: () => ({ enabled: true }),
      isEligibleTarget: (target) => target === video,
      onBoostChange: (boosted) => boostedStates.push(boosted),
      eventWindow: win as unknown as Window,
      eventDocument: doc as unknown as Document,
    })

    // pointercancel during active boost restores pre-boost rate without click suppression
    controller.onPointerDown(createPointerEvent({ pointerId: 1, pointerType: 'touch', target: video }) as unknown as PointerEvent)
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS)
    expect(video.playbackRate).toBe(2)
    win.dispatchEvent(Object.assign(new Event('pointercancel'), { pointerId: 1 }))
    expect(video.playbackRate).toBe(1.5)
    expect(boostedStates).toEqual([true, false])
    expect(controller.consumeSuppressedClick()).toBe(false)

    // pointerup arms click suppression, and a new press clears it even if paused (early return before eligibility)
    controller.onPointerDown(createPointerEvent({ pointerId: 2, target: video }) as unknown as PointerEvent)
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS)
    expect(video.playbackRate).toBe(2)
    win.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 2 }))
    video.paused = true
    controller.onPointerDown(createPointerEvent({ pointerId: 3, target: video }) as unknown as PointerEvent)
    expect(controller.consumeSuppressedClick()).toBe(false)

    controller.destroy()
  })

  it('suppresses release click and touch contextmenu after mid-hold interruptions until pointerup, unless cleared by a new press', () => {
    const video = new FakeVideo()
    video.playbackRate = 1.25
    const win = new FakeWindow()
    const doc = new EventTarget()
    let behindLive = 12
    const boostedStates: boolean[] = []
    const controller = createLongPressSpeedController({
      getVideo: () => video as unknown as HTMLVideoElement,
      getState: () => ({ enabled: true, isLive: true, behindLiveEdgeSec: behindLive }),
      isEligibleTarget: (target) => target === video,
      onBoostChange: (boosted) => boostedStates.push(boosted),
      eventWindow: win as unknown as Window,
      eventDocument: doc as unknown as Document,
    })

    // 1. Live-edge stop mid-hold ends boost early, keeps touch contextmenu suppressed through pointerup, and suppresses release click.
    controller.onPointerDown(createPointerEvent({ pointerId: 10, pointerType: 'touch', target: video }) as unknown as PointerEvent)
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS)
    expect(video.playbackRate).toBe(2)
    behindLive = 1
    video.dispatchEvent(new Event('timeupdate'))
    expect(video.playbackRate).toBe(1.25)
    expect(controller.suppressesContextMenu()).toBe(true)

    vi.advanceTimersByTime(500)
    expect(controller.suppressesContextMenu()).toBe(true)
    win.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 10, pointerType: 'touch' }))
    expect(controller.suppressesContextMenu()).toBe(true)
    expect(controller.consumeSuppressedClick()).toBe(true)

    // 2. External ratechange mid-hold still suppresses the release click on pointerup.
    behindLive = 15
    controller.onPointerDown(createPointerEvent({ pointerId: 11, target: video }) as unknown as PointerEvent)
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS)
    video.playbackRate = 1.5
    video.dispatchEvent(new Event('ratechange'))
    win.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 11 }))
    expect(video.playbackRate).toBe(1.5)
    expect(controller.consumeSuppressedClick()).toBe(true)

    // 3. Pause mid-hold still suppresses the release click on pointerup.
    video.playbackRate = 1
    controller.onPointerDown(createPointerEvent({ pointerId: 12, target: video }) as unknown as PointerEvent)
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS)
    video.paused = true
    video.dispatchEvent(new Event('pause'))
    win.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 12 }))
    expect(video.playbackRate).toBe(1)
    expect(controller.consumeSuppressedClick()).toBe(true)

    // 4. Blur mid-hold followed by a fresh pointerdown clears the interrupted pointer so pointerup does not suppress a new click.
    video.paused = false
    controller.onPointerDown(createPointerEvent({ pointerId: 13, target: video }) as unknown as PointerEvent)
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS)
    win.dispatchEvent(new Event('blur'))
    video.paused = true
    controller.onPointerDown(createPointerEvent({ pointerId: 14, target: video }) as unknown as PointerEvent)
    win.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 13 }))
    expect(controller.consumeSuppressedClick()).toBe(false)

    expect(boostedStates).toEqual([true, false, true, false, true, false, true, false])
    controller.destroy()
  })
})
