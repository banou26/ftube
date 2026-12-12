/** The frame rate frame generation brings a video up to (APP-1443). */
export const FRAME_GEN_TARGET_FPS = 60

/** A video this close below the target already counts as being at it: 59.94 fps is NTSC's 60. */
const AT_TARGET_FPS = FRAME_GEN_TARGET_FPS - 1

/**
 * Whether a video of `fps` frames a second, played at `rate`, gets in-between frames. A video at 60 fps is left as it
 * is, and so is a slower one played fast enough to show 60 frames a second already (30 fps at 2x). An unknown rate
 * gets nothing.
 */
export const needsFrameGen = (fps: number | undefined, rate = 1): boolean =>
  typeof fps === 'number' && Number.isFinite(fps) && fps > 0
  && fps < AT_TARGET_FPS
  && Number.isFinite(rate) && rate > 0
  && fps * rate < AT_TARGET_FPS

/** FlyHigh Engine runs on WebGPU and reads each frame as the video presents it. */
export const frameGenSupported = (): boolean =>
  typeof navigator !== 'undefined' && 'gpu' in navigator && Boolean(navigator.gpu)
  && typeof HTMLVideoElement !== 'undefined' && 'requestVideoFrameCallback' in HTMLVideoElement.prototype

/**
 * The most pixels a generated frame has. A larger video is generated at this size and scaled up on screen: its rings
 * of frames would otherwise take hundreds of megabytes of GPU memory (twenty 4K frames are 660 MB).
 */
export const FRAME_GEN_MAX_PIXELS = 1920 * 1080

/** The size frames of a `width` by `height` video are generated at: the video's own, or less with the same shape. */
export const frameGenSize = (width: number, height: number): { width: number, height: number } => {
  const pixels = width * height
  if (pixels <= FRAME_GEN_MAX_PIXELS) return { width, height }
  const scale = Math.sqrt(FRAME_GEN_MAX_PIXELS / pixels)
  // even sizes, as the engine's half-resolution passes expect
  return { width: Math.max(2, Math.floor(width * scale / 2) * 2), height: Math.max(2, Math.floor(height * scale / 2) * 2) }
}

/** The frame rate of a video from the media times of the frames it presented, or undefined for too few of them. */
export const fpsFromMediaTimes = (times: readonly number[]): number | undefined => {
  const steps: number[] = []
  for (let index = 1; index < times.length; index += 1) {
    const step = times[index]! - times[index - 1]!
    // a seek, a loop or a frame presented twice
    if (step > 0 && step < 0.5) steps.push(step)
  }
  if (steps.length < 8) return undefined
  steps.sort((a, b) => a - b)
  // the lower quartile: a frame the compositor dropped doubles a step, and nothing halves one
  return 1 / steps[Math.floor(steps.length / 4)]!
}
