import { render } from 'preact'
import { cacheExchange, Client, fetchExchange, Provider } from 'urql'

import { Toasts } from '../../../src/components/ui/toast'
import { ChannelPage } from '../../../src/routes/channel'
import HomePage from '../../../src/routes/home'
import { markSubscriptionSeen } from '../../../src/subscriptions/seen'

const channel = { id: 'UCowner', name: 'A creator', isSubscribed: true }
const upload = (id: string, title: string, publishedText = '2 hours ago') => ({
  id, title, publishedText, badges: [], channel, durationSeconds: 90,
})
const grid = upload('initial', 'Ordinary recommendation')
const items = Array.from({ length: 9 }, (_, index) => upload(`new${index}`, `Recent upload ${index}`))

/** Separate clients model the app's account switch, which reloads the active viewer and its cache. */
export const mountMissedShelf = (mode: 'normal' | 'guest' | 'paused' | 'empty' | 'slow') => {
  document.documentElement.dataset.engine = 'ready'
  document.getElementById('app')!.hidden = true
  const host = document.createElement('div')
  host.setAttribute('data-missed-test', '')
  // Home's sticky filters use the fixed header inset provided by App's .content wrapper.
  host.style.paddingTop = 'var(--header-height)'
  host.style.paddingBottom = 'var(--phone-bar-height, 0px)'
  document.body.append(host)
  markSubscriptionSeen(channel.id, Date.now() - 3 * 3_600_000)
  const calls: string[] = []
  const clientFor = (account: string) => new Client({
    url: '/missed-test',
    exchanges: [cacheExchange, fetchExchange],
    preferGetMethod: false,
    fetch: async (_url, init) => {
      const { operationName } = JSON.parse(init?.body as string) as { operationName: string }
      calls.push(operationName)
      host.dataset.calls = calls.join(',')
      const answer = (data: unknown) => new Response(JSON.stringify({ data }), { headers: { 'content-type': 'application/json' } })
      if (operationName === 'Session') return answer({
        session: { signedIn: mode !== 'guest', accounts: [{ authUser: account, selected: true }] },
      })
      if (operationName === 'HomeFeed') return answer({ home: { newsShelves: [], items: [grid], shorts: [], chips: [], cursor: null } })
      if (operationName === 'HistoryPause') return answer({ history: { isPaused: mode === 'paused' } })
      if (operationName === 'SubscriptionsFeed') {
        if (mode === 'slow' && account === '0') {
          await new Promise<void>(resolve => { host.addEventListener('release', () => resolve(), { once: true }) })
        }
        const uploads = account === '1' ? [upload('other', 'Other account', '1 minute ago')]
          : mode === 'empty' ? [grid] : [grid, ...items, items[0], { ...upload('done', 'Already watched'), progressPercent: 95 }]
        return answer({ subscriptions: { items: uploads, cursor: 'never-follow', posts: [] } })
      }
      if (operationName === 'ChannelView') {
        return answer({
          channel: {
            channel, tab: 'HOME', availableTabs: ['HOME'], sortOptions: [], filterOptions: [],
            videos: { items: [], playlists: [] },
            home: { shelves: [{
              title: 'Popular videos', uploads: true, shorts: [], channels: [], playlists: [], games: [],
              videos: [items[0], upload('old', 'Before last visit', '6 hours ago')],
              posts: [{ id: 'update', author: channel, text: 'A new update', publishedText: '20 minutes ago' }],
            }] },
          },
        })
      }
      return answer(null)
    },
  })
  let viewer = '0'
  let client = clientFor(viewer)
  const show = (channelPage: boolean) => {
    render(
      <Provider key={viewer} value={client}>
        {channelPage ? <ChannelPage id={channel.id} base={`/channel/${channel.id}`} /> : <HomePage />}
        <Toasts />
      </Provider>,
      host,
    )
  }
  host.addEventListener('channel', () => {
    markSubscriptionSeen(channel.id)
    show(true)
  })
  host.addEventListener('switch', () => {
    viewer = '1'
    client = clientFor(viewer)
    show(false)
  })
  show(false)
}
