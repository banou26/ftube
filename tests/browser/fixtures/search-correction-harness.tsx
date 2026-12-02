import type { SourceApi, SourceSearchFilters } from '../../../src/sources/types'

import { css, Global } from '@emotion/react'
import { createSchema, createYoga } from 'graphql-yoga'
import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'
import { Route, Switch } from 'wouter'

import { Header } from '../../../src/components/header'
import { createCache } from '../../../src/graphql'
import { createPartyStore } from '../../../src/party/store'
import SearchPage from '../../../src/routes/search'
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

const videoRow = (id: string, title: string) => ({
  kind: 'video' as const,
  id,
  title,
  durationSeconds: 185,
  viewCount: '12K views',
  publishedText: '2 days ago',
  chapters: [],
  badges: [],
  channel: { id: 'UC-search-test', name: 'Search Creator' },
})

export const mountSearchCorrectionHarness = () => {
  localStorage.clear()
  updateSettings({ ...DEFAULT_SETTINGS, hideShorts: false })
  history.replaceState(null, '', '/results?search_query=mincraft')

  document.documentElement.style.fontSize = '62.5%'
  document.documentElement.dataset.engine = 'ready'

  const app = document.getElementById('app')
  if (app) {
    render(null, app)
    app.hidden = true
  }
  document.querySelectorAll('[data-search-correction-harness]').forEach(node => node.remove())
  const host = document.createElement('div')
  host.setAttribute('data-search-correction-harness', 'true')
  document.body.append(host)

  const source = {
    session: async () => ({ signedIn: false, accounts: [] }),
    unseenNotificationCount: async () => 0,
    searchSuggestions: async () => [],
    search: async (query: string, filters?: SourceSearchFilters) => {
      if (query === 'mincraft' && !filters?.exact) {
        return {
          results: [videoRow('mc-corrected', 'Minecraft survival guide')],
          correction: {
            kind: 'SHOWING_RESULTS_FOR' as const,
            label: 'Showing results for',
            correctedQuery: 'minecraft',
            originalLabel: 'Search instead for',
            originalQuery: 'mincraft',
          },
          refinements: [],
          unwatchedChip: false,
        }
      }
      if (query === 'mincraft' && filters?.exact) {
        return {
          results: [videoRow('mc-exact', 'Mincraft exact typo result')],
          correction: {
            kind: 'DID_YOU_MEAN' as const,
            label: 'Did you mean:',
            correctedQuery: 'minecraft',
          },
          refinements: [],
          unwatchedChip: false,
        }
      }
      if (query === '"zxqvnvxxqq7459201845"') {
        return {
          results: [],
          emptyNotice: {
            title: 'No results found',
            body: 'Try different keywords or remove search filters',
          },
          refinements: [],
          unwatchedChip: false,
        }
      }
      return {
        results: [videoRow(`plain-${query}`, `Ordinary match for ${query}`)],
        refinements: [],
        unwatchedChip: false,
      }
    },
  } as unknown as SourceApi

  const yoga = createYoga<{ source: SourceApi }>({
    graphqlEndpoint: '/graphql',
    maskedErrors: false,
    schema: createSchema({ typeDefs, resolvers }),
  })
  const client = new Client({
    url: 'http://search-correction-harness.local/graphql',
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
        <Route>{() => <SearchPage />}</Route>
      </Switch>
    </Provider>,
    host,
  )
}
