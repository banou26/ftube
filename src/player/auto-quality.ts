import shaka from 'shaka-player/dist/shaka-player.dash-es2021'

import { autoCeiling } from './quality'

/** The share of lost pictures that says that the computer can't keep up. hls.js takes a fifth as well, dash.js 15%. */
const TOO_MANY_LOST = 0.2
const PICTURES_TO_TELL = 100

const sample = (video: HTMLVideoElement) => {
  const { totalVideoFrames, droppedVideoFrames } = video.getVideoPlaybackQuality()
  return { width: video.videoWidth, height: video.videoHeight, rate: video.playbackRate, totalVideoFrames, droppedVideoFrames }
}

/**
 * Shaka's own Auto, which goes no higher than the picture that fills its place on the screen. By itself it asks for one as wide and
 * as high as the whole element, and counts the bars beside a video as picture: on a phone of 1080x2400 held sideways it took 1440p,
 * at up to three times the data of the 1080p that fills it (measured 2026-12-26). Where the computer loses too many pictures since
 * the last choice, it takes smaller ones for the rest of the video.
 */
export const createAutoQuality = (): shaka.extern.AbrManager => {
  const manager = new shaka.abr.SimpleAbrManager()
  const own = {
    chooseVariant: manager.chooseVariant.bind(manager),
    configure: manager.configure.bind(manager),
    setMediaElement: manager.setMediaElement.bind(manager),
    setVariants: manager.setVariants.bind(manager),
    playbackRateChanged: manager.playbackRateChanged.bind(manager),
    stop: manager.stop.bind(manager),
  }
  let config: shaka.extern.AbrConfiguration
  let video: HTMLVideoElement | undefined
  let variants: shaka.extern.Variant[] = []
  let counted: ReturnType<typeof sample> | undefined
  let keepsUpWith = Infinity

  const countLost = (heights: number[], now: ReturnType<typeof sample>) => {
    const before = counted ??= { ...now, totalVideoFrames: 0, droppedVideoFrames: 0 }
    const pictures = now.totalVideoFrames - before.totalVideoFrames
    // Fast playback can ask for more frames than the screen can show. A sample spanning a switch also counts
    // buffered frames from the old size, so start fresh when the new picture actually reaches the screen.
    const resized = before.width > 0 && before.height > 0 && (now.width !== before.width || now.height !== before.height)
    if (now.rate > 1 || now.rate !== before.rate || resized || pictures < 0) {
      counted = now
      return
    }
    if (pictures < PICTURES_TO_TELL) return
    const lost = (now.droppedVideoFrames - before.droppedVideoFrames) / pictures
    counted = now
    const smaller = heights.filter(height => height < Math.min(now.width, now.height))
    // a tab that nobody sees loses them as well
    if (lost > TOO_MANY_LOST && smaller.length && document.visibilityState === 'visible') keepsUpWith = Math.min(keepsUpWith, Math.max(...smaller))
  }

  return Object.assign(manager, {
    configure: (next: shaka.extern.AbrConfiguration) => {
      config = next
      own.configure(next)
    },
    setMediaElement: (element: HTMLVideoElement) => {
      if (video !== element) counted = undefined
      video = element
      own.setMediaElement(element)
    },
    playbackRateChanged: (rate: number) => {
      // A brief speed-up can begin and end between two choices.
      if (video && counted?.rate !== rate) counted = sample(video)
      own.playbackRateChanged(rate)
    },
    setVariants: (next: shaka.extern.Variant[]) => {
      variants = next
      return own.setVariants(next)
    },
    // the next video comes to the same chooser, whose measure of the line it goes on with
    stop: () => {
      video = undefined
      counted = undefined
      keepsUpWith = Infinity
      own.stop()
    },
    // the size of the player, the screen it is on and the pictures to choose from can all have changed since the last choice
    chooseVariant: (preferFastSwitching?: boolean) => {
      // Shaka chooses once before it has the element, and knows the size of a browser's own small window by itself
      if (!config.restrictToElementSize || !video || document.pictureInPictureElement === video) return own.chooseVariant(preferFastSwitching)
      const pictures = variants.flatMap(variant => variant.video ? [{ width: variant.video.width ?? 0, height: variant.video.height ?? 0 }] : [])
      countLost(pictures.map(({ width, height }) => Math.min(width, height)), sample(video))
      const maxHeight = Math.min(keepsUpWith, autoCeiling(pictures, video))
      own.configure({ ...config, restrictToElementSize: false, restrictions: { ...config.restrictions, maxHeight } })
      const chosen = own.chooseVariant(preferFastSwitching)
      own.configure(config)
      return chosen
    },
  })
}
