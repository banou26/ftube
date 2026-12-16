import { describe, expect, it, vi } from 'vite-plus/test'

// via the package surface: `exports` does not publish dist/, so a deep import does not resolve
import { Parser, YT } from 'youtubei.js'

import { createYoutubeSource } from '../../../../src/sources/youtube'
import { normalizeFeaturedVideo } from '../../../../src/sources/youtube/normalize'
import fixture from '../../fixtures/channel-home.json'

/* channel-home.json is the signed-out browse of Linus Tech Tips captured on 2026-11-05, cut to one item per row and
   stripped of tracking and playback fields: the featured video, then a Videos row, a channels row, a Playlists row, a
   Shorts row, a Posts row and a Collaborations row. It runs through the real upstream parser, since the node shapes are
   what is read. The Channel has no actions, so any tab other than the one the browse landed on throws instead of
   browsing again. */

const CHANNEL_ID = 'UCXuqSBlHAE6Xw-yeJA0Tunw'

const sourceFor = () => createYoutubeSource({
  fetch: globalThis.fetch,
  createClient: async () => ({
    getChannel: async () => new YT.Channel(undefined as never, Parser.parseResponse(fixture as never), true),
  }) as never,
})

describe('channel Home tab', () => {
  it('opens Channels from the parsed Home shelf, without issuing a second browse', async () => {
    const getChannel = vi.fn(async () => new YT.Channel(undefined as never, Parser.parseResponse(fixture as never), true))
    const source = createYoutubeSource({ fetch: globalThis.fetch, createClient: async () => ({ getChannel }) as never })
    const home = await source.channel(CHANNEL_ID)
    const creators = await source.channel(CHANNEL_ID, 'CHANNELS')
    expect(home.availableTabs).toContain('CHANNELS')
    expect(home.featuredChannels).toBeUndefined()
    expect(creators.tab).toBe('CHANNELS')
    expect(creators.featuredChannels).toEqual(home.home?.shelves[1]?.channels)
    expect(creators.home).toBeUndefined()
    expect(creators.videos.items).toEqual([])
    expect(getChannel).toHaveBeenCalledOnce()
  })

  it('uses only creator tiles and keeps their first occurrence across localized and mixed shelves', async () => {
    const creator = (id: string, name: string) => ({ type: 'GridChannel', author: { id, name } })
    const shelf = (title: string, items: unknown[]) => ({ type: 'Shelf', title, content: { items } })
    const nodes = [
      shelf('おすすめ', [
        creator('UC-C', 'C'), creator('UC-A', 'A'), creator(CHANNEL_ID, 'Self'), creator('UC-Z', ''),
        { type: 'Video', id: 'video', title: 'Video', author: { id: 'UC-B', name: 'Video author' } },
      ]),
      shelf('Autres chaînes', [
        creator('UC-C', 'Repeated'), { type: 'Channel', author: { id: 'UC-D', name: 'D' } },
        { type: 'LockupView', content_type: 'CHANNEL', content_id: 'UC-E', metadata: { title: 'E' } },
      ]),
    ]
    const source = createYoutubeSource({
      fetch: globalThis.fetch,
      createClient: async () => ({
        getChannel: async () => ({
          has_home: true, has_playlists: true, has_about: true, has_search: true,
          current_tab: { content: { contents: [{ contents: nodes }] } },
        }),
      }) as never,
    })
    const page = await source.channel(CHANNEL_ID, 'CHANNELS')
    expect(page.availableTabs).toEqual(['HOME', 'PLAYLISTS', 'CHANNELS', 'ABOUT', 'SEARCH'])
    expect(page.featuredChannels?.map(({ id, name }) => [id, name])).toEqual([
      ['UC-C', 'C'], ['UC-A', 'A'], ['UC-D', 'D'], ['UC-E', 'E'],
    ])
  })

  it('omits empty Channels and shares one resolved handle browse between About and other tabs', async () => {
    const getAbout = vi.fn(async () => ({ metadata: {
      canonical_channel_url: 'https://www.youtube.com/@demo',
      view_count: '1.234.567 Aufrufe',
      joined_date: { text: 'Seit 2011' },
    } }))
    const getChannel = vi.fn(async () => ({ has_home: true, has_about: true, getAbout }))
    const resolveURL = vi.fn(async () => ({ payload: { browseId: CHANNEL_ID } }))
    const source = createYoutubeSource({ fetch: globalThis.fetch, createClient: async () => ({ getChannel, resolveURL }) as never })
    const page = await source.channel('@demo', 'CHANNELS')
    expect(page.tab).toBe('HOME')
    expect(page.availableTabs).toEqual(['HOME', 'ABOUT'])
    expect(page.featuredChannels).toBeUndefined()
    const about = await source.channel('@demo', 'ABOUT')
    expect(about.tab).toBe('ABOUT')
    expect(about.home).toBeUndefined()
    expect(about.videos.items).toEqual([])
    expect(getAbout).not.toHaveBeenCalled()
    expect(await source.channelAbout('@demo')).toMatchObject({
      canonicalUrl: 'https://www.youtube.com/@demo', viewCountText: '1.234.567 Aufrufe', joinedDateText: 'Seit 2011',
    })
    expect(getAbout).toHaveBeenCalledOnce()
    expect(getChannel).toHaveBeenCalledOnce()
    expect(resolveURL).toHaveBeenCalledOnce()
  })

  it('opens on Home with the featured video and the rows in upstream order, off the one browse', async () => {
    const page = await sourceFor().channel(CHANNEL_ID)
    expect(page.tab).toBe('HOME')
    expect(page.availableTabs).toContain('VIDEOS')
    expect(page.videos.items).toEqual([])
    expect(page.home?.featured).toMatchObject({ id: 'IA9LlfQ9X-Q', title: 'I Bought EVERY Tech Ad I Saw for a MONTH' })
    // Collaborations follows the Shorts row upstream, so a read of all Shelf nodes and then all ReelShelf nodes puts it before Shorts
    expect(page.home?.shelves.map((shelf) => shelf.title)).toEqual(['Videos', 'Featured Channels', 'Playlists', 'Shorts', 'Posts', 'Collaborations'])
  })

  it('reads each row as the kind of item it holds', async () => {
    const [videos, channels, playlists, shorts] = (await sourceFor().channel(CHANNEL_ID)).home?.shelves ?? []
    expect(videos).toMatchObject({ url: '/@LinusTechTips/videos?view=0&sort=dd&shelf_id=4', videos: [{ id: 'AAraNufcrW4' }], playlists: [], channels: [] })
    expect(channels?.channels).toMatchObject([{ id: 'UCdBK94H6oZT2Q7l0-b0xmMg', subscriberCountText: '2.55M subscribers' }])
    expect(channels?.videos).toEqual([])
    expect(playlists?.playlists).toMatchObject([{ id: expect.stringMatching(/^PL/) }])
    expect(playlists?.videos).toEqual([])
    expect(shorts?.shorts).toMatchObject([{ id: '9st7OYkUHJk', isShort: true }])
  })

  it('reads the channel\'s own posts, which its Home lays sideways, with the row\'s link to the Posts tab', async () => {
    const posts = (await sourceFor().channel(CHANNEL_ID)).home?.shelves.find((shelf) => shelf.title === 'Posts')
    expect(posts).toMatchObject({ url: `/channel/${CHANNEL_ID}/posts`, expandable: undefined, videos: [] })
    expect(posts?.posts).toMatchObject([{
      id: 'Ugkx4sDqy43oCEZaeQ3ViukscBcUjRVv1ygy',
      author: { id: CHANNEL_ID, name: 'Linus Tech Tips' },
      attachedImage: expect.stringMatching(/^https:\/\/yt3\.ggpht\.com\//),
    }])
  })

  // the avatar still taps through to the channel, so a byline read off the first part named the channel '775K'
  it('names no channel on the channel\'s own videos, whose one row is the views and the date', async () => {
    const page = await sourceFor().channel(CHANNEL_ID)
    const own = page.home?.shelves[0]?.videos[0]
    expect(own).toMatchObject({ id: 'AAraNufcrW4', viewCount: '775K', publishedText: '19h ago' })
    expect(own?.channel).toBeUndefined()
    expect(page.channel.name).toBe('Linus Tech Tips')
  })

  it('reads a collaboration\'s views and date off the row after its two names', async () => {
    const collaboration = (await sourceFor().channel(CHANNEL_ID)).home?.shelves.at(-1)?.videos[0]
    expect(collaboration).toMatchObject({ id: 'LttGyjX-QxE', viewCount: '2.1M', publishedText: '3w ago' })
  })

  it('extracts structured description runs, unwrapped outbound URLs, duration and inline preview params on featured video', () => {
    const parsed = Parser.parseItem({
      channelVideoPlayerRenderer: {
        videoId: 'KTDJiVpSDTI',
        title: { runs: [{ text: 'Can You Trust MKBHD?' }] },
        description: {
          runs: [
            { text: 'Part 1: ' },
            {
              text: 'https://youtu.be/5nLWTVTwOhY',
              navigationEndpoint: { watchEndpoint: { videoId: '5nLWTVTwOhY', startTimeSeconds: 0 } },
            },
            { text: '\n\nMerch: ' },
            {
              text: 'http://shop.MKBHD.com',
              navigationEndpoint: {
                urlEndpoint: {
                  url: 'https://www.youtube.com/redirect?event=video_description&redir_token=t&q=http%3A%2F%2Fshop.MKBHD.com%2F',
                },
              },
            },
            { text: ' ' },
            {
              text: '#MKBHD',
              navigationEndpoint: { browseEndpoint: { browseId: 'FEhashtag' } },
            },
          ],
        },
        viewCountText: { simpleText: '3,733,249 views' },
        publishedTimeText: { runs: [{ text: '4d ago' }] },
        inlinePlaybackEndpoint: {
          watchEndpoint: {
            videoId: 'KTDJiVpSDTI',
            playerParams: 'YAHIAQGiBhUBAym6iwhfDrouoDm8lsMbcGhXRAE%3D',
          },
        },
      },
    } as never)

    expect(normalizeFeaturedVideo(parsed)).toMatchObject({
      id: 'KTDJiVpSDTI',
      title: 'Can You Trust MKBHD?',
      inlinePlayerParams: 'YAHIAQGiBhUBAym6iwhfDrouoDm8lsMbcGhXRAE=',
      descriptionRuns: [
        { text: 'Part 1: ' },
        { text: 'https://youtu.be/5nLWTVTwOhY', videoId: '5nLWTVTwOhY', startSeconds: 0 },
        { text: '\n\nMerch: ' },
        { text: 'http://shop.MKBHD.com', url: 'http://shop.mkbhd.com/' },
        { text: ' ' },
        { text: '#MKBHD', browseId: 'FEhashtag' },
      ],
    })
  })

  it('borrows duration and higher-res still for the featured video when it also appears in a Home shelf', async () => {
    const clone = structuredClone(fixture) as Record<string, unknown>
    const tabs = (clone.contents as { twoColumnBrowseResultsRenderer: { tabs: { tabRenderer: { content: { sectionListRenderer: { contents: { itemSectionRenderer: { contents: Record<string, unknown>[] } }[] } } } }[] } }).twoColumnBrowseResultsRenderer.tabs
    const featuredNode = tabs[0]!.tabRenderer.content.sectionListRenderer.contents[0]!.itemSectionRenderer.contents[0]!.channelVideoPlayerRenderer as { videoId: string }
    featuredNode.videoId = 'AAraNufcrW4'
    const source = createYoutubeSource({
      fetch: globalThis.fetch,
      createClient: async () => ({
        getChannel: async () => new YT.Channel(undefined as never, Parser.parseResponse(clone as never), true),
      }) as never,
    })
    const page = await source.channel(CHANNEL_ID)
    expect(page.home?.featured).toMatchObject({
      id: 'AAraNufcrW4',
      durationSeconds: 981,
      thumbnail: expect.stringContaining('hq720_custom_2.jpg'),
    })
  })
})
