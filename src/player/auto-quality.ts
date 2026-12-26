import shaka from 'shaka-player/dist/shaka-player.dash-es2021'

import { autoCeiling } from './quality'

/**
 * Shaka's own Auto, which goes no higher than the picture that fills its place on the screen. By itself it asks for one as wide and
 * as high as the whole element, and counts the bars beside a video as picture: on a phone of 1080x2400 held sideways it took 1440p,
 * at up to three times the data of the 1080p that fills it (measured 2026-12-26).
 */
export const createAutoQuality = (): shaka.extern.AbrManager => {
  const manager = new shaka.abr.SimpleAbrManager()
  const own = {
    chooseVariant: manager.chooseVariant.bind(manager),
    configure: manager.configure.bind(manager),
    setMediaElement: manager.setMediaElement.bind(manager),
    setVariants: manager.setVariants.bind(manager),
  }
  let config: shaka.extern.AbrConfiguration
  let video: HTMLVideoElement | undefined
  let variants: shaka.extern.Variant[] = []
  return Object.assign(manager, {
    configure: (next: shaka.extern.AbrConfiguration) => {
      config = next
      own.configure(next)
    },
    setMediaElement: (element: HTMLVideoElement) => {
      video = element
      own.setMediaElement(element)
    },
    setVariants: (next: shaka.extern.Variant[]) => {
      variants = next
      return own.setVariants(next)
    },
    // the size of the player, the screen it is on and the pictures to choose from can all have changed since the last choice
    chooseVariant: (preferFastSwitching?: boolean) => {
      // Shaka chooses once before it has the element, and knows the size of a browser's own small window by itself
      if (!config.restrictToElementSize || !video || document.pictureInPictureElement === video) return own.chooseVariant(preferFastSwitching)
      const pictures = variants.flatMap(variant => variant.video ? [{ width: variant.video.width ?? 0, height: variant.video.height ?? 0 }] : [])
      own.configure({ ...config, restrictToElementSize: false, restrictions: { ...config.restrictions, maxHeight: autoCeiling(pictures, video) } })
      const chosen = own.chooseVariant(preferFastSwitching)
      own.configure(config)
      return chosen
    },
  })
}
