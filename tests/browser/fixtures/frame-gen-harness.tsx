import { render } from 'preact'
import { useState } from 'preact/hooks'

import { FrameGenOverlay } from '../../../src/player/frame-gen-overlay'
import { playerStyle } from '../../../src/player/video-player'

export type FrameGenHarnessOptions = {
  /** The frame rate the player would know for the video; undefined makes the overlay measure it. */
  fps?: number
  enabled?: boolean
  controlsVisible?: boolean
}

const VIDEO_URL = '/tests/browser/fixtures/frame-gen-30fps.mp4'

const FrameGenHarness = ({ fps, enabled = true, controlsVisible = true }: FrameGenHarnessOptions) => {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  return (
    <div style={{ position: 'relative', width: '640px', height: '360px' }}>
      <div css={playerStyle} data-player-root>
        <video ref={setVideo} src={VIDEO_URL} muted loop playsInline autoPlay />
        <FrameGenOverlay
          video={video}
          videoKey='harness'
          enabled={enabled}
          fps={fps}
          playbackRate={1}
          controlsVisible={controlsVisible}
        />
      </div>
    </div>
  )
}

export const mountFrameGenHarness = (options: FrameGenHarnessOptions = {}) => {
  document.querySelector('[data-frame-gen-harness]')?.remove()
  const host = document.createElement('div')
  host.setAttribute('data-frame-gen-harness', 'true')
  host.style.cssText = 'position: fixed; inset: 0; z-index: 10000; background: #0f0f0f;'
  document.body.append(host)
  render(<FrameGenHarness {...options} />, host)
}
