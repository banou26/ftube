import { setMuted } from '@banou/ponyfill/media-element'

// A captured stream can acquire new tracks on a source change. A Web Audio source stays
// associated with the element even after disconnecting its gain node.
const singleUse = new WeakSet<HTMLMediaElement>()
export const keepForOneVideo = (video: HTMLMediaElement) => { singleUse.add(video) }

const prepare = () => {
  const video = document.createElement('video')
  video.playsInline = true
  setMuted(video, true)
  return video
}

/** One empty element waits for the next film so the same tap for sound reaches it too.
 * The previous element can take its place once its player has finished detaching. */
export const createVideoPool = () => {
  let spare: HTMLVideoElement | undefined
  return {
    take () {
      const video = spare
      spare = video ? undefined : prepare()
      return video ?? prepare()
    },
    retire (video: HTMLVideoElement) {
      if (singleUse.has(video) || video.isConnected || video.error || video.srcObject || video.hasAttribute('src')) return
      // A seek made before metadata survives load() and can otherwise seek the next video.
      video.currentTime = 0
      spare = video
    },
  }
}

export type VideoPool = ReturnType<typeof createVideoPool>
