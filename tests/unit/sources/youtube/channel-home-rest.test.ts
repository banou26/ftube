import { describe, expect, it } from 'vite-plus/test'

import { Parser, YT } from 'youtubei.js'

import { createYoutubeSource } from '../../../../src/sources/youtube'
import fixture from '../../fixtures/channel-home.json'

/* The NFL's Home on 2026-12-25: its section list ended with a continuation, whose answer had six more rows and one more
   continuation. Laid behind the rows of the Home in channel-home.json, the rows cut to one video each. */

const CHANNEL_ID = 'UCXuqSBlHAE6Xw-yeJA0Tunw'

const rest = (token: string) => ({ continuationItemRenderer: {
  trigger: 'CONTINUATION_TRIGGER_ON_ITEM_SHOWN',
  continuationEndpoint: {
    commandMetadata: { webCommandMetadata: { sendPost: true, apiUrl: '/youtubei/v1/browse' } },
    continuationCommand: { token, request: 'CONTINUATION_REQUEST_TYPE_BROWSE' },
  },
} })

const row = (title: string, videoId: string) => ({ itemSectionRenderer: { contents: [{ shelfRenderer: {
  title: { runs: [{ text: title }] },
  content: { horizontalListRenderer: { items: [{ lockupViewModel: {
    contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
    contentId: videoId,
    metadata: { lockupMetadataViewModel: { title: { content: `${title} 1` } } },
  } }] } },
} }] } })

const parts: Record<string, object> = {
  second: { onResponseReceivedActions: [{ appendContinuationItemsAction: {
    targetId: `browse-feed${CHANNEL_ID}featured`,
    continuationItems: [row('Game Day All Access', 'RgYkDUNpU20'), row('Full Games', '7wGEsqEqQtY'), rest('third')],
  } }] },
  third: {},
}

const engine = () => {
  const answer = structuredClone(fixture) as { contents: { twoColumnBrowseResultsRenderer: { tabs: { tabRenderer: { content?: { sectionListRenderer: { contents: object[] } } } }[] } } }
  answer.contents.twoColumnBrowseResultsRenderer.tabs[0]!.tabRenderer.content!.sectionListRenderer.contents.push(rest('second'))
  const asked: unknown[] = []
  const actions = {
    session: { logged_in: true },
    execute: async (_path: string, args: { continuation?: string }) => {
      asked.push(args.continuation)
      return Parser.parseResponse(parts[args.continuation!] as never)
    },
  }
  const source = createYoutubeSource({
    fetch: globalThis.fetch,
    createClient: async () => ({
      actions,
      session: actions.session,
      interact: { subscribe: async () => {} },
      getChannel: async () => new YT.Channel(actions as never, Parser.parseResponse(answer as never), true),
    }) as never,
  })
  const home = async (cursor?: string) => {
    const page = await source.channel(CHANNEL_ID, undefined, undefined, undefined, cursor)
    return { ...page, titles: page.home?.shelves.map((shelf) => shelf.title), cursor: page.videos.cursor }
  }
  return { asked, home, source }
}

const FIRST = ['Videos', 'Featured Channels', 'Playlists', 'Shorts', 'Posts', 'Collaborations']

describe('a Home that goes on after its first rows', () => {
  it('asks for the later rows only by their cursor, and puts them behind the first until none are left', async () => {
    const { asked, home } = engine()
    const first = await home()
    expect(first.titles).toEqual(FIRST)
    expect(asked).toEqual([])

    const second = await home(first.cursor)
    expect(second.titles).toEqual([...FIRST, 'Game Day All Access', 'Full Games'])
    expect(second).toMatchObject({ tab: 'HOME', home: { featured: { id: 'IA9LlfQ9X-Q' } }, videos: { items: [], playlists: [] } })

    const third = await home(second.cursor)
    expect(third.titles).toEqual(second.titles)
    expect(third.cursor).toBeUndefined()
    expect(asked).toEqual(['second', 'third'])
  })

  it('keeps a subscription that was made before the later rows came', async () => {
    const { home, source } = engine()
    const { cursor } = await home()
    await source.setSubscribed(CHANNEL_ID, true)
    expect((await home(cursor)).channel.isSubscribed).toBe(true)
  })

  it('starts anew with a cursor of an engine before this one', async () => {
    const { cursor } = await engine().home()
    const page = await engine().home(cursor)
    expect(page.titles).toEqual(FIRST)
    expect(page.cursor).not.toBe(cursor)
  })
})
