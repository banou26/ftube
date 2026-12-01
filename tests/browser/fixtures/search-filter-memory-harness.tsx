import type { SourceApi } from '../../../src/sources/types'

import { css, Global } from '@emotion/react'
import { createSchema, createYoga } from 'graphql-yoga'
import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'
import { Route, Switch } from 'wouter'

import { Header } from '../../../src/components/header'
import { SEARCH_FILTERS_STORAGE_KEY } from '../../../src/components/search-filters'
import { createCache } from '../../../src/graphql'
import { createPartyStore } from '../../../src/party/store'
import SearchPage from '../../../src/routes/search'
import { SettingsPage } from '../../../src/routes/settings'
import { DEFAULT_SETTINGS, updateSettings } from '../../../src/settings'
import { resolvers } from '../../../src/worker/resolvers'
import typeDefs from '../../../src/worker/schema.gql?raw'

const themeStyles = css`
  :root {
    --bg-base: #ffffff;
    --bg-elevated: #ffffff;
    --bg-hover: rgba(0, 0, 0, 0.05);
    --bg-chip: rgba(0, 0, 0, 0.05);
    --bg-inverse: #0f0f0f;
    --text-primary: #0f0f0f;
    --text-secondary: #606060;
    --text-inverse: #ffffff;
    --border: rgba(0, 0, 0, 0.14);
    --border-subtle: rgba(0, 0, 0, 0.08);
    --accent: #065fd4;
    --accent-tint: rgba(6, 95, 212, 0.1);
    --brand-red: #ff0000;
  }

  body {
    margin: 0;
    padding-top: 5.6rem;
    background: var(--bg-base);
    color: var(--text-primary);
  }
`

export type SearchMemoryHarnessApi = {
  searchCalls: () => Array<{ query: string, filters: unknown }>
}

export const mountSearchFilterMemoryHarness = () => {
  localStorage.clear()
  localStorage.removeItem(SEARCH_FILTERS_STORAGE_KEY)
  updateSettings({ ...DEFAULT_SETTINGS, hideShorts: false })
  history.replaceState(null, '', '/results?search_query=initial')

  document.documentElement.style.fontSize = '62.5%'
  document.documentElement.dataset.engine = 'ready'
  document.documentElement.style.setProperty('--z-popup', '2200')
  document.documentElement.style.setProperty('--z-dialog', '2300')

  const app = document.getElementById('app')
  if (app) {
    render(null, app)
    app.hidden = true
  }
  document.querySelectorAll('[data-search-memory-harness]').forEach((node) => node.remove())
  const host = document.createElement('div')
  host.setAttribute('data-search-memory-harness', 'true')
  document.body.append(host)

  const recorded: Array<{ query: string, filters: unknown }> = []
  const source = {
    session: async () => ({ signedIn: false, accounts: [] }),
    unseenNotificationCount: async () => 0,
    searchSuggestions: async (query: string) => [
      { query: `${query} tutorial`, name: undefined, description: undefined, photo: undefined, channelId: undefined },
    ],
    search: async (query: string, filters?: unknown) => {
      recorded.push({ query, filters: filters ?? null })
      return {
        results: [
          {
            kind: 'video' as const,
            id: `vid-${query}`,
            title: `Result for ${query}`,
            durationText: '4:12',
            durationSeconds: 252,
            viewCount: '10K views',
            publishedText: '1 day ago',
            chapters: [],
            badges: [],
            channel: { id: 'UC-search', name: 'Search Creator' },
          },
          {
            kind: 'video' as const,
            id: `short-${query}`,
            isShort: true,
            title: `Short for ${query}`,
            durationText: '0:30',
            durationSeconds: 30,
            viewCount: '5K views',
            chapters: [],
            badges: [],
            channel: { id: 'UC-short', name: 'Short Creator' },
          },
        ],
        refinements: [`${query} live`],
        unwatchedChip: true,
      }
    },
  } as unknown as SourceApi

  const yoga = createYoga<{ source: SourceApi }>({
    graphqlEndpoint: '/graphql',
    maskedErrors: false,
    schema: createSchema({ typeDefs, resolvers }),
  })
  const client = new Client({
    url: 'http://search-memory-harness.local/graphql',
    exchanges: [createCache(), fetchExchange],
    fetch: async (input, init) => yoga.handleRequest(new Request(input, init), { source }),
    preferGetMethod: false,
  })
  const idleParty = createPartyStore(async () => ({
    create: async () => { throw new Error('unused') },
    join: async () => { throw new Error('unused') },
  }))

  render(
    <Provider value={client}>
      <Global styles={themeStyles} />
      <Header partyStore={idleParty} />
      <Switch>
        <Route path='/results' component={SearchPage} />
        <Route path='/settings' component={SettingsPage} />
        <Route>{() => <SearchPage />}</Route>
      </Switch>
    </Provider>,
    host,
  )

  return {
    searchCalls: () => [...recorded],
  } satisfies SearchMemoryHarnessApi
}
