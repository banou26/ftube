import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

import type { createAutoQuality } from '../../../src/player/auto-quality'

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
beforeEach(async () => {
  // Shaka's own rule for the size runs only where it can watch it
  const ResizeObserver = class { observe() {} disconnect() {} }
  const page = { devicePixelRatio: 1, getComputedStyle: () => ({ objectFit: 'contain' }), URL, ResizeObserver }
  vi.stubGlobal('window', page)
  vi.stubGlobal('ResizeObserver', ResizeObserver)
  vi.stubGlobal('document', { pictureInPictureElement: null, defaultView: page })
  create = (await import('../../../src/player/auto-quality')).createAutoQuality
})
afterEach(() => vi.unstubAllGlobals())

const player = (clientWidth: number, clientHeight: number) =>
  Object.assign(new EventTarget(), { clientWidth, clientHeight, ownerDocument: document }) as unknown as HTMLVideoElement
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

it('chooses before Shaka has the video, and sound without a picture', () => {
  expect(auto(sizes).height()).toBe(2160)
  const sound = [{ id: 1, bandwidth: 130_000, audio, video: null }]
  expect(auto(sound).manager.chooseVariant()).toBe(sound[0])
  expect(auto(sound, player(1280, 720)).manager.chooseVariant()).toBe(sound[0])
})
