import type { FrameGenStatus } from './frame-gen-host'

import { useEffect, useRef, useState } from 'preact/hooks'

import { FRAME_GEN_TARGET_FPS, fpsFromMediaTimes, frameGenSupported, needsFrameGen } from './frame-gen'

const IDLE: FrameGenStatus = { presenting: false, interpolating: false, outputFps: 0 }

// enough presented frames to tell 24, 25, 30, 50 and 60 fps apart
const FPS_SAMPLE_FRAMES = 16

/**
 * The frame rate the player knows for the playing variant, or else one measured from the frames the video presents
 * (a stream without a frame rate in its manifest).
 */
const useVideoFps = (video: HTMLVideoElement | null, videoKey: string, known: number | undefined, enabled: boolean): number | undefined => {
  const [measured, setMeasured] = useState<number | undefined>(undefined)
  const measure = enabled && known === undefined && Boolean(video) && frameGenSupported()
  useEffect(() => {
    setMeasured(undefined)
    if (!measure || !video) return
    const times: number[] = []
    let handle = 0
    const onFrame = (_now: number, metadata: VideoFrameCallbackMetadata) => {
      times.push(metadata.mediaTime)
      if (times.length >= FPS_SAMPLE_FRAMES) {
        const fps = fpsFromMediaTimes(times)
        times.length = 0
        if (fps !== undefined) {
          setMeasured(fps)
          return
        }
      }
      handle = video.requestVideoFrameCallback(onFrame)
    }
    handle = video.requestVideoFrameCallback(onFrame)
    // a seek starts the count again, so a jump never reads as a frame step
    const onSeeking = () => {
      times.length = 0
    }
    video.addEventListener('seeking', onSeeking)
    return () => {
      video.cancelVideoFrameCallback(handle)
      video.removeEventListener('seeking', onSeeking)
    }
  }, [video, videoKey, measure])
  return known ?? measured
}

export type FrameGenOverlayProps = {
  video: HTMLVideoElement | null
  /** Changes with each video, so a failure on one does not keep frame generation off for the next. */
  videoKey: string
  enabled: boolean
  fps: number | undefined
  playbackRate: number
  controlsVisible: boolean
}

/**
 * Frame generation (APP-1443): a canvas over the video that shows it at 60 fps with frames FlyHigh Engine generates
 * between the video's own, and a label saying so while the controls show. Renders nothing for a video at 60 fps, in
 * a browser without WebGPU, or once the engine failed on this video.
 */
export const FrameGenOverlay = ({ video, videoKey, enabled, fps, playbackRate, controlsVisible }: FrameGenOverlayProps) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [status, setStatus] = useState<FrameGenStatus>(IDLE)
  const [failedKey, setFailedKey] = useState<string | undefined>(undefined)
  const videoFps = useVideoFps(video, videoKey, fps, enabled)
  const wanted = enabled && failedKey !== videoKey && frameGenSupported() && needsFrameGen(videoFps, playbackRate)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!wanted || !video || !canvas) return
    let cancelled = false
    let dispose: (() => void) | undefined
    const failed = (error: unknown) => {
      if (cancelled) return
      console.warn('[ftube] frame generation stopped', error)
      setFailedKey(videoKey)
    }
    void import('./frame-gen-host')
      .then(async ({ FrameGenHost, loadFrameGenEngine }) => {
        const bundle = await loadFrameGenEngine()
        if (cancelled) return
        const host = new FrameGenHost(bundle, video, canvas, (next) => {
          if (!cancelled) setStatus(next)
        }, failed)
        dispose = () => host.dispose()
        host.start()
      })
      .catch(failed)
    return () => {
      cancelled = true
      dispose?.()
      setStatus(IDLE)
    }
  }, [wanted, video, videoKey])

  if (!wanted) return null
  return (
    <>
      <canvas
        ref={canvasRef}
        className='frame-gen-canvas'
        data-frame-gen-canvas='true'
        data-presenting={status.presenting ? 'true' : undefined}
        data-interpolating={status.interpolating ? 'true' : undefined}
        data-output-fps={status.outputFps || undefined}
        aria-hidden='true'
      />
      {status.interpolating && controlsVisible
        ? <span className='frame-gen-badge' data-frame-gen-badge='true'>{`Interpolated to ${FRAME_GEN_TARGET_FPS} fps`}</span>
        : undefined}
    </>
  )
}
