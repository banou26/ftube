import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { DEFAULT_SETTINGS } from '../../../src/settings'
import {
  compositeDimensions,
  createCompositePipController,
  drawCaptionsOnCanvas,
  exitCompositePip,
  HAND_OVER_MS,
  isAnyCompositePipActive,
  isVideoInCompositePip,
  subscribeCompositePip,
} from '../../../src/player/pip-composite'

type Listener = (event?: Event) => void

const makeEventTarget = () => {
  const listeners = new Map<string, Set<Listener>>()
  return {
    addEventListener: (type: string, listener: Listener) => {
      let set = listeners.get(type)
      if (!set) {
        set = new Set()
        listeners.set(type, set)
      }
      set.add(listener)
    },
    removeEventListener: (type: string, listener: Listener) => {
      listeners.get(type)?.delete(listener)
    },
    dispatchEvent: (event: Event) => {
      for (const listener of Array.from(listeners.get(event.type) ?? [])) listener(event)
      return true
    },
  }
}

type MockContext = CanvasRenderingContext2D & {
  __calls: { op: string, args: unknown[] }[]
  __fillStyles: string[]
  __shadowColors: string[]
}

const makeContext = (): MockContext => {
  const calls: { op: string, args: unknown[] }[] = []
  const fillStyles: string[] = []
  const shadowColors: string[] = []
  let fillStyle = ''
  let shadowColor = ''
  const ctx = {
    __calls: calls,
    __fillStyles: fillStyles,
    __shadowColors: shadowColors,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    shadowBlur: 0,
    get fillStyle () { return fillStyle },
    set fillStyle (value: string) {
      fillStyle = value
      fillStyles.push(value)
    },
    get shadowColor () { return shadowColor },
    set shadowColor (value: string) {
      shadowColor = value
      shadowColors.push(value)
    },
    save: () => { calls.push({ op: 'save', args: [] }) },
    restore: () => { calls.push({ op: 'restore', args: [] }) },
    beginPath: () => { calls.push({ op: 'beginPath', args: [] }) },
    roundRect: (...args: unknown[]) => { calls.push({ op: 'roundRect', args }) },
    fill: () => { calls.push({ op: 'fill', args: [fillStyle] }) },
    fillRect: (...args: unknown[]) => { calls.push({ op: 'fillRect', args: [...args, fillStyle] }) },
    drawImage: (...args: unknown[]) => { calls.push({ op: 'drawImage', args }) },
    fillText: (text: string, x: number, y: number) => {
      calls.push({ op: 'fillText', args: [text, x, y, fillStyle, shadowColor] })
    },
    measureText: (text: string) => ({ width: Array.from(text).length * 14 }),
  }
  return ctx as unknown as MockContext
}

const createEnv = (options: { captureStream?: boolean, mirrorReject?: boolean } = {}) => {
  const trackStop = vi.fn()
  const stream = { getTracks: () => [{ stop: trackStop }] }
  const createdCanvases: {
    width: number
    height: number
    context: MockContext
    getContextCalls: unknown[][]
    captureOrder: string[]
    captureStream: ReturnType<typeof vi.fn>
  }[] = []
  const createdMirrors: MockVideo[] = []

  const doc = {
    pictureInPictureEnabled: true,
    pictureInPictureElement: null as unknown,
    exitPictureInPicture: vi.fn(async () => {
      const prev = doc.pictureInPictureElement as MockVideo | null
      doc.pictureInPictureElement = null
      prev?.dispatchEvent(new Event('leavepictureinpicture'))
    }),
    body: {
      append: vi.fn((node: MockVideo) => { node.isConnected = true }),
    },
    createElement: (tag: string) => {
      if (tag === 'canvas') {
        const context = makeContext()
        const captureOrder: string[] = []
        const canvas = {
          width: 0,
          height: 0,
          ownerDocument: doc,
          context,
          getContextCalls: [] as unknown[][],
          captureOrder,
          getContext: (...args: unknown[]) => {
            canvas.getContextCalls.push(args)
            return context
          },
          captureStream: vi.fn(() => {
            captureOrder.push(context.__calls.length > 0 ? 'after-draw' : 'before-draw')
            return stream
          }),
        }
        createdCanvases.push(canvas)
        return canvas
      }
      if (tag === 'video') {
        const target = makeEventTarget()
        let paused = true
        const mirror: MockVideo = {
          ...target,
          muted: false,
          playsInline: false,
          dataset: {},
          style: { cssText: '', visibility: '' },
          srcObject: null,
          readyState: 4,
          isConnected: false,
          videoWidth: 1280,
          videoHeight: 720,
          ownerDocument: doc,
          get paused () { return paused },
          play: vi.fn(async () => {
            paused = false
            queueMicrotask(() => mirror.dispatchEvent(new Event('play')))
          }),
          pause: vi.fn(() => {
            paused = true
            mirror.dispatchEvent(new Event('pause'))
          }),
          remove: vi.fn(() => { mirror.isConnected = false }),
          requestPictureInPicture: vi.fn(async () => {
            if (options.mirrorReject) throw new Error('mirror denied')
            doc.pictureInPictureElement = mirror
            mirror.dispatchEvent(new Event('enterpictureinpicture'))
            return {}
          }),
        }
        createdMirrors.push(mirror)
        return mirror
      }
      throw new Error(`unexpected tag ${tag}`)
    },
  }

  class MockCanvasElement {}
  if (options.captureStream !== false) {
    ;(MockCanvasElement.prototype as { captureStream?: () => unknown }).captureStream = () => stream
  }
  class MockVideoElement {
    requestPictureInPicture () {
      return Promise.resolve({})
    }
  }

  vi.stubGlobal('document', doc)
  vi.stubGlobal('HTMLCanvasElement', MockCanvasElement)
  vi.stubGlobal('HTMLVideoElement', MockVideoElement)
  vi.stubGlobal('navigator', { mediaSession: { playbackState: 'none' } })
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})

  return { doc, createdCanvases, createdMirrors, trackStop }
}

type MockVideo = ReturnType<typeof makeEventTarget> & {
  muted: boolean
  playsInline: boolean
  dataset: Record<string, string>
  style: { cssText: string, visibility: string }
  srcObject: unknown
  readyState: number
  isConnected: boolean
  videoWidth: number
  videoHeight: number
  ownerDocument: unknown
  readonly paused: boolean
  play: ReturnType<typeof vi.fn>
  pause: ReturnType<typeof vi.fn>
  remove: ReturnType<typeof vi.fn>
  requestPictureInPicture: ReturnType<typeof vi.fn>
  disablePictureInPicture?: boolean
  textTracks?: EventTarget & Iterable<TextTrack>
}

const makeSourceVideo = (doc: unknown, width = 1280, height = 720) => {
  const target = makeEventTarget()
  let paused = false
  const tracks = Object.assign(makeEventTarget(), {
    items: [] as unknown[],
    [Symbol.iterator] () { return this.items[Symbol.iterator]() },
  })
  const video = {
    ...target,
    ownerDocument: doc,
    readyState: 4,
    videoWidth: width,
    videoHeight: height,
    disablePictureInPicture: false,
    style: { visibility: '' },
    textTracks: tracks,
    get paused () { return paused },
    play: vi.fn(async () => {
      paused = false
      video.dispatchEvent(new Event('play'))
    }),
    pause: vi.fn(() => {
      paused = true
      video.dispatchEvent(new Event('pause'))
    }),
    requestPictureInPicture: vi.fn(async () => {
      ;(doc as { pictureInPictureElement: unknown }).pictureInPictureElement = video
      video.dispatchEvent(new Event('enterpictureinpicture'))
      return {}
    }),
  }
  return video as unknown as HTMLVideoElement & {
    play: ReturnType<typeof vi.fn>
    pause: ReturnType<typeof vi.fn>
    requestPictureInPicture: ReturnType<typeof vi.fn>
  }
}

describe('compositeDimensions', () => {
  it('caps the longer edge at 1280 while keeping aspect ratio and even pixels', () => {
    expect(compositeDimensions(3840, 2160, false)).toEqual({ width: 1280, height: 720 })
    expect(compositeDimensions(1920, 1080, false)).toEqual({ width: 1280, height: 720 })
    expect(compositeDimensions(854, 480, false)).toEqual({ width: 854, height: 480 })
    expect(compositeDimensions(2160, 3840, true)).toEqual({ width: 720, height: 1280 })
    expect(compositeDimensions(1080, 1920, true)).toEqual({ width: 720, height: 1280 })
    expect(compositeDimensions(720, 1280, true)).toEqual({ width: 720, height: 1280 })
  })

  it('uses landscape or vertical fallbacks when intrinsic dimensions are zero', () => {
    expect(compositeDimensions(0, 0, false)).toEqual({ width: 1280, height: 720 })
    expect(compositeDimensions(0, 0, true)).toEqual({ width: 720, height: 1280 })
  })
})

describe('drawCaptionsOnCanvas', () => {
  it('draws single, dual, and wrapped CJK cues with position, size, background, and edge styles', () => {
    const ctx = makeContext()
    const video = {
      textTracks: [
        {
          mode: 'showing',
          activeCues: [
            { text: 'Hello world\nHola mundo' },
            { text: '長い日本語の字幕テスト文字列で折り返しを確認します'.repeat(4) },
          ],
        },
      ] as unknown as TextTrackList,
    }
    drawCaptionsOnCanvas(ctx, 1280, 720, video, {
      ...DEFAULT_SETTINGS,
      captionColor: 'Yellow',
      captionSize: 150,
      captionBackground: 'Black',
      captionBackgroundOpacity: 0.75,
      captionEdge: 'Outline',
      captionPosition: { x: 0.5, y: 0 },
    })

    const textCalls = ctx.__calls.filter(call => call.op === 'fillText')
    expect(textCalls.length).toBeGreaterThan(3)
    expect(textCalls[0]!.args[0]).toBe('Hello world')
    expect(textCalls[0]!.args[3]).toBe('rgba(255, 255, 0, 1)')
    expect(textCalls[0]!.args[2]).toBeLessThan(200)
    expect(ctx.__calls.some(call => call.op === 'roundRect' && call.args.length === 5)).toBe(true)
    expect(ctx.__fillStyles).toContain('rgba(8, 8, 8, 0.75)')
    expect(ctx.__shadowColors).toContain('rgba(34, 34, 34, 1)')
  })
})

describe('createCompositePipController', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    exitCompositePip()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('keeps alpha channel, paints before captureStream, hides source video, and keeps mirror playing across pause', async () => {
    const env = createEnv()
    const video = makeSourceVideo(env.doc, 1920, 1080)
    const onChange = vi.fn()
    const unsub = subscribeCompositePip(video, onChange)
    const controller = createCompositePipController({ video, isShort: false, adopt: true })

    expect(await controller.enter()).toBe(true)
    expect(env.createdCanvases).toHaveLength(1)
    const canvas = env.createdCanvases[0]!
    expect(canvas.getContextCalls).toEqual([['2d']])
    expect(canvas.captureOrder).toEqual(['after-draw'])
    expect(env.createdMirrors).toHaveLength(1)
    const mirror = env.createdMirrors[0]!
    expect(mirror.muted).toBe(true)
    expect(mirror.playsInline).toBe(true)
    expect(mirror.dataset.ftubePipMirror).toBe('true')
    expect(video.style.visibility).toBe('hidden')
    expect(isVideoInCompositePip(video)).toBe(true)
    expect(isAnyCompositePipActive()).toBe(true)
    expect(onChange).toHaveBeenCalled()

    // Pausing the real video updates mediaSession without pausing the mirror.
    const mirrorPausesBefore = mirror.pause.mock.calls.length
    video.pause()
    expect((navigator as { mediaSession: { playbackState: string } }).mediaSession.playbackState).toBe('paused')
    expect(mirror.pause.mock.calls.length).toBe(mirrorPausesBefore)

    // If the browser pauses the mirror directly, the real video pauses and the mirror silently resumes
    // without its queued play event resuming the real video.
    const videoPlaysBefore = video.play.mock.calls.length
    video.play()
    mirror.dispatchEvent(new Event('pause'))
    expect(video.paused).toBe(true)
    await Promise.resolve()
    await Promise.resolve()
    expect(video.play.mock.calls.length).toBe(videoPlaysBefore + 1)

    controller.exit()
    expect(video.style.visibility).toBe('')
    expect(isVideoInCompositePip(video)).toBe(false)
    expect(env.trackStop).toHaveBeenCalledTimes(1)
    expect(mirror.isConnected).toBe(false)
    unsub()
  })

  it('hands over seamlessly when outgoing destroys before incoming mounts, and closes after HAND_OVER_MS if un-adopted', async () => {
    const env = createEnv()
    const video1 = makeSourceVideo(env.doc, 1280, 720)
    const video2 = makeSourceVideo(env.doc, 720, 1280)
    const c1 = createCompositePipController({ video: video1, isShort: false, adopt: true })
    await c1.enter()
    const mirror = env.createdMirrors[0]!

    c1.destroy()
    expect(video1.style.visibility).toBe('')
    expect(env.doc.pictureInPictureElement).toBe(mirror)

    const c2 = createCompositePipController({ video: video2, isShort: true, adopt: true })
    expect(isVideoInCompositePip(video2)).toBe(true)
    expect(video2.style.visibility).toBe('hidden')
    vi.advanceTimersByTime(HAND_OVER_MS + 100)
    expect(env.doc.pictureInPictureElement).toBe(mirror)

    // Now destroy with nobody adopting: closes after HAND_OVER_MS.
    c2.destroy()
    expect(video2.style.visibility).toBe('')
    vi.advanceTimersByTime(HAND_OVER_MS + 10)
    expect(env.doc.pictureInPictureElement).toBeNull()
    expect(env.trackStop).toHaveBeenCalledTimes(1)
  })

  it('adopts cleanly when incoming mounts before outgoing destroys (stepping up in Shorts)', async () => {
    const env = createEnv()
    const slide2 = makeSourceVideo(env.doc, 720, 1280)
    const slide1 = makeSourceVideo(env.doc, 720, 1280)
    const c2 = createCompositePipController({ video: slide2, isShort: true, adopt: true })
    await c2.enter()
    const mirror = env.createdMirrors[0]!

    const c1 = createCompositePipController({ video: slide1, isShort: true, adopt: true })
    expect(slide2.style.visibility).toBe('')
    expect(slide1.style.visibility).toBe('hidden')
    expect(isVideoInCompositePip(slide1)).toBe(true)
    expect(env.doc.pictureInPictureElement).toBe(mirror)

    // Late destroy on slide2 must not affect slide1's adopted session.
    c2.destroy()
    expect(isVideoInCompositePip(slide1)).toBe(true)
    expect(env.doc.pictureInPictureElement).toBe(mirror)
    c1.exit()
  })

  it('keeps a paused source video paused across synchronous and microtask-queued boot mirror play events', async () => {
    for (const mode of ['sync', 'microtask'] as const) {
      const env = createEnv()
      const origCreateElement = env.doc.createElement
      env.doc.createElement = (tag: string) => {
        const el = origCreateElement(tag)
        if (tag === 'video') {
          const mirror = el as MockVideo
          mirror.play = vi.fn(async () => {
            if (mode === 'sync') mirror.dispatchEvent(new Event('play'))
            else queueMicrotask(() => mirror.dispatchEvent(new Event('play')))
          })
          // Wait for loadedmetadata tick on microtask case so mirror.play event arrives during/after boot.
          if (mode === 'microtask') {
            mirror.readyState = 0
            queueMicrotask(() => {
              mirror.readyState = 4
              mirror.dispatchEvent(new Event('loadedmetadata'))
            })
          }
        }
        return el
      }

      const video = makeSourceVideo(env.doc, 1280, 720)
      video.pause()
      const playCallsBefore = video.play.mock.calls.length
      const controller = createCompositePipController({ video, adopt: true })

      expect(await controller.enter()).toBe(true)
      await Promise.resolve()
      await Promise.resolve()
      expect(video.paused).toBe(true)
      expect(video.play.mock.calls.length).toBe(playCallsBefore)
      controller.exit()
      vi.unstubAllGlobals()
    }
  })

  it('falls back to direct video.requestPictureInPicture when captureStream is absent or mirror rejects', async () => {
    const noStreamEnv = createEnv({ captureStream: false })
    const v1 = makeSourceVideo(noStreamEnv.doc)
    const c1 = createCompositePipController({ video: v1, adopt: true })
    expect(await c1.enter()).toBe(true)
    expect(v1.requestPictureInPicture).toHaveBeenCalledTimes(1)
    exitCompositePip()

    const rejectEnv = createEnv({ mirrorReject: true })
    const v2 = makeSourceVideo(rejectEnv.doc)
    const c2 = createCompositePipController({ video: v2, adopt: true })
    expect(await c2.enter()).toBe(true)
    expect(v2.requestPictureInPicture).toHaveBeenCalledTimes(1)
    expect(rejectEnv.createdMirrors[0]!.isConnected).toBe(false)
    expect(rejectEnv.trackStop).toHaveBeenCalledTimes(1)
  })

  it('does not call fallback direct PiP when mirror.requestPictureInPicture rejects after destroy', async () => {
    const env = createEnv()
    let rejectPip!: (error: Error) => void
    const origCreate = env.doc.createElement
    env.doc.createElement = (tag: string) => {
      const el = origCreate(tag)
      if (tag === 'video') {
        ;(el as MockVideo).requestPictureInPicture = vi.fn(() => new Promise((_resolve, reject) => {
          rejectPip = reject
        }))
      }
      return el
    }
    const video = makeSourceVideo(env.doc)
    const controller = createCompositePipController({ video, adopt: true })
    const enterPromise = controller.enter()
    await Promise.resolve()
    await Promise.resolve()
    controller.destroy()
    rejectPip(new Error('rejected late'))
    expect(await enterPromise).toBe(false)
    expect(video.requestPictureInPicture).not.toHaveBeenCalled()
    expect(env.trackStop).toHaveBeenCalledTimes(1)
  })

  it('exits immediately without handover when shouldHandOver returns false', async () => {
    const env = createEnv()
    const video = makeSourceVideo(env.doc)
    let allowHandOver = false
    const controller = createCompositePipController({ video, adopt: true, shouldHandOver: () => allowHandOver })
    expect(await controller.enter()).toBe(true)
    const mirror = env.createdMirrors[0]!

    controller.destroy()
    expect(env.doc.pictureInPictureElement).toBeNull()
    expect(env.trackStop).toHaveBeenCalledTimes(1)
    expect(mirror.isConnected).toBe(false)
    allowHandOver = true
  })

  it('renders edge styles cleanly and avoids compounding alpha when captionOpacity is below 1', () => {
    const env = createEnv()
    const ctx = makeContext()
    const video = {
      textTracks: [{ mode: 'showing', activeCues: [{ text: 'Hello' }] }] as unknown as TextTrackList,
    }
    for (const edge of ['None', 'Drop Shadow', 'Raised', 'Depressed', 'Outline'] as const) {
      drawCaptionsOnCanvas(ctx, 1280, 720, video, { ...DEFAULT_SETTINGS, captionEdge: edge, captionOpacity: 1 })
    }
    const canvasesBefore = env.createdCanvases.length
    const alphaCtx = makeContext()
    const alphaOps: number[] = []
    Object.defineProperty(alphaCtx, 'globalAlpha', {
      get: () => 1,
      set: (value: number) => { alphaOps.push(value) },
    })
    drawCaptionsOnCanvas(alphaCtx, 1280, 720, video, { ...DEFAULT_SETTINGS, captionEdge: 'Outline', captionOpacity: 0.25 })
    expect(env.createdCanvases.length).toBe(canvasesBefore + 1)
    expect(alphaOps).toContain(0.25)
    expect(alphaCtx.__calls.filter(call => call.op === 'fillText')).toHaveLength(0)
    expect(alphaCtx.__calls.filter(call => call.op === 'drawImage')).toHaveLength(1)
    const scratch = env.createdCanvases.at(-1)!
    expect(scratch.context.__fillStyles).toContain('rgba(255, 255, 255, 1)')
  })

  it('keeps a short word on the same line as the trailing chunk of an overlong token', () => {
    const ctx = makeContext()
    const video = {
      textTracks: [{ mode: 'showing', activeCues: [{ text: `${'あ'.repeat(80)} ok` }] }] as unknown as TextTrackList,
    }
    drawCaptionsOnCanvas(ctx, 1280, 720, video, { ...DEFAULT_SETTINGS, captionEdge: 'None', captionSize: 100 })
    const texts = ctx.__calls.filter(call => call.op === 'fillText').map(call => String(call.args[0]))
    expect(texts.length).toBe(2)
    expect(texts[1]!.endsWith(' ok')).toBe(true)
  })

  it('removes listeners, clears repaint timers, and cancels animation frame on detach', async () => {
    const cancelRaf = vi.fn()
    const env = createEnv()
    vi.stubGlobal('cancelAnimationFrame', cancelRaf)
    const video = makeSourceVideo(env.doc)
    const removeSpy = vi.spyOn(video, 'removeEventListener')
    const controller = createCompositePipController({ video, adopt: true })
    expect(await controller.enter()).toBe(true)
    const mirror = env.createdMirrors[0]!
    const mirrorRemoveSpy = vi.spyOn(mirror, 'removeEventListener')

    controller.exit()
    expect(cancelRaf).toHaveBeenCalled()
    expect(removeSpy).toHaveBeenCalledWith('play', expect.any(Function))
    expect(removeSpy).toHaveBeenCalledWith('pause', expect.any(Function))
    expect(removeSpy).toHaveBeenCalledWith('seeked', expect.any(Function))
    expect(mirrorRemoveSpy).toHaveBeenCalledWith('play', expect.any(Function))
    expect(mirrorRemoveSpy).toHaveBeenCalledWith('pause', expect.any(Function))
    expect(mirrorRemoveSpy).toHaveBeenCalledWith('leavepictureinpicture', expect.any(Function))
    expect(vi.getTimerCount()).toBe(0)
  })
})
