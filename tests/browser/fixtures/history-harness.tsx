import type { SourceApi } from '../../../src/sources/types'

import { createSchema, createYoga } from 'graphql-yoga'
import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'

import { groupStore } from '../../../src/groups/store'
import { createCache } from '../../../src/graphql'
import HistoryFeedPage from '../../../src/routes/feed-history'
import { resolvers } from '../../../src/worker/resolvers'
import typeDefs from '../../../src/worker/schema.gql?raw'

type HarnessHistoryEntry = {
  id: string
  title: string
  isShort?: boolean
  durationSeconds?: number
  channel: { id: string, name: string }
  badges: never[]
}

type HistoryBackendState = {
  entries: HarnessHistoryEntry[]
  isCleared: boolean
  isPaused: boolean
  queries: (string | undefined)[]
  cleared: number
  pausedTransitions: boolean[]
  rejectedWhilePaused: string[]
}

declare global {
  interface Window {
    __historyHarness?: {
      queries: (string | undefined)[]
      cleared: number
      pausedTransitions: boolean[]
      isPaused: () => boolean
      recordPlay: (video: {
        id: string
        title: string
        isShort?: boolean
        durationSeconds?: number
        channel?: { id: string, name: string }
      }) => boolean
      remount: () => void
    }
  }
}

let activeBackend: HistoryBackendState | undefined

const createBackendState = (initialPaused = false): HistoryBackendState => ({
  entries: [
    {
      id: 'vid-long-tech',
      title: 'Vulkan Engine Deep Dive',
      isShort: false,
      durationSeconds: 720,
      channel: { id: 'UCtech111111111111111111', name: 'Tech Channel' },
      badges: [],
    },
    {
      id: 'vid-short-tip',
      title: 'Quick CSS Grid Trick',
      isShort: true,
      durationSeconds: 35,
      channel: { id: 'UCother22222222222222222', name: 'Design Bits' },
      badges: [],
    },
  ],
  isCleared: false,
  isPaused: initialPaused,
  queries: [],
  cleared: 0,
  pausedTransitions: [],
  rejectedWhilePaused: [],
})

const mountWithBackend = (backend: HistoryBackendState) => {
  document.querySelectorAll('[data-history-harness]').forEach(node => node.remove())

  window.__historyHarness = {
    queries: backend.queries,
    get cleared() {
      return backend.cleared
    },
    pausedTransitions: backend.pausedTransitions,
    isPaused: () => backend.isPaused,
    recordPlay: (video) => {
      if (backend.isPaused) {
        backend.rejectedWhilePaused.push(video.id)
        return false
      }
      backend.isCleared = false
      backend.entries = [
        {
          id: video.id,
          title: video.title,
          isShort: video.isShort ?? false,
          durationSeconds: video.durationSeconds ?? 180,
          channel: video.channel ?? { id: 'UCtech111111111111111111', name: 'Tech Channel' },
          badges: [],
        },
        ...backend.entries.filter(existing => existing.id !== video.id),
      ]
      return true
    },
    remount: () => mountWithBackend(backend),
  }

  const manageUrl = 'https://myactivity.google.com/activitycontrols/youtube?hl=en&utm_medium=web&utm_source=youtube'
  const activityLinks = [
    { label: 'Comments', url: 'https://myactivity.google.com/product/youtube_comments?hl=en&utm_medium=web&utm_source=youtube' },
    { label: 'Posts', url: 'https://myactivity.google.com/product/youtube_posts_activity?hl=en&utm_medium=web&utm_source=youtube' },
    { label: 'Live chat', url: 'https://myactivity.google.com/product/youtube_live_chat?hl=en&utm_medium=web&utm_source=youtube' },
  ]

  const source = {
    session: async () => ({ signedIn: true, name: 'Viewer', accounts: [] }),
    history: async (_cursor?: string, query?: string) => {
      backend.queries.push(query)
      const controls = {
        isPaused: backend.isPaused,
        manageUrl,
        activityLinks,
      }
      if (backend.isCleared) return { sections: [], ...controls }
      if (query) {
        const needle = query.toLowerCase()
        const matched = backend.entries.filter(entry =>
          entry.title.toLowerCase().includes(needle)
          || entry.channel.name.toLowerCase().includes(needle))
        return {
          sections: matched.length > 0 ? [{ title: 'Search results', items: matched }] : [],
          ...controls,
        }
      }
      return {
        sections: backend.entries.length > 0 ? [{ title: 'Today', items: backend.entries }] : [],
        ...controls,
      }
    },
    removeFromHistory: async (videoId: string) => {
      backend.entries = backend.entries.filter(entry => entry.id !== videoId)
      return videoId
    },
    clearHistory: async () => {
      backend.isCleared = true
      backend.entries = []
      backend.cleared += 1
      return true
    },
    setHistoryPaused: async (paused: boolean) => {
      backend.isPaused = paused
      backend.pausedTransitions.push(paused)
      return paused
    },
  } as unknown as SourceApi

  const host = document.createElement('div')
  host.setAttribute('data-history-harness', 'true')
  host.style.cssText = 'position: fixed; inset: 0; z-index: 2150; background: var(--bg-base); overflow: auto; padding-top: var(--header-height)'
  document.body.append(host)

  const yoga = createYoga<{ source: SourceApi }>({
    graphqlEndpoint: '/graphql',
    maskedErrors: false,
    schema: createSchema({ typeDefs, resolvers }),
  })
  const client = new Client({
    url: 'http://history-harness.local/graphql',
    exchanges: [createCache(), fetchExchange],
    fetch: async (input, init) => yoga.handleRequest(new Request(input, init), { source }),
  })

  document.documentElement.dataset.engine = 'ready'
  render(
    <Provider value={client}>
      <HistoryFeedPage />
    </Provider>,
    host,
  )
}

export const mountHistoryHarness = (options: { initialPaused?: boolean, reuseBackend?: boolean } = {}) => {
  if (!options.reuseBackend || !activeBackend) {
    for (const existing of groupStore.getGroups()) groupStore.deleteGroup(existing.id)
    groupStore.createGroup({
      name: 'Tech',
      emoji: '🔧',
      channels: [{ id: 'UCtech111111111111111111', name: 'Tech Channel' }],
    })
    activeBackend = createBackendState(options.initialPaused)
  }
  mountWithBackend(activeBackend)
}
