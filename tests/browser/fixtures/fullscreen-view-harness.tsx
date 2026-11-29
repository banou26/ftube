import type { Frame, FrameAside } from '../../../src/player/player-frame'
import type { SourceApi } from '../../../src/sources/types'

import { createSchema, createYoga } from 'graphql-yoga'
import { render } from 'preact'
import { useState } from 'preact/hooks'
import { Client, fetchExchange, Provider } from 'urql'

import { createCache } from '../../../src/graphql'
import { FullscreenView } from '../../../src/player/fullscreen-view'
import { FrameContext } from '../../../src/player/player-frame'
import { updateSettings } from '../../../src/settings'
import { resolvers } from '../../../src/worker/resolvers'
import typeDefs from '../../../src/worker/schema.gql?raw'

const createOfflineClient = () => {
  const source = {
    session: async () => ({ signedIn: false, accounts: [] }),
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

  const frame: Frame = {
    details: {
      videoId: 'fs-harness-video',
      title: 'Fullscreen Harness Video Title',
      likeStatus: null,
      commentsHidden: false,
      commentCountText: '12',
      videos: [
        {
          __typename: 'VideoSummary',
          id: 'related-fs-1',
          title: 'Next video in grid',
          thumbnail: null,
          thumbnailSrcset: null,
          durationSeconds: 185,
          durationText: '3:05',
          viewCount: 1200,
          viewCountText: '1.2K views',
          publishedText: '1 day ago',
          isLive: false,
          isShort: false,
          isUpcoming: false,
          channel: {
            __typename: 'ChannelRef',
            id: 'UC-rel-1',
            name: 'Related Channel',
            handle: '@related',
            avatar: null,
            isVerified: false,
            isVerifiedArtist: false,
          },
        },
      ],
      onOpen: () => {},
      chapters: [],
      chapter: 0,
    },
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

export const setShowFullscreenActions = (enabled: boolean) => {
  updateSettings({ showFullscreenActions: enabled })
}
