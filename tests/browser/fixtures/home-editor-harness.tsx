import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'

import { groupStore } from '../../../src/groups/store'
import HomePage from '../../../src/routes/home'

const author = { name: 'Starlight', id: 'UCXuqSBlHAE6Xw-yeJA0Tunw' }
const other = { name: 'Studio', id: 'UC-9-kyTW8ZkZNDHQJ6FgpwQ' }
const video = (id: string, title: string, channel = author) => ({ id, title, channel, badges: [], durationSeconds: 240 })
const topics = ['Tous', 'Linux', 'Travel', 'Space', 'Books', 'Skating', 'Piano', 'Drawing', 'History']

export const mountHomeEditor = (signedIn = false, suggestions = false) => {
  document.documentElement.dataset.engine = 'ready'
  const host = document.createElement('div')
  host.setAttribute('data-home-editor', '')
  document.body.prepend(host)
  if (!groupStore.getGroups().length) {
    const group = groupStore.createGroup({ name: 'Favorites' })
    groupStore.createGroup({ name: 'Stars', channels: [author], parentId: group?.id })
  }
  let generation = 0
  const fetchAnswer = async (_url: RequestInfo | URL, init?: RequestInit) => {
    const { operationName, variables } = JSON.parse(init?.body as string) as {
      operationName: string, variables: { chip?: string, cursor?: string }
    }
    const result = (data: unknown) => new Response(JSON.stringify({ data }), { headers: { 'Content-Type': 'application/json' } })
    if (operationName === 'Session') return result({ session: { signedIn, name: 'Test', handle: null, accounts: [] } })
    if (operationName === 'SubscriptionsFeed') return result({
      subscriptions: { items: [video('sub-1', 'From subscriptions')], posts: [], playlists: [], cursor: null },
    })
    if (operationName !== 'HomeFeed') return result({})
    if (variables.cursor) return result({
      home: { items: [
        video('later', 'Solar eclipse'), video('last', 'Travel plans', other),
        ...(suggestions ? [video('linux1', 'Linux kernel'), video('linux2', 'Desktop Linux'), video('linux3', 'Linux updates')] : []),
      ], playlists: [], newsShelves: [], shorts: [], chips: [], cursor: null },
    })
    if (!variables.chip) generation++
    const current = variables.chip?.split('-')[0] ?? 'Tous'
    const chips = topics.map(label => ({ label, id: label + '-' + generation, selected: label === current }))
    return result({
      home: {
        chips,
        newsShelves: [],
        items: variables.chip
          ? [video('topic-' + current, 'Only ' + current)]
          : [video('base', 'Space news'), video('extra', 'More travel', other)],
        shorts: variables.chip ? [] : [video('A', 'Fresh Short', other)],
        playlists: variables.chip ? [] : [{ id: 'PL-1', title: 'The planets', channel: author, videoCountText: '2 videos' }],
        cursor: variables.chip ? null : 'continue',
      },
    })
  }
  const client = new Client({ url: '/test-home', exchanges: [fetchExchange], fetch: fetchAnswer, preferGetMethod: false })
  render(<Provider value={client}><HomePage /></Provider>, host)
}
