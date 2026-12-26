import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'

import { createCache } from '../../../src/graphql'
import SearchPage from '../../../src/routes/search'

const AVATAR_DATA =
  'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="68" height="68"><circle cx="34" cy="34" r="34" fill="#3a86ff"/></svg>')
  // the size that a card of the channel asks for
  + '#=s68-c'
const THUMB_DATA =
  'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#222"/></svg>')

const answer = {
  search: {
    __typename: 'SearchPage',
    results: [
      {
        __typename: 'Channel',
        id: 'UC0GHeUcPxfNEZqbFyxy2frQ',
        name: 'TheFantasio974',
        avatar: AVATAR_DATA,
        handle: '@TheFantasio974',
        subscriberCountText: '1.55M subscribers',
        videoCountText: null,
        description: "Heureux d'avoir fait ce chemin avec vous.",
        isSubscribed: null,
        notificationLevel: null,
        isVerified: true,
        isVerifiedArtist: null,
      },
      {
        __typename: 'Video',
        id: 'Hb0lOOOmEjo',
        title: 'JDG réagis au drama de FANTA',
        inlinePlayerParams: null,
        description: null,
        descriptionSnippet: 'jdg #twitch #drama #clips #fanta',
        snippetRuns: null,
        thumbnail: THUMB_DATA,
        thumbnailSrcset: null,
        durationSeconds: 153,
        isMusic: null,
        viewCount: '213K',
        publishedText: '4y ago',
        isLive: null,
        isUpcoming: null,
        isShort: null,
        progressPercent: null,
        badges: [],
        channel: {
          __typename: 'Channel',
          id: 'UCCOyQtehLmHWKgDhuXSqyeg',
          name: 'Mamie twitch',
          avatar: AVATAR_DATA,
          isVerified: null,
          isVerifiedArtist: null,
        },
        chapters: null,
        chaptersTitle: null,
        verticalPoster: null,
        matchingChapter: null,
        byline: null,
        collaborators: null,
      },
      {
        __typename: 'Playlist',
        id: 'PL123FantaQuest',
        title: 'THE QUEST - Fanta et Bob Minecraft Adventure',
        thumbnail: THUMB_DATA,
        videoCountText: '25 videos',
        channel: {
          __typename: 'Channel',
          id: 'UC0GHeUcPxfNEZqbFyxy2frQ',
          name: 'TheFantasio974',
          avatar: AVATAR_DATA,
          isVerified: true,
          isVerifiedArtist: null,
        },
        pageLabel: null,
        mixVideoId: null,
        mixNames: null,
      },
    ],
    topic: null,
    refinements: [],
    correction: null,
    help: null,
    emptyNotice: null,
    cursor: null,
    unwatchedChip: false,
  },
}

const fetchAnswer = async (_url: RequestInfo | URL, init?: RequestInit) => {
  const { operationName } = JSON.parse(init?.body as string) as { operationName: string }
  return new Response(
    JSON.stringify({ data: operationName === 'SearchResults' ? answer : null }),
    { headers: { 'content-type': 'application/json' } },
  )
}

export const mountSearchChannels = () => {
  document.getElementById('app')!.hidden = true
  const host = document.createElement('div')
  host.setAttribute('data-search-channels-harness', '')
  document.body.append(host)
  const client = new Client({
    url: '/search-channels-harness',
    exchanges: [createCache(), fetchExchange],
    fetch: fetchAnswer,
    preferGetMethod: false,
  })
  render(
    <Provider value={client}>
      <SearchPage />
    </Provider>,
    host,
  )
}
