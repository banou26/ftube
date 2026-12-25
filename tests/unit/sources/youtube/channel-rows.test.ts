import { describe, expect, it } from 'vite-plus/test'

import { Parser } from 'youtubei.js'

import { createYoutubeSource } from '../../../../src/sources/youtube'
import { normalizeChannelShelf } from '../../../../src/sources/youtube/normalize'

/* Rows of a channel's Home as youtube.com sent them signed out on 2026-12-25, cut to the fields that are read. */

const shelf = (items: object[], extra: object = {}) => ({
  shelfRenderer: { title: { runs: [{ text: 'A row' }] }, content: { horizontalListRenderer: { items } }, ...extra },
})

const row = (items: object[], extra?: object) => normalizeChannelShelf(Parser.parseItem(shelf(items, extra) as never))

/** The Home of a channel whose page holds these nodes. */
const home = async (channelId: string, ...nodes: object[]) => {
  const contents = nodes.map(node => Parser.parseItem(node as never))
  const source = createYoutubeSource({
    fetch: globalThis.fetch,
    createClient: async () => ({
      getChannel: async () => ({ has_home: true, current_tab: { content: { contents: [{ contents }] } } }),
    }) as never,
  })
  return (await source.channel(channelId)).home
}

const lockup = (kind: string, id: string, title: string, rows: object[][], description?: string) => ({ lockupViewModel: {
  contentType: `LOCKUP_CONTENT_TYPE_${kind}`,
  contentId: id,
  metadata: { lockupMetadataViewModel: {
    title: { content: title },
    metadata: { contentMetadataViewModel: { metadataRows: [
      ...rows.map(metadataParts => ({ metadataParts })),
      ...(description ? [{
        metadataParts: [{ text: { content: description } }],
        lockupContentMetadataRowExtension: { contentType: 'METADATA_ROW_CONTENT_TYPE_DESCRIPTION' },
      }] : []),
    ] } },
  } },
} })

const short = (id: string, title: string) => ({ shortsLockupViewModel: {
  entityId: `shorts-shelf-item-${id}`,
  onTap: { innertubeCommand: { reelWatchEndpoint: { videoId: id, sequenceParams: `after-${id}` } } },
  overlayMetadata: { primaryText: { content: title } },
} })

const own = (id: string, title: string) => lockup('VIDEO', id, title, [[{ text: { content: '94K' } }, { text: { content: '18h ago' } }]])

describe('a row that mixes videos and Shorts', () => {
  it('keeps the Shorts among the videos, each in its place', () => {
    const mixed = row([short('B4htzGNMqNA', 'Tensions'), own('39n5BNubF8k', 'Ceasefire'), short('rBKDLJfKvGk', 'Eerie music')])
    expect(mixed?.videos).toMatchObject([
      { id: 'B4htzGNMqNA', isShort: true },
      { id: '39n5BNubF8k', viewCount: '94K', publishedText: '18h ago' },
      { id: 'rBKDLJfKvGk', isShort: true },
    ])
    expect(mixed?.shorts).toMatchObject([
      { id: 'B4htzGNMqNA', shortsSequence: 'after-B4htzGNMqNA' },
      { id: 'rBKDLJfKvGk', shortsSequence: 'after-rBKDLJfKvGk' },
    ])
  })

  it('leaves a row of one kind as it was', () => {
    expect(row([short('B4htzGNMqNA', 'Tensions'), short('rBKDLJfKvGk', 'Eerie music')]))
      .toMatchObject({ videos: [], shorts: [{ id: 'B4htzGNMqNA' }, { id: 'rBKDLJfKvGk' }] })
    expect(row([own('39n5BNubF8k', 'Ceasefire')])).toMatchObject({ videos: [{ id: '39n5BNubF8k' }], shorts: [] })
  })
})

const NBC = 'UCeY0bbntWzzVIaj2z3QigXg'

const channelPart = (id: string, name: string) => ({ text: {
  content: name,
  commandRuns: [{ startIndex: 0, length: name.length, onTap: { innertubeCommand: { browseEndpoint: { browseId: id } } } }],
} })

const badged = (node: ReturnType<typeof lockup>, text: string, style: string) => ({ lockupViewModel: { ...node.lockupViewModel, contentImage: { thumbnailViewModel: {
  image: { sources: [{ url: 'https://i.ytimg.com/vi/2u1tIBwoSN0/hq720_live.jpg', width: 336, height: 188 }] },
  overlays: [{ thumbnailBottomOverlayViewModel: { badges: [{ thumbnailBadgeViewModel: { text, badgeStyle: `THUMBNAIL_OVERLAY_BADGE_STYLE_${style}` } }] } }],
} } } })

const live = (node: ReturnType<typeof lockup>) => badged(node, 'LIVE', 'LIVE')

// @NFL's Live tab, whose coming games send a date and no count
describe('a coming game among the live streams', () => {
  it('says its date, and nothing in place of its viewers', () => {
    const game = row([{ gridVideoRenderer: {
      videoId: 'CzIdtxJyU5g',
      title: { runs: [{ text: 'New England Patriots at New York Jets' }] },
      publishedTimeText: { simpleText: 'Sun, Dec 27, 6:00 PM' },
      thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { text: { simpleText: 'Upcoming' }, style: 'UPCOMING' } }],
    } }])?.videos[0]
    expect(game).toMatchObject({ id: 'CzIdtxJyU5g', publishedText: 'Sun, Dec 27, 6:00 PM' })
    expect(game?.viewCount).toBeUndefined()
  })
})

describe('playlists and stations in a row', () => {
  const playlist = (kind: string, id: string, title: string, maker: object) =>
    lockup(kind, id, title, [[maker, { text: { content: 'Playlist' } }], [{ text: { content: 'View full playlist' } }]])

  it('says whose a playlist is, with every artist of an album', () => {
    const channel = 'UCSc8lYlSyXiKeYhlIop8Ykg'
    expect(row([
      playlist('PLAYLIST', 'PLhowtobecome', 'How to Become', channelPart(channel, 'Study Hall ')),
      playlist('ALBUM', 'OLAK5uy_lulu', 'Lulu', channelPart(channel, 'Lou Reed, Metallica')),
      playlist('PLAYLIST', 'PLunnamed', 'Unnamed', { text: { content: 'Playlist' } }),
    ])?.playlists.map(({ id, maker }) => [id, maker])).toEqual([
      ['PLhowtobecome', 'Study Hall'], ['OLAK5uy_lulu', 'Lou Reed, Metallica'], ['PLunnamed', undefined],
    ])
  })

  // @LofiGirl's radios, where one of twelve came as a STATION
  it('takes a stream that runs round the clock for what it is, with how many watch it', () => {
    const maker = channelPart('UCSJ4gkVC6NrvII8umztf0Ow', 'Lofi Girl')
    const watched = (id: string, kind: string, title: string, viewers: string) =>
      badged(lockup(kind, id, title, [[maker], [{ text: { content: viewers } }]]), kind === 'STATION' ? 'STATION' : 'LIVE', 'LIVE')
    const radios = row([
      watched('jfKfPfyJRdk', 'VIDEO', 'beats to study to', '5.8K watching'),
      watched('SzXRVyrazYs', 'STATION', 'calm ambient', '482 watching'),
      watched('4xDzrJKXOOY', 'VIDEO', 'beats to chill to', '929 watching'),
    ])
    expect(radios?.playlists).toEqual([])
    expect(radios?.videos).toMatchObject([
      { id: 'jfKfPfyJRdk' }, { id: 'SzXRVyrazYs', isLive: true, viewCount: '482 watching' }, { id: '4xDzrJKXOOY' },
    ])
  })
})

it('starts a row\'s playlist where youtube.com has Play all, and offers none for a row of joint videos', () => {
  const playAll = (url: string, watchEndpoint: object) => ({ playAllButton: { buttonRenderer: {
    text: { runs: [{ text: 'Play all' }] },
    navigationEndpoint: { commandMetadata: { webCommandMetadata: { url } }, watchEndpoint },
  } } })
  const videos = [own('39n5BNubF8k', 'Nightly News')]
  expect(row(videos, playAll('/watch?v=39n5BNubF8k&list=PLnightly&pp=gAQB', { videoId: '39n5BNubF8k', playlistId: 'PLnightly' }))?.playAllUrl)
    .toBe('/watch?v=39n5BNubF8k&list=PLnightly')
  expect(row(videos, playAll('/watch_videos?video_ids=39n5BNubF8k%2CB4htzGNMqNA&title=Collaborations', { videoId: '39n5BNubF8k' }))?.playAllUrl).toBeUndefined()
  expect(row(videos)?.playAllUrl).toBeUndefined()
})

it('names the makers of a joint video that come without a link', () => {
  const [joint] = row([lockup('VIDEO', 'jointvideo1', 'Christmas ideas', [
    [{ text: { content: 'A Potter and 2 more' } }, { text: { content: '263' } }, { text: { content: '5mo ago' } }],
  ])])?.videos ?? []
  expect(joint).toMatchObject({ byline: [{ text: 'A Potter and 2 more' }], viewCount: '263', publishedText: '5mo ago' })
})

// @LofiGirl's Live tab, with a stream that ran for years
it('reads the length of a stream of more than a thousand hours', () => {
  const [stream] = row([badged(own('5qap5aO4i9A', 'beats to relax to'), '20,843:43:51', 'DEFAULT')])?.videos ?? []
  expect(stream?.durationSeconds).toBe(20_843 * 3600 + 43 * 60 + 51)
})

describe('the live programme that leads a news channel\'s Home', () => {
  const programme = live(lockup('VIDEO', '2u1tIBwoSN0', 'LIVE: NBC News NOW', [
    [channelPart(NBC, 'NBC News'), { text: { content: '1.4K watching' } }],
  ], 'NBC News NOW is live.'))
  const lead = {
    id: '2u1tIBwoSN0', isLive: true, viewCount: '1.4K watching', descriptionSnippet: 'NBC News NOW is live.', channel: { id: NBC, name: 'NBC News' },
  }

  it('comes first, with its channel, its viewers and its description', async () => {
    const page = await home(NBC, { channelFeaturedContentRenderer: { items: [programme] } }, shelf([own('39n5BNubF8k', 'Nightly News')]))
    expect(page?.shelves).toMatchObject([{ lead: true, videos: [lead] }, { videos: [{ id: '39n5BNubF8k' }] }])
    expect(page?.shelves[1]?.lead).toBeUndefined()
  })

  // the app's cache keeps one copy of a video, and the later one, without channel and description, would take both away
  it('is the same in the row of live videos below, which sends neither its channel nor its description', async () => {
    const twin = live(lockup('VIDEO', '2u1tIBwoSN0', 'LIVE: NBC News NOW', [[{ text: { content: '1.4K watching' } }]]))
    const page = await home(NBC, { channelFeaturedContentRenderer: { items: [programme] } }, shelf([twin]))
    expect(page?.shelves[1]).toMatchObject({ uploads: true, videos: [lead] })
  })
})
