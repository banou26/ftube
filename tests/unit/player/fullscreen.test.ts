import { requestFullscreen } from '@banou/ponyfill/fullscreen'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  exitFullscreenIfActive,
  getFullscreenElement,
  isPlayerFullscreen,
  isVideoFullscreen,
  subscribeFullscreen,
  togglePlayerFullscreen,
} from '../../../src/player/fullscreen'

type ListenerMap = Map<string, Set<EventListener>>

const makeTarget = () => {
  const listeners: ListenerMap = new Map()
  return {
    listeners,
    addEventListener (type: string, listener: EventListener) {
      let set = listeners.get(type)
      if (!set) {
        set = new Set()
        listeners.set(type, set)
      }
      set.add(listener)
    },
    removeEventListener (type: string, listener: EventListener) {
      listeners.get(type)?.delete(listener)
    },
    emit (type: string) {
      for (const listener of listeners.get(type) ?? []) listener({ type } as Event)
    },
  }
}

describe('player fullscreen helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('requests fullscreen on container when element fullscreen is enabled', async () => {
    const request = vi.fn().mockResolvedValue(undefined)
    const exit = vi.fn().mockResolvedValue(undefined)
    const doc = {
      fullscreenEnabled: true,
      fullscreenElement: null as Element | null,
      exitFullscreen: exit,
      querySelectorAll: () => [],
      ...makeTarget(),
    }
    const container = { ownerDocument: doc, requestFullscreen: request } as unknown as Element
    const video = { ...makeTarget(), ownerDocument: doc, webkitEnterFullscreen: vi.fn() } as unknown as HTMLVideoElement

    await togglePlayerFullscreen(container, video, doc as unknown as Document)
    expect(request).toHaveBeenCalledTimes(1)
    expect((video as unknown as { webkitEnterFullscreen: ReturnType<typeof vi.fn> }).webkitEnterFullscreen).not.toHaveBeenCalled()

    doc.fullscreenElement = container
    await togglePlayerFullscreen(container, video, doc as unknown as Document)
    expect(exit).toHaveBeenCalledTimes(1)
  })

  it('turns a phone to a wide video once it fills the screen, and not to a tall one', async () => {
    const steps: string[] = []
    const doc = {
      fullscreenEnabled: true,
      fullscreenElement: null as Element | null,
      // as on a computer, which cannot turn
      defaultView: { screen: { orientation: { lock: (to: string) => { steps.push(to); return Promise.reject(new Error('not on this device')) } } } },
      querySelectorAll: () => [],
      ...makeTarget(),
    }
    const container = { ownerDocument: doc, requestFullscreen: async () => { steps.push('full screen') } } as unknown as Element
    const open = (videoWidth: number, videoHeight: number) =>
      togglePlayerFullscreen(container, { ownerDocument: doc, videoWidth, videoHeight } as unknown as HTMLVideoElement, doc as unknown as Document)

    await open(1080, 1920)
    expect(steps.splice(0)).toEqual(['full screen'])
    await open(1920, 1080)
    expect(steps.splice(0)).toEqual(['full screen', 'landscape'])
    // held sideways already, it stays free to be turned back
    Object.assign(doc.defaultView.screen.orientation, { type: 'landscape-primary' })
    await open(1920, 1080)
    expect(steps).toEqual(['full screen'])
  })

  it('falls back synchronously to WebKit video fullscreen on iPhone Safari when element fullscreen is disabled', async () => {
    let mode: 'inline' | 'fullscreen' | 'picture-in-picture' = 'inline'
    const doc = {
      fullscreenEnabled: false,
      webkitFullscreenEnabled: false,
      fullscreenElement: null as Element | null,
      webkitFullscreenElement: null as Element | null,
      querySelectorAll: () => [video],
      ...makeTarget(),
    }
    const container = { ownerDocument: doc } as unknown as Element
    const setMode = vi.fn((next: 'inline' | 'fullscreen' | 'picture-in-picture') => {
      mode = next
    })
    const video = {
      ...makeTarget(),
      ownerDocument: doc,
      get webkitPresentationMode () {
        return mode
      },
      webkitSupportsPresentationMode: vi.fn((candidate: string) => candidate === 'fullscreen' || candidate === 'inline'),
      webkitSetPresentationMode: setMode,
    } as unknown as HTMLVideoElement

    await expect(requestFullscreen(container)).rejects.toMatchObject({ name: 'NotSupportedError' })

    const pending = togglePlayerFullscreen(container, video, doc as unknown as Document)
    expect(setMode).toHaveBeenCalledWith('fullscreen')
    await pending

    expect(isVideoFullscreen(video)).toBe(true)
    expect(isPlayerFullscreen(video, doc as unknown as Document)).toBe(true)
    expect(getFullscreenElement(doc as unknown as Document)).toBeNull()

    await togglePlayerFullscreen(container, video, doc as unknown as Document)
    expect(setMode).toHaveBeenLastCalledWith('inline')
    expect(isVideoFullscreen(video)).toBe(false)
  })

  it('treats WebKit picture-in-picture mode as not fullscreen', () => {
    const video = {
      webkitPresentationMode: 'picture-in-picture',
      webkitDisplayingFullscreen: true,
    } as unknown as HTMLVideoElement

    expect(isVideoFullscreen(video)).toBe(false)
  })

  it('uses native video fullscreen in the same tap even when the presentation picker refuses that mode', async () => {
    const doc = { fullscreenEnabled: false, webkitFullscreenEnabled: false } as unknown as Document
    const enter = vi.fn()
    const video = {
      ...makeTarget(),
      ownerDocument: doc,
      readyState: 4,
      webkitSupportsPresentationMode: (mode: string) => mode === 'picture-in-picture',
      webkitSetPresentationMode: vi.fn(),
      webkitSupportsFullscreen: true,
      webkitEnterFullscreen: enter,
    } as unknown as HTMLVideoElement
    const pending = togglePlayerFullscreen({} as Element, video, doc)
    expect(enter).toHaveBeenCalledOnce()
    await pending
  })

  it('tries the video if the page advertises fullscreen but refuses the player container', async () => {
    const doc = { fullscreenEnabled: true } as Document
    const enter = vi.fn()
    const video = { ...makeTarget(), ownerDocument: doc, webkitEnterFullscreen: enter } as unknown as HTMLVideoElement
    const container = {
      ownerDocument: doc, requestFullscreen: vi.fn().mockRejectedValue(new TypeError('container unsupported')),
    } as unknown as Element
    await togglePlayerFullscreen(container, video, doc)
    expect(enter).toHaveBeenCalledOnce()
  })

  it('does not expand a video that left the page while fullscreen was pending', async () => {
    const doc = { fullscreenEnabled: true } as Document
    const enter = vi.fn()
    const video = { ...makeTarget(), ownerDocument: doc, isConnected: false, webkitEnterFullscreen: enter } as unknown as HTMLVideoElement
    const container = {
      ownerDocument: doc, requestFullscreen: vi.fn().mockRejectedValue(new TypeError('container detached')),
    } as unknown as Element
    await expect(togglePlayerFullscreen(container, video, doc)).rejects.toThrow('container detached')
    expect(enter).not.toHaveBeenCalled()
  })

  it('supports legacy webkitEnterFullscreen when presentation mode is absent', async () => {
    let displaying = false
    const doc = {
      fullscreenEnabled: false,
      fullscreenElement: null as Element | null,
      querySelectorAll: () => [video],
      ...makeTarget(),
    }
    const enter = vi.fn(() => {
      displaying = true
    })
    const exit = vi.fn(() => {
      displaying = false
    })
    const video = {
      ...makeTarget(),
      ownerDocument: doc,
      get webkitDisplayingFullscreen () {
        return displaying
      },
      webkitEnterFullscreen: enter,
      webkitExitFullscreen: exit,
    } as unknown as HTMLVideoElement

    await togglePlayerFullscreen({} as Element, video, doc as unknown as Document)
    expect(enter).toHaveBeenCalledTimes(1)
    expect(isVideoFullscreen(video)).toBe(true)

    await togglePlayerFullscreen({} as Element, video, doc as unknown as Document)
    expect(exit).toHaveBeenCalledTimes(1)
    expect(isVideoFullscreen(video)).toBe(false)
  })

  it('subscribes and unsubscribes document and WebKit video fullscreen events', () => {
    const doc = makeTarget()
    const video = makeTarget()
    const onChange = vi.fn()

    const unsubscribe = subscribeFullscreen(
      onChange,
      video as unknown as HTMLVideoElement,
      doc as unknown as Document,
    )

    doc.emit('fullscreenchange')
    doc.emit('webkitfullscreenchange')
    video.emit('webkitbeginfullscreen')
    video.emit('webkitendfullscreen')
    video.emit('webkitpresentationmodechanged')
    expect(onChange).toHaveBeenCalledTimes(5)

    unsubscribe()
    doc.emit('fullscreenchange')
    video.emit('webkitbeginfullscreen')
    expect(onChange).toHaveBeenCalledTimes(5)
  })

  it('does not call exitFullscreen when document is undefined or not in fullscreen', async () => {
    const exit = vi.fn().mockResolvedValue(undefined)
    const doc = {
      fullscreenElement: null as Element | null,
      webkitFullscreenElement: null as Element | null,
      exitFullscreen: exit,
      querySelectorAll: () => [],
      ...makeTarget(),
    }

    await exitFullscreenIfActive(undefined)
    await exitFullscreenIfActive(doc as unknown as Document)
    expect(exit).not.toHaveBeenCalled()
  })

  it('awaits exitFullscreen when document fullscreen is active and resolves once cleared', async () => {
    let resolveExit!: () => void
    let finished = false
    const doc = {
      fullscreenElement: {} as Element | null,
      exitFullscreen: vi.fn(() => new Promise<void>((resolve) => { resolveExit = resolve })),
      querySelectorAll: () => [],
      ...makeTarget(),
    }

    const pending = exitFullscreenIfActive(doc as unknown as Document).then(() => { finished = true })
    await Promise.resolve()
    expect(doc.exitFullscreen).toHaveBeenCalledOnce()
    expect(finished).toBe(false)

    doc.fullscreenElement = null
    resolveExit()
    await pending
    expect(finished).toBe(true)
  })

  it('waits for webkitfullscreenchange or timeout when webkitExitFullscreen resolves before clearing', async () => {
    vi.useFakeTimers()
    try {
      let cleared = false
      const doc = {
        fullscreenElement: null as Element | null,
        webkitFullscreenElement: {} as Element | null,
        webkitExitFullscreen: vi.fn(),
        querySelectorAll: () => [],
        ...makeTarget(),
      }

      const pendingEvent = exitFullscreenIfActive(doc as unknown as Document).then(() => { cleared = true })
      await Promise.resolve()
      expect(doc.webkitExitFullscreen).toHaveBeenCalledTimes(1)
      expect(cleared).toBe(false)

      doc.webkitFullscreenElement = null
      doc.emit('webkitfullscreenchange')
      await pendingEvent
      expect(cleared).toBe(true)

      let timedOut = false
      doc.webkitFullscreenElement = {} as Element
      const pendingTimeout = exitFullscreenIfActive(doc as unknown as Document).then(() => { timedOut = true })
      await Promise.resolve()
      expect(timedOut).toBe(false)
      await vi.advanceTimersByTimeAsync(300)
      await pendingTimeout
      expect(timedOut).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('swallows exitFullscreen rejections so sign-in can still proceed', async () => {
    const doc = {
      fullscreenElement: {} as Element,
      exitFullscreen: vi.fn().mockRejectedValue(new Error('denied')),
      querySelectorAll: () => [],
      ...makeTarget(),
    }
    await expect(exitFullscreenIfActive(doc as unknown as Document)).resolves.toBeUndefined()
  })

  it('exits WebKit native video fullscreen via webkitSetPresentationMode', async () => {
    let mode: 'inline' | 'fullscreen' = 'fullscreen'
    const setMode = vi.fn((next: 'inline' | 'fullscreen') => { mode = next })
    const video = {
      get webkitPresentationMode () { return mode },
      webkitSetPresentationMode: setMode,
    } as unknown as HTMLVideoElement
    const doc = {
      fullscreenElement: null as Element | null,
      webkitFullscreenElement: null as Element | null,
      querySelectorAll: () => [video],
      ...makeTarget(),
    }

    await exitFullscreenIfActive(doc as unknown as Document)
    expect(setMode).toHaveBeenCalledWith('inline')
    expect(mode).toBe('inline')
  })
})
