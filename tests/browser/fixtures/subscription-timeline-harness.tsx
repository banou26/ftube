import type { FilterableVideo } from '../../../src/feeds/filter'
import type { SourceApi } from '../../../src/sources/types'

import { createSchema, createYoga } from 'graphql-yoga'
import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'

import { createCache } from '../../../src/graphql'
import { formatLocalDateInput } from '../../../src/routes/feed-channels-filter'
import SubscriptionsFeedPage, { HomeSubscriptionsFeed } from '../../../src/routes/feed-subscriptions'
import { resolvers } from '../../../src/worker/resolvers'
import typeDefs from '../../../src/worker/schema.gql?raw'

type Scenario = 'feed' | 'home' | 'channels' | 'guest'
const creator = (id: string) => ({ id, name: 'Studio ' + id })
const video = (id: string, publishedText?: string) => ({
  id, title: 'Video ' + id, channel: creator(id), badges: [], publishedText,
})
const post = (id: string, publishedText?: string) => ({
  id: 'post-' + id, author: creator(id), text: 'Journal ' + id, publishedText,
})

let release = () => {}
const calls = { pages: [] as string[], channels: [] as string[] }
const now = new Date()
/** Local dates for the fixture's native inputs without freezing the browser's scheduling clock. */
export const today = formatLocalDateInput(now.getTime())
export const yesterday = formatLocalDateInput(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime())

/** Keep the continuation pending until the test has changed the selected controls. */
export const releasePage = () => release()
/** Only the subscription browse and explicit creator checks are counted. */
export const requests = () => calls

/** Render the real signed-in feed over isolated, synthetic source pages. */
export const mountTimeline = (scenario: Scenario) => {
  const app = document.getElementById('app')
  if (app) {
    render(null, app)
    app.hidden = true
  }
  document.documentElement.dataset.engine = 'ready'
  const host = document.createElement('div')
  host.dataset.timelineHarness = scenario
  document.body.append(host)
  const wait = new Promise<void>(resolve => { release = resolve })
  const source = {
    session: async () => ({ signedIn: scenario !== 'guest', name: 'Viewer', handle: '@test', accounts: [] }),
    subscriptions: async (cursor?: string) => {
      calls.pages.push(cursor ?? 'first')
      if (scenario === 'channels') return { items: ['A', 'B', 'C', 'D'].map(id => video(id)), playlists: [] }
      if (cursor) {
        await wait
        return {
          items: [video('A', today), { ...video('C'), isShort: true }],
          posts: [post('A', today), { ...post('D'), attachedImage: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>' }],
          playlists: [],
        }
      }
      return {
        items: [video('A', today), { ...video('B', yesterday), isLive: true }],
        posts: [post('A', today), { ...post('B', yesterday), poll: { choices: [{ text: 'Guitar' }, { text: 'Piano' }] } }],
        playlists: [],
        cursor: scenario === 'feed' ? 'next' : undefined,
      }
    },
    communityPosts: async (id: string) => {
      calls.channels.push(id)
      if (id === 'B' && calls.channels.filter(channel => channel === id).length === 1) throw new Error('Unavailable')
      return { items: [post(id, '1 hour ago')] }
    },
  } as unknown as SourceApi
  const yoga = createYoga<{ source: SourceApi }>({
    graphqlEndpoint: '/graphql',
    schema: createSchema({ typeDefs, resolvers }),
  })
  const client = new Client({
    url: 'http://timeline.local/graphql',
    exchanges: [createCache(), fetchExchange],
    fetch: async (url, options) => yoga.handleRequest(new Request(url, options), { source }),
  })
  render(
    <Provider value={client}>
      {scenario === 'home'
        ? <HomeSubscriptionsFeed postsOnly matches={(item: FilterableVideo, isPost?: boolean) => !!isPost && item.channel?.id === 'B'} />
        : <SubscriptionsFeedPage />}
    </Provider>,
    host,
  )
}
