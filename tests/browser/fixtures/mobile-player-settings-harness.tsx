import type { CaptionTrack, Storyboard } from '../../../src/frame/protocol'
import type { PlayerState } from '../../../src/player/use-player-state'

import { render } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'

import { PlayerControls } from '../../../src/player/controls'
import { updateSettings, useSetting } from '../../../src/settings'

const CAPTIONS: CaptionTrack[] = [
  { id: 'en', label: 'English', languageCode: 'en', auto: false, translatable: true },
]

const STORYBOARDS: Storyboard[] = []

const Harness = () => {
  const autoplay = useSetting('autoplay')
  const ambientMode = useSetting('ambientMode')
  const annotations = useSetting('annotations')
  const timedComments = useSetting('timedComments')
  const stableVolume = useSetting('stableVolume')
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  const [quality, setQuality] = useState<'auto' | number>('auto')
  const [playbackRate, setPlaybackRate] = useState(1)
  const [playerWidth, setPlayerWidth] = useState(() => Math.min(window.innerWidth, 960))
  const playerHeight = Math.round((playerWidth * 9) / 16)

  useEffect(() => {
    if (videoRef.current) setVideo(videoRef.current)
    const onResize = () => setPlayerWidth(Math.min(window.innerWidth, 960))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const state: PlayerState = {
    paused: true,
    ended: false,
    currentTime: 24,
    duration: 120,
    buffered: 80,
    volume: 1,
    muted: false,
    playbackRate,
    buffering: false,
    seeking: false,
    videoHeight: 1080,
  }

  return (
    <>
      <div
        data-mobile-player-settings-harness=''
        data-player-root=''
        style={{
          position: 'relative',
          width: `${playerWidth}px`,
          height: `${playerHeight}px`,
          background: '#000',
          containerType: 'inline-size',
          containerName: 'player',
        }}
      >
        <video ref={videoRef} width={playerWidth} height={playerHeight} muted playsInline style={{ width: '100%', height: '100%', display: 'block' }} />
        {video
          ? (
            <PlayerControls
              video={video}
              player={undefined}
              state={state}
              heights={[2160, 1080, 720, 480]}
              storyboards={STORYBOARDS}
              quality={quality}
              onQuality={setQuality}
              hasDrc
              stableVolume={stableVolume}
              onStableVolume={(value: boolean) => updateSettings({ stableVolume: value })}
              ambientMode={ambientMode}
              onAmbientMode={() => updateSettings({ ambientMode: !ambientMode })}
              annotations={annotations}
              onAnnotations={() => updateSettings({ annotations: !annotations })}
              timedComments={timedComments}
              onTimedComments={() => updateSettings({ timedComments: !timedComments })}
              captionTracks={CAPTIONS}
              caption={undefined}
              onCaption={() => {}}
              onToggleCaption={() => {}}
              theater='default'
              onTheater={() => {}}
              onNext={() => {}}
              autoplay={autoplay}
              onAutoplay={(value: boolean) => updateSettings({ autoplay: value })}
              onPlaybackRateChange={setPlaybackRate}
              visible
            />
          )
          : undefined}
      </div>
      <button
        type='button'
        data-underlying-target=''
        onClick={() => {
          const w = window as unknown as { __backdropLeakedClicks?: number }
          w.__backdropLeakedClicks = (w.__backdropLeakedClicks ?? 0) + 1
        }}
        style={{ display: 'block', width: '120px', height: '48px', margin: '16px 0 0 8px' }}
      >
        Behind backdrop
      </button>
    </>
  )
}

export const mountMobilePlayerSettingsHarness = () => {
  document.querySelector('[data-mobile-player-settings-host]')?.remove()
  document.querySelector('[data-mobile-player-settings-harness]')?.remove()
  const host = document.createElement('div')
  host.setAttribute('data-mobile-player-settings-host', 'true')
  document.body.prepend(host)
  const memory = memoryLocation({ path: '/watch?v=test', static: true })
  render(
    <Router hook={memory.hook}>
      <Harness />
    </Router>,
    host,
  )
}
