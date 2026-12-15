import type { ChannelShelf } from '../../../src/generated/graphql'

import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'

import { ExplorePage } from '../../../src/routes/explore'
import { EXPLORE_CHANNELS } from '../../../src/routes/explore-shelves'
import { updateSettings } from '../../../src/settings'

const video = (id: string) => ({ id, title: id, badges: [], durationSeconds: 300 })
const row = (title: string, ids: string[], extra: Partial<ChannelShelf> = {}): ChannelShelf => ({
  title, videos: ids.map(video), shorts: [], playlists: [], channels: [], games: [], posts: [], ...extra,
})

/** Independent topic responses let the spec fail one browse without disturbing the other rows. */
export const mountExplore = (noTrends: boolean) => {
  document.getElementById('app')!.hidden = true
  const host = document.createElement('div')
  host.dataset.exploreHarness = ''
  document.body.append(host)
  const channels: Record<string, ChannelShelf[]> = {
    [EXPLORE_CHANNELS.Music]: [
      row('New This Week', ['New release']),
      row('Dance playlists', [], { playlists: [{ id: 'PLdance', title: 'Dance music' }] }),
      row('Top Charts', [], { playlists: [{ id: 'PLcharts', title: 'Top songs' }] }),
      row('Artist On The Rise Trending', ['Trending song']),
    ],
    [EXPLORE_CHANNELS.Gaming]: [
      row('Featured', ['Game review']),
      row('Trending videos', Array.from({ length: 14 }, (_, i) => `Game ${i}`)),
      row('Trending Shorts', [], { shorts: [video('Game clip')] }),
    ],
    [EXPLORE_CHANNELS.Sports]: [row('Trending', ['Sports story'])],
    [EXPLORE_CHANNELS.News]: [row('Latest news posts', [], { posts: [{ id: 'post', text: 'Local news post' }] })],
    [EXPLORE_CHANNELS.Live]: [row('Live Now', ['Live video'])],
    [EXPLORE_CHANNELS.Learning]: [],
    [EXPLORE_CHANNELS['Fashion & Beauty']]: [row('Fashion Week', ['Fashion Week video'])],
  }
  let failLive = true
  const client = new Client({
    url: '/explore-harness',
    exchanges: [fetchExchange],
    preferGetMethod: false,
    fetch: async (_url, init) => {
      const { operationName, variables } = JSON.parse(init?.body as string)
      if (operationName === 'ChannelView') {
        if (variables.id === EXPLORE_CHANNELS.Live && failLive) {
          failLive = false
          return Response.json({ errors: [{ message: 'Only Live failed' }] })
        }
        const shelves = channels[variables.id]!.filter(shelf => !noTrends || !shelf.title.includes('Trending'))
        const message = variables.id === EXPLORE_CHANNELS.Learning ? 'This page is not available.' : null
        return Response.json({ data: { channel: { home: { shelves, message } } } })
      }
      if (operationName === 'HashtagPage' && variables.tag === 'technology') {
        return Response.json({ data: { hashtag: { items: [video('New processor'), { ...video('Chip Short'), isShort: true }] } } })
      }
      return Response.json({ data: { session: { signedIn: false, accounts: [] } } })
    },
  })
  render(<Provider value={client}><ExplorePage /></Provider>, host)
}

/** Use the app's preference store so an open page must respond without reloading. */
export const hideShorts = () => updateSettings({ hideShorts: true })
