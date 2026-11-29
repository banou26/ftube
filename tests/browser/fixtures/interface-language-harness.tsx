import type { CaptionTrack } from '../../../src/frame/captions'
import type { SourceApi } from '../../../src/sources/types'

import { css, Global } from '@emotion/react'
import { createSchema, createYoga } from 'graphql-yoga'
import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { Innertube } from 'youtubei.js/web'

import Header from '../../../src/components/header'
import NotificationsMenu from '../../../src/components/notifications-menu'
import { INTERFACE_LANGUAGE } from '../../../src/engine/accept-language'
import { captionControlCopy, startingCaption } from '../../../src/frame/captions'
import { createCatalogLane, createSessionLane, createYoutubeFetch } from '../../../src/frame/lanes'
import { createCache } from '../../../src/graphql'
import FeedSubscriptionsPage from '../../../src/routes/feed-subscriptions'
import HomePage from '../../../src/routes/home'
import { DEFAULT_SETTINGS, updateSettings } from '../../../src/settings'
import { createYoutubeSource } from '../../../src/sources/youtube'
import { resolvers } from '../../../src/worker/resolvers'
import typeDefs from '../../../src/worker/schema.gql?raw'

const themeStyles = css`
  :root {
    --bg-base: #0f0f0f;
    --bg-subtle: #1f1f1f;
    --bg-menu: #282828;
    --bg-chip: #272727;
    --bg-chip-hover: #3f3f3f;
    --bg-hover: rgba(255, 255, 255, 0.1);
    --bg-inverse: #f1f1f1;
    --border: #303030;
    --border-strong: #3f3f3f;
    --border-subtle: rgba(255, 255, 255, 0.2);
    --text-primary: #f1f1f1;
    --text-secondary: #aaaaaa;
    --text-inverse: #0f0f0f;
    --accent: #3ea6ff;
    --accent-focus: #1c62b9;
    --accent-hover: rgba(62, 166, 255, 0.15);
    --brand-red: #ff0033;
    --z-popup: 2200;
  }

  html {
    font-size: 62.5%;
  }

  body {
    background: var(--bg-base);
    color: var(--text-primary);
    font-size: 1.4rem;
  }
`

export type InterfaceLanguageCheck = {
  navigatorLanguages: readonly string[]
  innertubeHl: string
  sessionHeaders: Record<string, string | undefined>
  catalogWatchAcceptLanguage: string | undefined
  catalogSuggestionsAcceptLanguage: string | undefined
  selectedCaptionWithPref: ReturnType<typeof startingCaption>
  selectedCaptionBrowserFallback: ReturnType<typeof startingCaption>
  captionLabels: { off: ReturnType<typeof captionControlCopy>, on: ReturnType<typeof captionControlCopy> }
}

declare global {
  interface Window {
    __interfaceLanguageCheck?: InterfaceLanguageCheck
  }
}

const CAPTION_TRACKS: CaptionTrack[] = [
  { id: '.en', languageCode: 'en', label: 'English', auto: false, translatable: true },
  { id: '.fr', languageCode: 'fr', label: 'French', auto: false, translatable: true },
]

export const mountInterfaceLanguageHarness = async () => {
  localStorage.clear()
  updateSettings({ ...DEFAULT_SETTINGS, captionsLanguage: 'fr', captionsChosen: true, captionsEnabled: true })
  document.documentElement.dataset.engine = 'ready'

  const app = document.getElementById('app')
  if (app) {
    render(null, app)
    app.hidden = true
  }
  document.querySelectorAll('[data-interface-language-harness]').forEach(el => el.remove())

  const capturedSessionHeaders: Record<string, Record<string, string>> = {}
  const sessionLane = createSessionLane(async (url, request) => {
    const reqHeaders = request.headers ?? {}
    capturedSessionHeaders[url] = reqHeaders
    const payload = url.includes('/youtubei/') && request.body
      ? JSON.parse(new TextDecoder().decode(request.body)) as { context?: { client?: { hl?: string } } }
      : undefined
    const isEnglish = payload?.context?.client?.hl === 'en' && reqHeaders['accept-language'] === 'en-US,en;q=0.9'
    return {
      status: 200,
      statusText: 'OK',
      headers: [['content-type', 'application/json']],
      body: new TextEncoder().encode(JSON.stringify({ ok: isEnglish })).buffer as ArrayBuffer,
    }
  }, () => {})

  const capturedCatalogHeaders: Record<string, Record<string, string>> = {}
  const catalogLane = createCatalogLane({
    extFetch: async () => null,
    relayFetch: async (url, options) => {
      capturedCatalogHeaders[url] = options.headers ?? {}
      return {
        status: 200,
        statusText: 'OK',
        headers: [['content-type', 'text/plain']],
        body: new Response('').body,
      }
    },
  })

  const signedInFetch = createYoutubeFetch({
    signedIn: true,
    direct: undefined,
    catalog: catalogLane,
    session: sessionLane,
    media: catalogLane,
    report: () => {},
  })

  const innertube = await Innertube.create({
    fetch: signedInFetch,
    lang: INTERFACE_LANGUAGE,
    generate_session_locally: true,
    retrieve_innertube_config: false,
    retrieve_player: false,
  })
  const innertubeHl = (innertube.session.context as unknown as { client: { hl: string } }).client.hl

  await sessionLane('https://www.youtube.com/youtubei/v1/browse', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'accept-language': '*' },
    body: new TextEncoder().encode(JSON.stringify({ context: innertube.session.context, browseId: 'FEwhat_to_watch' })).buffer as ArrayBuffer,
  })
  await sessionLane('https://www.youtube.com/youtubei/v1/notification/get_notification_menu', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'accept-language': 'fr-FR' },
    body: new TextEncoder().encode(JSON.stringify({ context: innertube.session.context })).buffer as ArrayBuffer,
  })

  const watchUrl = 'https://www.youtube.com/watch?v=M7lc1UVf-VE'
  const suggUrl = 'https://suggestqueries-clients6.youtube.com/complete/search?q=louvre'
  await catalogLane(watchUrl, { method: 'GET', headers: {} })
  await catalogLane(suggUrl, { method: 'GET', headers: { 'accept-language': 'fr-FR' } })

  const metadataIsEnglish = innertubeHl === 'en'
    && capturedSessionHeaders['https://www.youtube.com/youtubei/v1/browse']?.['accept-language'] === 'en-US,en;q=0.9'
    && capturedSessionHeaders['https://www.youtube.com/youtubei/v1/notification/get_notification_menu']?.['accept-language'] === 'en-US,en;q=0.9'
    && capturedCatalogHeaders[suggUrl]?.['accept-language'] === 'en-US,en;q=0.9'

  // Simulate upstream metadata language matching what YouTube returns for the resolved hl / Accept-Language while creator titles stay verbatim.
  const source = {
    session: async () => ({ signedIn: true, name: 'Viewer', avatar: null, handle: '@viewer', accounts: [] }),
    subscribedChannels: async () => [],
    unseenNotificationCount: async () => 1,
    home: async () => ({
      items: [{
        id: 'home-fr-1',
        title: 'Les Mysteres du Louvre: Visite guidee',
        durationSeconds: 420,
        viewCount: metadataIsEnglish ? '1234' : '1234 vues',
        publishedText: metadataIsEnglish ? '2 days ago' : 'il y a 2 jours',
        badges: [],
        channel: { id: 'UC-louvre', name: 'Culture France' },
      }],
      shorts: [],
      chips: metadataIsEnglish
        ? [
            { id: 'chip-all', label: 'All', selected: true },
            { id: 'chip-recent', label: 'Recently uploaded', selected: false },
            { id: 'chip-music', label: 'Music', selected: false },
          ]
        : [
            { id: 'chip-all', label: 'Tous', selected: true },
            { id: 'chip-recent', label: 'Publiees recemment', selected: false },
            { id: 'chip-music', label: 'Musique', selected: false },
          ],
    }),
    subscriptions: async () => ({
      items: [{
        id: 'sub-fr-1',
        title: 'Recette du croissant parfait a la maison',
        durationSeconds: 310,
        viewCount: metadataIsEnglish ? '42000' : '42 k vues',
        publishedText: metadataIsEnglish ? '5 hours ago' : 'il y a 5 heures',
        badges: [],
        channel: { id: 'UC-boulangerie', name: 'Boulangerie Chef' },
      }],
    }),
    notifications: async () => ({
      items: [{
        id: 'notif-1',
        message: 'Culture France uploaded: Les Mysteres du Louvre: Visite guidee',
        sentText: metadataIsEnglish ? '3 hours ago' : 'il y a 3 heures',
        videoId: 'home-fr-1',
        read: false,
      }],
    }),
  } as unknown as SourceApi

  // Ensure createYoutubeSource itself compiles and builds client with lang: 'en'.
  void createYoutubeSource

  window.__interfaceLanguageCheck = {
    navigatorLanguages: navigator.languages,
    innertubeHl,
    sessionHeaders: {
      browse: capturedSessionHeaders['https://www.youtube.com/youtubei/v1/browse']?.['accept-language'],
      notifications: capturedSessionHeaders['https://www.youtube.com/youtubei/v1/notification/get_notification_menu']?.['accept-language'],
    },
    catalogWatchAcceptLanguage: capturedCatalogHeaders[watchUrl]?.['accept-language'],
    catalogSuggestionsAcceptLanguage: capturedCatalogHeaders[suggUrl]?.['accept-language'],
    selectedCaptionWithPref: startingCaption(CAPTION_TRACKS, [], { captionsChosen: true, captionsEnabled: true, captionsLanguage: 'fr' }, navigator.language),
    selectedCaptionBrowserFallback: startingCaption(CAPTION_TRACKS, [], { captionsChosen: true, captionsEnabled: true }, navigator.language),
    captionLabels: {
      off: captionControlCopy(false),
      on: captionControlCopy(true),
    },
  }

  const yoga = createYoga<{ source: SourceApi }>({
    graphqlEndpoint: '/graphql',
    maskedErrors: false,
    schema: createSchema({ typeDefs, resolvers }),
  })
  const client = new Client({
    url: 'http://interface-language.local/graphql',
    exchanges: [createCache(), fetchExchange],
    fetch: async (input, init) => yoga.handleRequest(new Request(input, init), { source }),
    preferGetMethod: false,
  })

  const host = document.createElement('div')
  host.setAttribute('data-interface-language-harness', '')
  document.body.append(host)
  const { hook, searchHook } = memoryLocation({ path: '/' })

  render(
    <Router hook={hook} searchHook={searchHook}>
      <Provider value={client}>
        <Global styles={themeStyles} />
        <div data-section='header-controls'>
          <Header />
        </div>
        <div data-section='notifications'>
          <NotificationsMenu />
        </div>
        <div data-section='home'>
          <HomePage />
        </div>
        <div data-section='subscriptions'>
          <FeedSubscriptionsPage />
        </div>
      </Provider>
    </Router>,
    host,
  )
}
