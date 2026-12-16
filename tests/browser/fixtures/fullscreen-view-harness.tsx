import type { Frame, FrameAside } from '../../../src/player/player-frame'
import type { SourceApi } from '../../../src/sources/types'

import { css } from '@emotion/react'
import { createSchema, createYoga } from 'graphql-yoga'
import { render } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { Client, fetchExchange, Provider } from 'urql'

import { createCache } from '../../../src/graphql'
import { PlayerControls } from '../../../src/player/controls'
import { FullscreenView } from '../../../src/player/fullscreen-view'
import { FrameContext, PlayerFrame, useFrame, useFullscreenActions } from '../../../src/player/player-frame'
import { updateSettings } from '../../../src/settings'
import { resolvers } from '../../../src/worker/resolvers'
import typeDefs from '../../../src/worker/schema.gql?raw'

const createOfflineClient = (signedIn = false) => {
  const source = {
    session: async () => ({ signedIn, accounts: [] }),
    playlists: async () => ({ items: [], cursor: null }),
  } as unknown as SourceApi
  const yoga = createYoga<{ source: SourceApi }>({
    graphqlEndpoint: '/graphql',
    maskedErrors: false,
    schema: createSchema({ typeDefs, resolvers }),
  })
  return new Client({
    url: 'http://fullscreen-view-harness.local/graphql',
    exchanges: [createCache(), fetchExchange],
    fetch: async (input, init) => yoga.handleRequest(new Request(input, init), { source }),
  })
}

const Harness = ({ client }: { client: Client }) => {
  const [grid, setGrid] = useState(false)
  const [aside, setAside] = useState<FrameAside | undefined>(undefined)

  const details: Frame['details'] = {
    videoId: 'fs-harness-video',
    title: 'Fullscreen Harness Video Title',
    likeStatus: null,
    commentsHidden: false,
    commentCountText: '12',
    videos: [
      {
        __typename: 'Video',
        id: 'related-fs-1',
        title: 'Next video in grid',
        thumbnail: null,
        thumbnailSrcset: null,
        durationSeconds: 185,
        viewCount: '1.2K views',
        publishedText: '1 day ago',
        isLive: false,
        isShort: false,
        channel: {
          __typename: 'Channel',
          id: 'UC-rel-1',
          name: 'Related Channel',
          isVerified: false,
          isVerifiedArtist: false,
        },
      },
    ],
    onOpen: () => {},
    chapters: [],
    chapter: 0,
  }
  const frame: Frame = {
    details,
    actions: useFullscreenActions(details, true),
    fullscreen: true,
    grid,
    setGrid,
    aside,
    setAside,
  }

  return (
    <Provider value={client}>
      <div
        data-fullscreen-view-harness=''
        data-player-root=''
        style={{
          position: 'relative',
          width: '960px',
          height: '540px',
          background: '#000',
          overflow: 'hidden',
        }}
      >
        <div
          data-player-surface=''
          style={{
            position: 'absolute',
            inset: 0,
          }}
        >
          <FrameContext.Provider value={frame}>
            <FullscreenView shown settings={false} />
          </FrameContext.Provider>
        </div>
      </div>
    </Provider>
  )
}

export const mountFullscreenViewHarness = () => {
  document.querySelector('[data-fullscreen-view-host]')?.remove()
  const host = document.createElement('div')
  host.setAttribute('data-fullscreen-view-host', '')
  document.body.prepend(host)
  const client = createOfflineClient()
  render(<Harness client={client} />, host)
  return { updateSettings }
}

const theaterSurfaceStyle = css`
  position: absolute;
  inset: 0;
  background: #000;
`

const TheaterSurface = ({ withControls }: { withControls?: boolean }) => {
  const frame = useFrame()
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)

  useEffect(() => {
    setVideo(videoRef.current)
  }, [])

  return (
    <div css={theaterSurfaceStyle} data-player-surface='' data-player-root=''>
      <video ref={videoRef} width={960} height={540} muted style={{ width: '100%', height: '100%', display: 'block' }} />
      {withControls && video
        ? (
          <PlayerControls
            video={video}
            player={undefined}
            state={{
              paused: true,
              ended: false,
              currentTime: 24,
              duration: 120,
              buffered: 80,
              volume: 1,
              muted: false,
              playbackRate: 1,
              buffering: false,
              seeking: false,
            }}
            heights={[1080, 720]}
            storyboards={[{
              templateUrl: 'https://i.ytimg.com/sb/demo/storyboard3_L2/M$M.jpg',
              thumbnailWidth: 320,
              thumbnailHeight: 180,
              thumbnailCount: 120,
              intervalMs: 1_000,
              columns: 5,
              rows: 5,
              sheetCount: 5,
            }]}
            quality='auto'
            onQuality={() => {}}
            audioTracks={[]}
            audioTrackId=''
            captionTracks={[]}
            translationLanguages={[]}
            caption={undefined}
            onCaption={() => {}}
            onToggleCaption={() => {}}
            theater='fullscreen'
            onTheater={() => {}}
            visible
          />
        )
        : undefined}
      {frame?.fullscreenTheater && frame.view
        ? <frame.view.FullscreenActions shown settings={false} />
        : undefined}
    </div>
  )
}

let updateTheaterMode: ((enabled: boolean) => void) | undefined

const TheaterHarness = ({ client, initialEnabled, withControls }: { client: Client, initialEnabled: boolean, withControls?: boolean }) => {
  const [enabled, setEnabled] = useState(initialEnabled)
  updateTheaterMode = setEnabled
  const details: Frame['details'] = {
    videoId: 'fs-theater-video',
    title: 'Fullscreen Theater Harness Video',
    likeStatus: null,
    commentsHidden: false,
    commentCountText: '8',
    videos: [],
    onOpen: () => {},
    chapters: [],
    chapter: 0,
  }
  return (
    <Provider value={client}>
      <div
        data-fullscreen-theater-harness=''
        style={{
          position: 'relative',
          width: '960px',
          height: '540px',
          overflow: 'hidden',
        }}
      >
        <PlayerFrame details={details} fullscreenTheater={enabled}>
          <TheaterSurface withControls={withControls} />
        </PlayerFrame>
      </div>
    </Provider>
  )
}

export const mountFullscreenTheaterHarness = (options: boolean | { enabled?: boolean, signedIn?: boolean, withControls?: boolean } = true) => {
  const { enabled = true, signedIn = false, withControls = false } = typeof options === 'boolean' ? { enabled: options } : options
  const app = document.getElementById('app')
  if (app) app.hidden = true
  document.querySelector('[data-fullscreen-view-host]')?.remove()
  const host = document.createElement('div')
  host.setAttribute('data-fullscreen-view-host', '')
  document.body.prepend(host)
  const client = createOfflineClient(signedIn)
  render(<TheaterHarness client={client} initialEnabled={enabled} withControls={withControls} />, host)
  return { updateSettings }
}

export const setFullscreenTheater = (enabled: boolean) => {
  updateTheaterMode?.(enabled)
}

export const setShowFullscreenActions = (enabled: boolean) => {
  updateSettings({ showFullscreenActions: enabled })
}
