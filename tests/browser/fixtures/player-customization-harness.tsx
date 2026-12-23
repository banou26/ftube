import type { CaptionTrack, Storyboard } from '../../../src/frame/protocol'
import type { AudioLayoutState } from '../../../src/player/audio-layout'
import type { PlayerChapter } from '../../../src/player/chapters'
import type { HeatMarker } from '../../../src/player/heatmap'
import type { QualityOption } from '../../../src/player/quality'
import type { RepeatState } from '../../../src/player/repeat'
import type { SkipSegment } from '../../../src/player/sponsorblock'
import type { PlayerState } from '../../../src/player/use-player-state'

import { render } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'

import { PlayerControls } from '../../../src/player/controls'
import { isPipSupported } from '../../../src/player/pip'
import { updateSettings, useSetting } from '../../../src/settings'

const CHAPTERS: PlayerChapter[] = [
  { title: 'Opening', startSeconds: 0 },
  { title: 'Middle', startSeconds: 60 },
]

const CAPTIONS: CaptionTrack[] = [
  { id: 'en', label: 'English', languageCode: 'en', auto: false, translatable: true },
]

const AUDIO_TRACKS = [
  { id: 'en', label: 'English (Original)', original: true, autoDubbed: false, hasDrc: true },
  { id: 'ja', label: 'Japanese', original: false, autoDubbed: true, hasDrc: true },
]

type HarnessOptions = {
  audioLayout?: AudioLayoutState
  width?: number
  miniplayer?: boolean
  isLive?: boolean
  persist?: boolean
  storyboards?: Storyboard[]
  heatmap?: HeatMarker[]
  chapters?: PlayerChapter[]
  qualityOptions?: QualityOption[]
  playingHeight?: number
  playingFps?: number
  playingHdr?: boolean
  segments?: SkipSegment[]
}

const Harness = ({
  audioLayout,
  width = 900,
  miniplayer,
  isLive,
  persist,
  storyboards = [],
  heatmap,
  chapters = CHAPTERS,
  qualityOptions,
  playingHeight,
  playingFps,
  playingHdr,
  segments,
}: HarnessOptions) => {
  const autoplay = useSetting('autoplay')
  const ambientMode = useSetting('ambientMode')
  const annotations = useSetting('annotations')
  const timedComments = useSetting('timedComments')
  const stableVolume = useSetting('stableVolume')
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  const [audioTrackId, setAudioTrackId] = useState('en')
  const [channels, setChannels] = useState(audioLayout?.channels)
  const [quality, setQuality] = useState<'auto' | number>('auto')
  const [repeat, setRepeat] = useState<RepeatState>({ mode: 'off' })
  const [playbackRate, setPlaybackRate] = useState(1)
  const height = Math.round((width * 9) / 16)

  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    if (!isPipSupported(el)) {
      const webkitVideo = el as HTMLVideoElement & {
        webkitSupportsPresentationMode?: (mode: string) => boolean
        webkitSetPresentationMode?: (mode: string) => void
      }
      webkitVideo.webkitSupportsPresentationMode = (mode: string) => mode === 'picture-in-picture'
      webkitVideo.webkitSetPresentationMode = () => {}
    }
    el.addEventListener('ratechange', () => setPlaybackRate(el.playbackRate))
    setVideo(el)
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
    videoHeight: playingHeight,
    videoFps: playingFps,
  }
  const heights = qualityOptions ? qualityOptions.map(option => option.height) : [2160, 1080, 720]

  return (
    <div
      data-player-customization-harness=''
      data-player-root=''
      style={{
        position: 'relative',
        width: `${width}px`,
        height: `${height}px`,
        background: '#000',
        containerType: 'inline-size',
        containerName: 'player',
      }}
    >
      <video ref={videoRef} width={width} height={height} muted style={{ width: '100%', height: '100%', display: 'block' }} />
      {video
        ? (
          <PlayerControls
            video={video}
            miniplayer={miniplayer}
            docked={miniplayer}
            player={undefined}
            state={state}
            heights={heights}
            qualityOptions={qualityOptions}
            playingHdr={playingHdr}
            storyboards={storyboards}
            quality={quality}
            onQuality={setQuality}
            audioTracks={AUDIO_TRACKS}
            audioTrackId={audioTrackId}
            onAudioTrack={setAudioTrackId}
            audioLayouts={audioTrackId === 'en' && !stableVolume ? audioLayout?.layouts : undefined}
            audioChannelCount={channels}
            onAudioChannelCount={setChannels}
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
            onMiniplayer={() => {}}
            onNext={() => {}}
            autoplay={autoplay}
            onAutoplay={(value: boolean) => updateSettings({ autoplay: value })}
            chapters={chapters}
            heatmap={heatmap}
            segments={segments}
            repeat={isLive ? undefined : repeat}
            onRepeat={isLive ? undefined : setRepeat}
            onChapters={() => {}}
            isLive={isLive}
            persist={persist}
            visible
          />
        )
        : undefined}
    </div>
  )
}

export const mountPlayerCustomizationHarness = (options: HarnessOptions = {}) => {
  document.querySelector('[data-player-customization-harness]')?.remove()
  const host = document.createElement('div')
  host.setAttribute('data-player-customization-host', '')
  document.body.prepend(host)
  render(<Harness {...options} />, host)
}
