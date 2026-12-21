import type { SourceApi } from '../../../src/sources/types'

import { createSchema, createYoga } from 'graphql-yoga'
import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'
import { Parser, YT } from 'youtubei.js'

import { Route, Switch, useSearch } from 'wouter'
import { createCache } from '../../../src/graphql'
import Header from '../../../src/components/header'
import Guide from '../../../src/components/guide'
import HomePage from '../../../src/routes/home'
import { createYoutubeSource } from '../../../src/sources/youtube'
import { createSessionHomeSeenStore, HOME_SEEN_KEY } from '../../../src/sources/youtube/home-refresh'
import { resolvers } from '../../../src/worker/resolvers'
import typeDefs from '../../../src/worker/schema.gql?raw'

const feed = (filters: boolean) => ({
  home: {
    items: filters ? [{ id: 'video-0', title: 'Video 0', badges: [], channel: { id: 'channel-0', name: 'Channel 0' } }] : [],
    shorts: [],
    chips: filters
      ? [{ id: 'chip-all', label: 'All', selected: true }, { id: 'chip-music', label: 'Music', selected: false }]
      : [],
    cursor: null,
  },
})

// served by the dev server and imported from a spec, to render Home over a feed with filters (as signed in) or an empty one (as signed out)
export const mountHome = (filters: boolean) => {
  const host = document.createElement('div')
  host.setAttribute('data-home-harness', filters ? 'filters' : 'empty')
  document.body.append(host)
  const fetchAnswer = async () =>
    new Response(JSON.stringify({ data: feed(filters) }), { headers: { 'content-type': 'application/json' } })
  const client = new Client({ url: '/home-harness', exchanges: [fetchExchange], fetch: fetchAnswer, preferGetMethod: false })
  render(<Provider value={client}><HomePage /></Provider>, host)
}

let reopen: ((event: Event) => void) | undefined

/**
 * Renders Home through the app's own schema, resolvers and cache over a source whose every Home read answers one new
 * video, `video-<n>` for the nth read, so the video on screen tells which read Home shows. `reopenHome` closes it and
 * opens it again after the event a navigation dispatches.
 */
export const mountCachedHome = () => {
  const host = document.createElement('div')
  host.setAttribute('data-cached-home-harness', '')
  document.body.append(host)
  let reads = 0
  const source = {
    home: async () => {
      reads += 1
      return { items: [{ id: `video-${reads}`, title: `Video ${reads}`, badges: [], channel: { id: 'channel-0', name: 'Channel 0' } }], shorts: [], chips: [] }
    },
  } as unknown as SourceApi
  const yoga = createYoga<{ source: SourceApi }>({
    graphqlEndpoint: '/graphql',
    maskedErrors: false,
    schema: createSchema({ typeDefs, resolvers }),
  })
  const client = new Client({
    url: 'http://home-harness.local/graphql',
    exchanges: [createCache(), fetchExchange],
    fetch: async (input, init) => yoga.handleRequest(new Request(input, init), { source }),
  })
  const home = () => <Provider value={client}><HomePage /></Provider>
  render(home(), host)
  reopen = (event) => {
    render(null, host)
    dispatchEvent(event)
    render(home(), host)
  }
}

/** Opens the cached Home again as a link click does (`pushState`, which wouter's history patch dispatches) or as going back does. */
export const reopenHome = (how: 'pushState' | 'popstate') => reopen!(how === 'popstate' ? new PopStateEvent('popstate') : new Event('pushState'))

/**
 * Renders Home through createYoutubeSource and YT.HomeFeed with rotating chip continuation tokens per getHomeFeed()
 * response, matching real InnerTube home chip bars.
 */
export const mountFilterableHome = () => {
  document.querySelector('[data-filterable-home-harness]')?.remove()
  const host = document.createElement('div')
  host.setAttribute('data-filterable-home-harness', '')
  ;(document.querySelector('main') ?? document.body).replaceWith(host)

  const chipRenderer = (label: string, token: string, isSelected: boolean) => ({
    chipCloudChipRenderer: {
      text: { runs: [{ text: label }] },
      isSelected,
      navigationEndpoint: {
        commandMetadata: { webCommandMetadata: { sendPost: true, apiUrl: '/youtubei/v1/browse' } },
        continuationCommand: { token, request: 'CONTINUATION_REQUEST_TYPE_BROWSE' },
      },
    },
  })
  const videoRenderer = (id: string, title: string) => ({
    richItemRenderer: { content: { videoRenderer: { videoId: id, title: { runs: [{ text: title }] } } } },
  })
  const homeResponse = (suffix: string) => ({
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [{
          tabRenderer: {
            selected: true,
            content: {
              richGridRenderer: {
                contents: [
                  videoRenderer(`base-${suffix}-1`, `Home Video ${suffix}`),
                  videoRenderer(`base-${suffix}-2`, 'Home Unfiltered Extra'),
                ],
                header: {
                  feedFilterChipBarRenderer: {
                    contents: [
                      chipRenderer('Tous', `ALL_${suffix}`, true),
                      chipRenderer('Jeux vidéo', `GAMING_${suffix}`, false),
                      chipRenderer('Musique', `MUSIQUE_${suffix}`, false),
                      chipRenderer('Podcasts', `PODCASTS_${suffix}`, false),
                    ],
                  },
                },
              },
            },
          },
        }],
      },
    },
  })
  const reloadResponse = (items: unknown[]) => ({
    onResponseReceivedActions: [{
      reloadContinuationItemsCommand: {
        targetId: 'home-page-grid',
        slot: 'RELOAD_CONTINUATION_SLOT_BODY',
        continuationItems: items,
      },
    }],
  })

  let homeCalls = 0
  const actions = {
    session: { logged_in: false },
    execute: async (_path: string, args: Record<string, unknown>) => {
      const token = typeof args.continuation === 'string' ? args.continuation : ''
      if (token.startsWith('MUSIQUE_')) {
        return Parser.parseResponse(reloadResponse([
          videoRenderer('music-1', 'Musique Track One'),
          videoRenderer('music-2', 'Musique Album Live'),
        ]) as never)
      }
      if (token.startsWith('PODCASTS_')) {
        return Parser.parseResponse(reloadResponse([
          videoRenderer('podcast-1', 'Podcast Episode 42'),
        ]) as never)
      }
      if (token.startsWith('GAMING_')) {
        return Parser.parseResponse(reloadResponse([
          videoRenderer('gaming-1', 'Gaming Stream Highlight'),
        ]) as never)
      }
      return Parser.parseResponse(reloadResponse([]) as never)
    },
  }

  const source = createYoutubeSource({
    fetch: globalThis.fetch,
    createClient: async () => ({
      session: { logged_in: false },
      actions,
      getHomeFeed: async () => {
        homeCalls += 1
        return new YT.HomeFeed(actions as never, { data: homeResponse(String(homeCalls)) } as never) as never
      },
    }) as never,
  }) as unknown as SourceApi

  const yoga = createYoga<{ source: SourceApi }>({
    graphqlEndpoint: '/graphql',
    maskedErrors: false,
    schema: createSchema({ typeDefs, resolvers }),
  })
  const client = new Client({
    url: 'http://filterable-home-harness.local/graphql',
    exchanges: [createCache(), fetchExchange],
    fetch: async (input, init) => yoga.handleRequest(new Request(input, init), { source }),
  })
  render(<Provider value={client}><HomePage /></Provider>, host)
}

const SearchLanding = () => {
  const search = useSearch()
  const query = new URLSearchParams(search).get('search_query') ?? ''
  return <div data-home-search-result={query}>Search results: {query}</div>
}

let mountedHomeHost: HTMLElement | undefined

/**
 * Mounts Header + HomePage inside a Client + Router shell for testing empty vs populated guest Home interactions
 * (search focus, mobile search open/back, search submit, and display control visibility).
 */
export const mountHomeApp = (populated: boolean) => {
  document.documentElement.dataset.engine = 'ready'
  const app = document.getElementById('app')
  if (app) {
    render(null, app)
    app.remove()
  }
  if (mountedHomeHost) {
    render(null, mountedHomeHost)
    mountedHomeHost.remove()
  }
  const host = document.createElement('div')
  host.setAttribute('data-home-app-harness', populated ? 'populated' : 'empty')
  document.body.append(host)
  mountedHomeHost = host

  const fetchAnswer = async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse((init?.body as string | undefined) ?? '{}') as { operationName?: string }
    if (body.operationName === 'Session') {
      return new Response(
        JSON.stringify({ data: { session: { signedIn: false, name: null, avatar: null, handle: null, accounts: [] } } }),
        { headers: { 'content-type': 'application/json' } },
      )
    }
    if (body.operationName === 'SearchSuggestions') {
      return new Response(JSON.stringify({ data: { searchSuggestions: [] } }), { headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({ data: feed(populated) }), { headers: { 'content-type': 'application/json' } })
  }

  const client = new Client({ url: '/home-app-harness', exchanges: [fetchExchange], fetch: fetchAnswer, preferGetMethod: false })
  history.replaceState(null, '', '/')
  render(
    <Provider value={client}>
      <div style={{ paddingTop: 'var(--header-height)' }}>
        <Header />
        <Switch>
          <Route path='/' component={HomePage} />
          <Route path='/results' component={SearchLanding} />
        </Switch>
      </div>
    </Provider>,
    host,
  )
}

let mountedRefreshHost: HTMLElement | undefined

/**
 * Mounts Header + Guide + HomePage over createYoutubeSource with session-scoped homeSeen
 * and a repeating page-1 InnerTube mock whose continuations yield fresh batches.
 */
export const mountRefreshableHome = (resetSeen = false) => {
  document.documentElement.dataset.engine = 'ready'
  if (resetSeen) sessionStorage.removeItem(HOME_SEEN_KEY)
  const app = document.getElementById('app')
  if (app) {
    render(null, app)
    app.remove()
  }
  if (mountedRefreshHost) {
    render(null, mountedRefreshHost)
    mountedRefreshHost.remove()
  }
  const host = document.createElement('div')
  host.setAttribute('data-refreshable-home-harness', 'true')
  // Replacing #app unmounts index.tsx's <Global> tokens, so keep the shell layout variables on this harness root.
  host.style.cssText = '--header-height: 56px; --header-bottom: 56px; --guide-width: 240px; --guide-mini-width: 72px; --z-guide: 1000; --z-header: 2000; --z-drawer: 2100; --z-popup: 2200; --z-dialog: 2300; --z-toast: 2400;'
  document.body.append(host)
  mountedRefreshHost = host

  const chipRenderer = (label: string, token: string, isSelected: boolean) => ({
    chipCloudChipRenderer: {
      text: { runs: [{ text: label }] },
      isSelected,
      navigationEndpoint: {
        commandMetadata: { webCommandMetadata: { sendPost: true, apiUrl: '/youtubei/v1/browse' } },
        continuationCommand: { token, request: 'CONTINUATION_REQUEST_TYPE_BROWSE' },
      },
    },
  })
  const videoRenderer = (id: string, title: string) => ({
    richItemRenderer: { content: { videoRenderer: { videoId: id, title: { runs: [{ text: title }] } } } },
  })
  const batch = (start: number, count: number) =>
    Array.from({ length: count }, (_, idx) => {
      const n = start + idx
      return videoRenderer(`v${n}`, `Refresh Video ${n}`)
    })
  const homeResponse = () => ({
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [{
          tabRenderer: {
            selected: true,
            content: {
              richGridRenderer: {
                contents: [
                  ...batch(1, 12),
                  { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'PAGE_2' } } } },
                ],
                header: {
                  feedFilterChipBarRenderer: {
                    contents: [
                      chipRenderer('All', 'ALL_TOKEN', true),
                      chipRenderer('Music', 'MUSIC_TOKEN', false),
                    ],
                  },
                },
              },
            },
          },
        }],
      },
    },
  })
  const appendResponse = (items: unknown[], nextToken?: string) => ({
    onResponseReceivedActions: [{
      appendContinuationItemsAction: {
        targetId: 'home-page-grid',
        continuationItems: [
          ...items,
          ...(nextToken ? [{ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: nextToken } } } }] : []),
        ],
      },
    }],
  })

  const actions = {
    session: { logged_in: false },
    execute: async (_path: string, args: Record<string, unknown>) => {
      const token = typeof args.continuation === 'string' ? args.continuation : ''
      if (token === 'PAGE_2') return Parser.parseResponse(appendResponse(batch(13, 12), 'PAGE_3') as never)
      if (token === 'PAGE_3') return Parser.parseResponse(appendResponse(batch(25, 12)) as never)
      return Parser.parseResponse(appendResponse([]) as never)
    },
  }

  const homeSeen = createSessionHomeSeenStore(() => 'guest::')
  const source = createYoutubeSource({
    fetch: globalThis.fetch,
    homeSeen,
    createClient: async () => ({
      session: { logged_in: false },
      actions,
      getHomeFeed: async () => new YT.HomeFeed(actions as never, { data: homeResponse() } as never) as never,
    }) as never,
  }) as unknown as SourceApi

  const yoga = createYoga<{ source: SourceApi }>({
    graphqlEndpoint: '/graphql',
    maskedErrors: false,
    schema: createSchema({ typeDefs, resolvers }),
  })
  const client = new Client({
    url: 'http://refreshable-home-harness.local/graphql',
    exchanges: [createCache(), fetchExchange],
    fetch: async (input, init) => {
      const text = typeof init?.body === 'string' ? init.body : ''
      if (text) {
        try {
          const parsed = JSON.parse(text) as { operationName?: string }
          if (parsed.operationName === 'Session') {
            return new Response(
              JSON.stringify({ data: { session: { signedIn: false, name: null, avatar: null, handle: null, accounts: [] } } }),
              { headers: { 'content-type': 'application/json' } },
            )
          }
          if (parsed.operationName === 'SearchSuggestions') {
            return new Response(
              JSON.stringify({ data: { searchSuggestions: [] } }),
              { headers: { 'content-type': 'application/json' } },
            )
          }
        } catch {
          // Fall through to GraphQL handler for non-JSON requests.
        }
      }
      return yoga.handleRequest(new Request(input, init), { source })
    },
  })
  history.replaceState(null, '', '/')
  render(
    <Provider value={client}>
      <div style={{ paddingTop: 'var(--header-height)' }}>
        <Header />
        <Guide variant='expanded' />
        <div style={{ marginLeft: 'var(--guide-width)' }}>
          <HomePage />
        </div>
      </div>
    </Provider>,
    host,
  )
}
