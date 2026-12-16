import type { SourceApi } from '../../../src/sources/types'

import { createSchema, createYoga } from 'graphql-yoga'
import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'

import { Toasts } from '../../../src/components/ui/toast'
import { createCache } from '../../../src/graphql'
import HistoryFeedPage, { ImportedHistoryView } from '../../../src/routes/feed-history'
import { flushPendingUndoCommits } from '../../../src/undo'
import { resolvers } from '../../../src/worker/resolvers'
import typeDefs from '../../../src/worker/schema.gql?raw'

const video = (id: string, title: string) => ({
  id, title, durationSeconds: 72, publishedText: '9 years ago', progressPercent: 47,
  channel: { id: 'UChistory', name: 'Art workshop' }, badges: [],
})
const first = video('new', 'New lesson')
const clip = { ...video('short', 'Quick lesson'), isShort: true }
const live = { ...video('live', 'Live class'), isLive: true }
const replay = { ...video('replay', 'Class replay'), publishedText: 'Streamed 3 years ago' }
const old = video('old', 'Old lesson')
const undated = video('unknown', 'Undated lesson')

export const mountTimeline = (mode: 'signed' | 'slow' | 'imported' | 'refused') => {
  document.getElementById('app')!.hidden = true
  document.documentElement.dataset.engine = 'ready'
  const host = document.createElement('div')
  host.setAttribute('data-history-timeline', '')
  document.body.append(host)
  const removed = new Set<string>()
  const writes: string[] = []
  let clear = false
  const source = {
    session: async () => ({ signedIn: mode !== 'imported', accounts: [] }),
    history: async (cursor?: string, query?: string) => {
      host.dataset.lastRead = cursor ?? query ?? 'initial'
      if (mode === 'slow' && cursor === 'second') {
        await new Promise<void>(resolve => { host.addEventListener('release', () => resolve(), { once: true }) })
      }
      if (clear) return { sections: [] }
      if (query) return { sections: [{ title: 'Search results', items: [first, replay, undated] }] }
      if (cursor === 'second') return {
        sections: [{ title: 'Dec 31, 2025', items: [replay] }, { title: 'Nov 5, 2025', items: [old] }],
        cursor: 'third',
      }
      if (cursor === 'third') return { sections: [{ title: 'Nov 4, 2025', items: [video('end', 'Last lesson')] }] }
      return {
        sections: [
          { title: 'Jan 3, 2026', items: [first, clip].filter(item => !removed.has(item.id)) },
          { title: 'Dec 31, 2025', items: [live, replay] },
          { items: [undated] },
        ],
        cursor: mode === 'slow' ? 'second' : undefined,
      }
    },
    removeFromHistory: async (id: string) => {
      writes.push(id)
      host.dataset.removals = writes.join(',')
      if (mode === 'refused') throw new Error('Removal refused')
      removed.add(id)
      return id
    },
    clearHistory: async () => {
      clear = true
      return true
    },
  } as unknown as SourceApi
  const yoga = createYoga<{ source: SourceApi }>({
    graphqlEndpoint: '/graphql',
    maskedErrors: false,
    schema: createSchema({ typeDefs, resolvers }),
  })
  const client = new Client({
    url: 'http://synthetic-history.local/graphql',
    exchanges: [createCache(), fetchExchange],
    fetch: async (input, init) => yoga.handleRequest(new Request(input, init), { source }),
  })
  host.addEventListener('commit', () => flushPendingUndoCommits())
  render(
    <Provider value={client}>
      {mode === 'imported'
        ? <ImportedHistoryView partial entries={[
            { ...first, watchedOn: '2026-01-03' },
            { ...clip, watchedOn: '2026-01-03' },
            { ...old, watchedOn: '2025-11-05' },
            { id: 'stream', title: 'Live class', wasLive: true, watchedOn: '2025-11-05' },
            { id: 'undated', title: 'Unknown day' },
          ]} />
        : <HistoryFeedPage />}
      <Toasts />
    </Provider>,
    host,
  )
}
