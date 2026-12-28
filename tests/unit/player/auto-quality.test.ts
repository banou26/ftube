import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

import type { createAutoQuality, sharperAuto } from '../../../src/player/auto-quality'

// Shaka's own chooser, on a line that is fast enough for every picture
const CONFIG = {
  enabled: true,
  restrictToElementSize: true,
  restrictToScreenSize: false,
  ignoreDevicePixelRatio: false,
  useNetworkInformation: false,
  defaultBandwidthEstimate: 100_000_000,
  bandwidthDowngradeTarget: 0.95,
  bandwidthUpgradeTarget: 0.85,
  restrictions: { minWidth: 0, maxWidth: Infinity, minHeight: 0, maxHeight: Infinity, minPixels: 0, maxPixels: Infinity, minFrameRate: 0, maxFrameRate: Infinity, minBandwidth: 0, maxBandwidth: Infinity, minChannelsCount: 0, maxChannelsCount: Infinity },
  advanced: { minTotalBytes: 128_000, minBytes: 16_000, fastHalfLife: 2, slowHalfLife: 5 },
}
const audio = { channelsCount: 2 }
const sizes = [360, 480, 720, 1080, 1440, 2160].map((height, id) => ({ id, bandwidth: height * 1_000, audio, video: { width: Math.round(height * 16 / 9), height, frameRate: 30 } }))

let create: typeof createAutoQuality
let sharper: typeof sharperAuto
beforeEach(async () => {
  // Shaka's own rule for the size runs only where it can watch it
  const ResizeObserver = class { observe() {} disconnect() {} }
  const page = { devicePixelRatio: 1, getComputedStyle: () => ({ objectFit: 'contain' }), URL, ResizeObserver }
  vi.stubGlobal('window', page)
  vi.stubGlobal('ResizeObserver', ResizeObserver)
  vi.stubGlobal('document', { pictureInPictureElement: null, defaultView: page, visibilityState: 'visible' })
  const quality = await import('../../../src/player/auto-quality')
  create = quality.createAutoQuality
  sharper = quality.sharperAuto
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const player = (clientWidth: number, clientHeight: number) =>
  Object.assign(new EventTarget(), {
    clientWidth, clientHeight, playbackRate: 1, ownerDocument: document, getVideoPlaybackQuality: () => ({ totalVideoFrames: 0, droppedVideoFrames: 0 }),
  }) as unknown as HTMLVideoElement
const auto = (variants: object[], video?: HTMLVideoElement) => {
  const manager = create()
  manager.configure(CONFIG as never)
  if (video) manager.setMediaElement(video)
  manager.setVariants(variants as never)
  return { manager, height: () => manager.chooseVariant()?.video?.height }
}

it('takes the picture that fills the video, whatever bars are beside it, and follows the player\'s size', () => {
  const video = player(2400, 1080)
  const { height } = auto(sizes, video)
  expect(height()).toBe(1080)
  // theater in a wide window, whose height no picture has
  Object.assign(video, { clientHeight: 1024 })
  expect(height()).toBe(1080)
  Object.assign(video, { clientWidth: 640, clientHeight: 360 })
  expect(height()).toBe(360)
})

const playing = (height: number, frameRate = 30) => {
  const video = player(Math.round(height * 16 / 9), height)
  const variants = sizes.map(size => ({ ...size, video: { ...size.video, frameRate } }))
  const chooser = auto(variants, video)
  let totalVideoFrames = 0, droppedVideoFrames = 0
  const after = (pictures: number, lost: number, videoHeight: number, playbackRate = 1) => {
    totalVideoFrames += pictures
    droppedVideoFrames += lost
    Object.assign(video, {
      videoWidth: Math.round(videoHeight * 16 / 9), videoHeight, playbackRate,
      getVideoPlaybackQuality: () => ({ totalVideoFrames, droppedVideoFrames }),
    })
    return chooser.height()
  }
  return { after, video, manager: chooser.manager }
}

it.each([1.5, 2])('keeps 720p at %sx on a 60 fps video and starts a clean sample on return', (rate) => {
  const { after } = playing(720, 60)
  expect(after(480, 0, 720)).toBe(720)
  for (let i = 0; i < 8; i++) expect(after(480 * rate, 480 * (rate - 1), 720, rate)).toBe(720)
  // The last high-speed frames are in the counters when normal speed first reports.
  expect(after(480, 230, 720)).toBe(720)
  expect(after(480, 0, 720)).toBe(720)
  expect(after(480, 170, 720)).toBe(480)
})

it('keeps the normal 4K choice at double speed and ignores short bursts between Auto decisions', () => {
  const { after, video, manager } = playing(2160, 60)
  expect(after(300, 1, 2160)).toBe(2160)
  video.playbackRate = 2
  manager.playbackRateChanged(2)
  Object.assign(video, { getVideoPlaybackQuality: () => ({ totalVideoFrames: 900, droppedVideoFrames: 301 }) })
  video.playbackRate = 1
  manager.playbackRateChanged(1)
  expect(after(780, 300, 2160)).toBe(2160)
  expect(after(960, 480, 2160, 2)).toBe(2160)
})

it('does not charge a smaller picture for frames still buffered at the previous size', () => {
  const { after } = playing(720, 60)
  expect(after(480, 0, 720)).toBe(720)
  expect(after(480, 170, 720)).toBe(480)
  expect(after(240, 100, 480)).toBe(480)
  expect(after(240, 0, 480)).toBe(480)
  expect(after(240, 100, 480)).toBe(360)
})

it('takes smaller pictures, one step at a time, while the computer loses a good part of them', () => {
  const { after } = playing(1080)
  expect(after(240, 40, 1080)).toBe(1080)
  // too few of them to tell
  expect(after(40, 30, 1080)).toBe(1080)
  expect(after(200, 60, 1080)).toBe(720)
  // the ones it had loaded before still play
  expect(after(240, 80, 1080)).toBe(720)
  expect(after(240, 0, 720)).toBe(720)
  Object.assign(document, { visibilityState: 'hidden' })
  expect(after(240, 200, 720)).toBe(720)
  Object.assign(document, { visibilityState: 'visible' })
  expect(after(240, 80, 720)).toBe(480)
  expect(after(240, 240, 480)).toBe(480)
  expect(after(240, 240, 480)).toBe(360)
  expect(after(240, 240, 360)).toBe(360)
  // one goes back to a part in the larger size
  expect(after(240, 240, 1080)).toBe(360)
})

it('starts anew with the next video, which Shaka gives to the same chooser', () => {
  const lost = (droppedVideoFrames: number) =>
    ({ videoWidth: 1920, videoHeight: 1080, getVideoPlaybackQuality: () => ({ totalVideoFrames: 9_000, droppedVideoFrames }) })
  const { manager, height } = auto(sizes, Object.assign(player(1920, 1080), lost(9_000)))
  expect(height()).toBe(720)
  const next = player(1920, 1080)
  const begin = () => {
    manager.stop()
    manager.setMediaElement(next)
    manager.setVariants(sizes as never)
  }
  begin()
  expect(height()).toBe(1080)
  // as many as in the video before, and all of them this one's
  Object.assign(next, lost(4_500))
  expect(height()).toBe(720)
})

it('chooses before Shaka has the video, and sound without a picture', () => {
  expect(auto(sizes).height()).toBe(2160)
  const sound = [{ id: 1, bandwidth: 130_000, audio, video: null }]
  expect(auto(sound).manager.chooseVariant()).toBe(sound[0])
  expect(auto(sound, player(1280, 720)).manager.chooseVariant()).toBe(sound[0])
})

const preview = (height = 360, audioId = 1) => {
  const video = Object.assign(player(1280, 720), {
    currentTime: 2, readyState: 4, videoHeight: height, videoWidth: height * 16 / 9,
    buffered: { length: 1, start: () => 0, end: () => 18 },
  })
  const events = new EventTarget()
  const { abrFactory, abr } = sharper(video, () => ({ height, width: height * 16 / 9, audioId }), events)
  const manager = abrFactory()
  const select = vi.fn()
  manager.configure({
    ...CONFIG, ...abr, advanced: { ...CONFIG.advanced, ...abr.advanced },
    clearBufferSwitch: false, safeMarginSwitch: 0, cacheLoadThreshold: 5, minTimeToSwitch: 0,
  } as never)
  manager.setMediaElement(video)
  manager.setVariants(sizes.map(size => ({ ...size, audio: { ...audio, id: 1 } })) as never)
  manager.init(select)
  manager.enable()
  const sample = (ms = 100, bytes = 48_000, type = 'video', duration = 2) =>
    manager.segmentDownloaded(ms, bytes, false, undefined, {
      stream: { type }, segment: { getStartTime: () => 0, getEndTime: () => duration },
    } as never)
  const suggest = () => {
    select.mockClear()
    manager.trySuggestStreams()
    return select.mock.lastCall
  }
  return { manager, video, sample, suggest, events, select }
}

it('replaces queued video once, on a measured upgrade with the same audio, and retains a playback margin', () => {
  const { manager, sample, suggest } = preview()
  sample()
  expect(suggest()).toEqual([expect.objectContaining({ video: expect.objectContaining({ height: 720 }) }), true, 2])
  expect(suggest()?.[1]).toBe(false)
  manager.disable()
  expect(suggest()).toBeUndefined()
})

it('never clears from a bandwidth guess, tiny reads, audio, stale timing, or too little headroom', () => {
  const { sample, suggest } = preview()
  expect(suggest()).toBeUndefined()
  sample(0)
  sample(10, 100_000, 'audio')
  for (let i = 0; i < 10; i++) sample(10, 6_000)
  expect(suggest()).toBeUndefined()
  sample(400)
  expect(suggest()?.[1]).toBe(false)
  const fresh = preview()
  fresh.sample()
  vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 10_000)
  expect(fresh.suggest()?.[1]).toBe(false)
})

it('keeps time to download the overlapping segment and the next one before the first new keyframe', () => {
  const { sample, suggest, video } = preview()
  sample(300, 48_000, 'video', 5)
  video.currentTime = 13
  expect(suggest()?.[1]).toBe(false)
  video.currentTime = 2
  expect(suggest()?.[2]).toBeCloseTo(6.125)
})

it('waits for the measured segment to append and cuts just past the next buffered keyframe', async () => {
  const { manager, events, select, video } = preview()
  video.currentTime = 0.1
  const segmentIndex = { find: () => 0, get: () => ({ getEndTime: () => 5 }) }
  manager.segmentDownloaded(300, 48_000, true, undefined, {
    stream: { type: 'video', segmentIndex }, segment: { getStartTime: () => 5, getEndTime: () => 10 },
  } as never)
  events.dispatchEvent(Object.assign(new Event('segmentappended'), { contentType: 'audio' }))
  await Promise.resolve()
  expect(select).not.toHaveBeenCalled()
  events.dispatchEvent(Object.assign(new Event('segmentappended'), { contentType: 'video' }))
  await Promise.resolve()
  expect(select).toHaveBeenCalledTimes(1)
  expect(select.mock.lastCall?.[1]).toBe(true)
  expect(select.mock.lastCall?.[2]).toBeCloseTo(4.95)
})

it('keeps the viewport and Data Saver limits and adapts down after the early upgrade', () => {
  vi.stubGlobal('navigator', { connection: { saveData: true } })
  const { sample, suggest } = preview()
  sample()
  expect(suggest()?.[0].video.height).toBe(480)
  sample(2_000)
  expect(suggest()?.[0].video.height).toBe(360)
  expect(suggest()?.[1]).toBe(false)
})

it('requires a real resolution increase and the current audio stream', () => {
  for (const { sample, suggest } of [preview(720), preview(1080), preview(360, 2)]) {
    sample()
    expect(suggest()?.[1]).toBe(false)
  }
})

it('retains the buffer during a seek, while waiting, and across a gap too near the playhead', () => {
  const { video, sample, suggest } = preview()
  sample()
  Object.assign(video, { seeking: true })
  expect(suggest()?.[1]).toBe(false)
  Object.assign(video, { seeking: false, readyState: 2 })
  expect(suggest()?.[1]).toBe(false)
  Object.assign(video, { readyState: 4, buffered: { length: 2, start: (i: number) => i ? 6 : 0, end: (i: number) => i ? 18 : 4 } })
  expect(suggest()?.[1]).toBe(false)
  video.currentTime = 7
  video.playbackRate = 2
  expect(suggest()?.slice(1)).toEqual([true, 4])
})
