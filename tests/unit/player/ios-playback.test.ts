import { requestFullscreen } from '@banou/ponyfill/fullscreen'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { bindNativeTransitionResume } from '../../../src/player/ios-playback'

class Emitter {
  private readonly listeners = new Map<string, Set<EventListener>>()

  addEventListener (type: string, listener: EventListener) {
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add(listener)
  }

  removeEventListener (type: string, listener: EventListener) {
    this.listeners.get(type)?.delete(listener)
  }

  emit (type: string) {
    for (const listener of this.listeners.get(type) ?? []) listener({ type, timeStamp: Date.now() } as Event)
  }

  listenerCount () {
    let total = 0
    for (const set of this.listeners.values()) total += set.size
    return total
  }
}

const createHarness = (initialPaused = false) => {
  const videoEmitter = new Emitter()
  const docEmitter = new Emitter()
  const play = vi.fn().mockResolvedValue(undefined)
  const video = {
    paused: initialPaused,
    ended: false,
    webkitPresentationMode: 'inline',
    play,
    addEventListener: videoEmitter.addEventListener.bind(videoEmitter),
    removeEventListener: videoEmitter.removeEventListener.bind(videoEmitter),
    emit: videoEmitter.emit.bind(videoEmitter),
    present (mode: 'fullscreen' | 'inline' | 'picture-in-picture') {
      this.webkitPresentationMode = mode
      this.emit('webkitpresentationmodechanged')
    },
  }
  const doc = {
    hidden: false,
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: docEmitter.addEventListener.bind(docEmitter),
    removeEventListener: docEmitter.removeEventListener.bind(docEmitter),
    emit: docEmitter.emit.bind(docEmitter),
  }
  return { video, doc, play, videoEmitter, docEmitter }
}

describe('bindNativeTransitionResume', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1000)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    [600, 'webkitpresentationmodechanged'],
    [600, 'webkitbeginfullscreen'],
    [600, 'enterpictureinpicture'],
  ] as const)('resumes involuntary pause within %i ms of %s and retries once after 100ms', (within, event) => {
    const { video, doc, play } = createHarness()
    const controller = bindNativeTransitionResume({ video, doc })

    video.webkitPresentationMode = event === 'enterpictureinpicture' ? 'picture-in-picture' : 'fullscreen'
    video.emit(event)
    // a second word on the same transition cuts nothing short
    video.emit('webkitpresentationmodechanged')
    vi.advanceTimersByTime(within - 1)
    video.paused = true
    video.emit('pause')

    expect(play).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(100)
    expect(play).toHaveBeenCalledTimes(2)

    vi.advanceTimersByTime(500)
    expect(play).toHaveBeenCalledTimes(2)

    controller.destroy()
  })

  it.each([
    ['resumes exactly once when the native player pauses on close', -70, 1],
    ['resumes exactly once for a pause shortly after a swipe', 350, 1],
    ['resumes exactly once after a swipe closes the native player', 750, 1],
    ['keeps an earlier pause', -700, 0],
    ['keeps a pause immediately after closing', 50, 0],
  ] as const)('%s', async (_, pauseAt, plays) => {
    const { video, doc, play } = createHarness()
    const controller = bindNativeTransitionResume({ video, doc })
    const close = () => {
      video.present('inline')
      video.emit('webkitendfullscreen')
    }
    Object.assign(video, {
      ownerDocument: doc,
      isConnected: true,
      webkitEnterFullscreen () {
        video.present('fullscreen')
        video.emit('webkitbeginfullscreen')
      },
    })
    await requestFullscreen(video as unknown as HTMLVideoElement)
    vi.advanceTimersByTime(5_000)
    if (pauseAt >= 0) close()
    vi.advanceTimersByTime(Math.abs(pauseAt))
    video.paused = true
    video.emit('pause')
    if (pauseAt < 0) {
      vi.advanceTimersByTime(-pauseAt)
      close()
    }
    vi.advanceTimersByTime(3_100)
    expect(play).toHaveBeenCalledTimes(plays)
    controller.destroy()
  })

  it.each(['presentation', 'video-only'])('cancels a pending entry retry on a quick return from %s fullscreen', (api) => {
    const { video, play } = createHarness()
    const controller = bindNativeTransitionResume({ video })
    if (api === 'presentation') video.present('fullscreen')
    video.emit('webkitbeginfullscreen')
    video.paused = true
    video.emit('pause')
    expect(play).toHaveBeenCalledOnce()
    if (api === 'presentation') video.present('inline')
    video.emit('webkitendfullscreen')
    vi.advanceTimersByTime(500)
    expect(play).toHaveBeenCalledOnce()
    controller.destroy()
  })

  it('leaves a pause between inline mode and fullscreen exit to the fullscreen helper', () => {
    const { video, play } = createHarness()
    video.webkitPresentationMode = 'fullscreen'
    const controller = bindNativeTransitionResume({ video })
    video.present('inline')
    video.paused = true
    video.emit('pause')
    video.emit('webkitendfullscreen')
    vi.advanceTimersByTime(500)
    expect(play).not.toHaveBeenCalled()
    controller.destroy()
  })

  it.each(['enter', 'leave'])('keeps recovery when switching from fullscreen to picture in picture (%s)', (step) => {
    const { video, play } = createHarness()
    const controller = bindNativeTransitionResume({ video })
    video.present('fullscreen')
    video.present('picture-in-picture')
    video.emit('webkitendfullscreen')
    if (step === 'leave') {
      vi.advanceTimersByTime(5_000)
      video.present('inline')
    }
    video.paused = true
    video.emit('pause')
    expect(play).toHaveBeenCalledOnce()
    controller.destroy()
  })

  it.each([false, true])('keeps background recovery if hiding the tab closes fullscreen (explicit pause: %s)', (explicit) => {
    const { video, doc, play } = createHarness()
    const controller = bindNativeTransitionResume({ video, doc })
    video.present('fullscreen')
    vi.advanceTimersByTime(5_000)
    doc.hidden = true
    doc.emit('visibilitychange')
    video.present('inline')
    video.emit('webkitendfullscreen')
    vi.advanceTimersByTime(200)
    if (explicit) controller.markExplicitPause()
    video.paused = true
    video.emit('pause')
    expect(play).toHaveBeenCalledTimes(explicit ? 0 : 1)
    controller.destroy()
  })

  it('resumes involuntary pause within 600ms of visibilitychange(hidden) and ignores visible changes', () => {
    const { video, doc, play } = createHarness()
    const controller = bindNativeTransitionResume({ video, doc })

    doc.emit('visibilitychange')
    video.paused = true
    video.emit('pause')
    expect(play).not.toHaveBeenCalled()

    video.paused = false
    video.emit('playing')

    doc.hidden = true
    doc.visibilityState = 'hidden'
    doc.emit('visibilitychange')
    vi.advanceTimersByTime(200)
    video.paused = true
    video.emit('pause')
    expect(play).toHaveBeenCalledTimes(1)

    controller.destroy()
  })

  it('skips resume for markExplicitPause, steady-state pauses outside the window, and ended video', () => {
    const { video, doc, play } = createHarness()
    const controller = bindNativeTransitionResume({ video, doc })

    // Steady-state pause without a recent transition
    video.paused = true
    video.emit('pause')
    expect(play).not.toHaveBeenCalled()

    video.paused = false
    video.emit('playing')
    video.emit('webkitbeginfullscreen')
    vi.advanceTimersByTime(601)
    video.paused = true
    video.emit('pause')
    expect(play).not.toHaveBeenCalled()

    // Explicit pause even when followed by a transition
    video.paused = false
    video.emit('playing')
    controller.markExplicitPause()
    video.emit('webkitpresentationmodechanged')
    video.paused = true
    video.emit('pause')
    expect(play).not.toHaveBeenCalled()

    // Ended video during transition
    video.paused = false
    video.emit('playing')
    video.emit('webkitbeginfullscreen')
    video.ended = true
    video.paused = true
    video.emit('pause')
    expect(play).not.toHaveBeenCalled()

    controller.destroy()
  })

  it('cancels the pending retry timer on playing, markExplicitPause, and destroy, and detaches listeners', () => {
    for (const stop of ['playing', 'explicit', 'destroy'] as const) {
      const { video, doc, play, videoEmitter, docEmitter } = createHarness()
      const controller = bindNativeTransitionResume({ video, doc })

      video.emit('webkitbeginfullscreen')
      video.paused = true
      video.emit('pause')
      expect(play).toHaveBeenCalledTimes(1)

      if (stop === 'playing') {
        video.paused = false
        video.emit('playing')
      } else if (stop === 'explicit') {
        controller.markExplicitPause()
      } else {
        controller.destroy()
        expect(videoEmitter.listenerCount()).toBe(0)
        expect(docEmitter.listenerCount()).toBe(0)
      }

      vi.advanceTimersByTime(500)
      expect(play).toHaveBeenCalledTimes(1)

      if (stop === 'destroy') {
        video.paused = false
        video.emit('playing')
        video.emit('webkitbeginfullscreen')
        video.paused = true
        video.emit('pause')
        expect(play).toHaveBeenCalledTimes(1)
      } else {
        controller.destroy()
        expect(videoEmitter.listenerCount()).toBe(0)
        expect(docEmitter.listenerCount()).toBe(0)
      }
    }
  })

  it('does not auto-start a video that was already paused at bind time', () => {
    const { video, doc, play } = createHarness(true)
    const controller = bindNativeTransitionResume({ video, doc })

    video.emit('webkitbeginfullscreen')
    video.emit('pause')
    vi.advanceTimersByTime(200)
    expect(play).not.toHaveBeenCalled()

    controller.destroy()
  })

  it('skips the retry timer when playback unpauses or ends before retryMs elapses', () => {
    const first = createHarness()
    const firstController = bindNativeTransitionResume({ video: first.video, doc: first.doc })
    first.video.emit('webkitbeginfullscreen')
    first.video.paused = true
    first.video.emit('pause')
    expect(first.play).toHaveBeenCalledTimes(1)
    first.video.paused = false
    vi.advanceTimersByTime(200)
    expect(first.play).toHaveBeenCalledTimes(1)
    firstController.destroy()

    const second = createHarness()
    const secondController = bindNativeTransitionResume({ video: second.video, doc: second.doc })
    second.video.emit('webkitbeginfullscreen')
    second.video.paused = true
    second.video.emit('pause')
    expect(second.play).toHaveBeenCalledTimes(1)
    second.video.ended = true
    vi.advanceTimersByTime(200)
    expect(second.play).toHaveBeenCalledTimes(1)
    secondController.destroy()
  })
})
