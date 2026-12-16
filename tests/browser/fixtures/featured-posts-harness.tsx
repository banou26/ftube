import { render } from 'preact'
import { cacheExchange, Client, fetchExchange, Provider } from 'urql'

import { ChannelPage } from '../../../src/routes/channel'

export const mountFeaturedPosts = (owner: boolean) => {
  document.documentElement.dataset.engine = 'ready'
  document.getElementById('app')!.hidden = true
  const host = document.createElement('div')
  host.setAttribute('data-featured-posts', '')
  document.body.append(host)
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (value: string) => { host.dataset.copied = value } },
  })
  const channel = { id: 'UCstudio', name: 'Featured studio', isOwnChannel: owner }
  const shelf = { videos: [], shorts: [], playlists: [], channels: [], games: [], posts: [] }
  const post = { id: 'new', author: channel, publishedText: '4 hours ago', text: 'A new update', actionsToken: 'new' }
  const ratings: string[] = []
  const client = new Client({
    url: '/featured-test',
    exchanges: [cacheExchange, fetchExchange],
    preferGetMethod: false,
    fetch: async (_url, init) => {
      const { operationName, variables } = JSON.parse(init?.body as string) as {
        operationName: string
        variables: { status: string, actionsToken: string }
      }
      const answer = (data: unknown, errors?: { message: string }[]) => new Response(JSON.stringify({ data, errors }), {
        headers: { 'content-type': 'application/json' },
      })
      if (operationName === 'Session') return answer({ session: { signedIn: true, accounts: [] } })
      if (operationName === 'ChannelView') {
        return answer({
          channel: {
            channel, tab: 'HOME', availableTabs: ['HOME', 'COMMUNITY'], sortOptions: [], filterOptions: [],
            videos: { items: [], playlists: [] },
            home: { shelves: [
              { ...shelf, title: 'Popular videos', videos: [{ id: 'clip', title: 'First video' }] },
              { ...shelf, title: 'Latest posts', url: '/channel/UCstudio/posts', posts: [post] },
              { ...shelf, title: 'News', expandable: true, posts: [{ ...post, id: 'older', text: 'Other update', actionsToken: null }] },
            ] },
          },
        })
      }
      if (operationName === 'RatePost') {
        ratings.push(variables.status)
        host.dataset.ratings = ratings.join(',')
        if (ratings.length === 1) {
          await new Promise<void>(resolve => { host.addEventListener('refuse', () => resolve(), { once: true }) })
          return answer(null, [{ message: 'Write refused' }])
        }
        return answer({ ratePost: { id: variables.actionsToken, likeStatus: variables.status } })
      }
      return answer(null)
    },
  })
  render(<Provider value={client}><ChannelPage id={channel.id} base='/channel/UCstudio' tab='HOME' /></Provider>, host)
}
