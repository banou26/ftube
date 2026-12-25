import type { Page } from '@playwright/test'

import type { SourceChannel, SourceChannelAbout, SourceChannelPage, SourceChannelTab, SourceVideo } from '../../src/sources/types'

import { installEngineHook } from './mock-engine'

/** What the made-up channel has beside a name, a handle and empty tabs. */
export type MockChannel = {
  channel?: Partial<SourceChannel>
  /** Its tabs in order, each with what its page holds. */
  tabs: Partial<Record<SourceChannelTab, Partial<SourceChannelPage>>>
  /** What an answer has in place of its tab's, by the cursor it was asked with. One that is missing here fails. */
  later?: Record<string, Partial<SourceChannelPage>>
  about?: Partial<SourceChannelAbout>
}

/** A flat picture that needs no request. */
export const still = (width: number, height: number, fill = '#334155') => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${fill}"/></svg>`,
)}`

export const mockVideos = (count: number, title = 'Demo video'): SourceVideo[] => Array.from({ length: count }, (_, index) => ({
  id: `demovid${String(index + 1).padStart(4, '0')}`, title: `${title} ${index + 1}`, thumbnail: still(320, 180),
  durationSeconds: 180 + index, viewCount: '120K', publishedText: `${index + 1}d ago`, badges: [],
}))

/** Answers every channel address with one made-up channel, UCdemo or @demo, and keeps YouTube out of the page. */
export const installMockChannel = async (page: Page, mock: MockChannel) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await installEngineHook(page, ({ channel, tabs, later = {}, about }: MockChannel) => ({
    call: ({ method, args, next }) => {
      if (method === 'session') return { signedIn: false, accounts: [] }
      if (method === 'channelTags' || method === 'subscribedChannels') return []
      if (method === 'channelAbout') return { links: [], ...about }
      if (method !== 'channel') return next(...args)
      const availableTabs = Object.keys(tabs) as SourceChannelTab[]
      const tab = (args[1] ?? availableTabs[0]) as SourceChannelTab
      const cursor = args[4] as string | undefined
      if (cursor) document.documentElement.dataset.cursor = cursor
      if (cursor && !later[cursor]) throw new Error('youtube: no answer')
      return {
        channel: { id: 'UCdemo', name: 'Demo studio', handle: '@demo', ...channel },
        videos: { items: [], playlists: [] }, availableTabs, tab, sortOptions: [], sortMenu: false, filterOptions: [],
        ...tabs[tab],
        ...(cursor ? later[cursor] : undefined),
      }
    },
  }), mock)
}

/** Holds each named answer of the engine back until `releaseAnswer` lets it through. */
export const holdAnswers = (page: Page, methods: string[]) => installEngineHook(page, (held: string[]) => {
  const released = new Map(held.map(method => [method, new Promise<void>(resolve => {
    document.addEventListener(`release-${method}`, () => resolve(), { once: true })
  })]))
  return {
    call: async ({ method, args, next }) => {
      await released.get(method)
      return next(...args)
    },
  }
}, methods)

export const releaseAnswer = (page: Page, method: string) =>
  page.evaluate(name => document.dispatchEvent(new Event(`release-${name}`)), method)
