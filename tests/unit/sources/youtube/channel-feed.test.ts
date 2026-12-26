import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { Parser } from 'youtubei.js'

import { channelFeedUrl, createPacer, isChannelId, parseChannelFeed, timeFromAgo } from '../../../../src/sources/youtube/channel-feed'
import { createYoutubeSource } from '../../../../src/sources/youtube'
import notFound from '../../fixtures/feed-404.html?raw'
import feed from '../../fixtures/uulf-computerphile.xml?raw'
import listRows from '../../fixtures/video-list-rows.json'

/* uulf-computerphile.xml is Computerphile's UULF feed (long uploads only) as YouTube served it on 2026-11-01.
   feed-404.html is the feed server's answer to a feed it does not have, recorded on 2026-11-09; by public reports it
   gives this answer to every feed while it is down. video-list-rows.json is the list YouTube made for six videos on
   2026-12-26, cut down by the request itself: a video, a stream that runs, one to come, one that is over, a Short, a
   stream without a recording, and the video that every list has at its end. The lists of a channel's uploads have the
   same rows. */

const CHANNEL = 'UC9-y-6csu5WGm29I7JiwpnA'

const entry = (fields: string) => `<entry>${fields}</entry>`

describe('channel uploads feed', () => {
  it('reads every entry of a real feed', () => {
    const videos = parseChannelFeed(feed)
    expect(videos).toHaveLength(15)
    expect(videos[0]).toEqual({
      id: 'NDgS__J1U-M',
      title: 'The Private Key Mistake! (TLS Key set to "4") - Computerphile',
      description: [
        "You actually have to work quite hard to set a private key to the number 4! - Dr Tim Muller takes us through the problems with 'randomly' assigning a 120 digit number to the value '4'",
        'Computerphile is supported by Jane Street. Learn more about them (and exciting career opportunities) at: https://jane-st.co/computerphile',
        'This video was filmed and edited by Sean Riley.',
        "Computerphile is a sister project to Brady Haran's Numberphile. More at https://www.bradyharanblog.com",
      ].join('\n\n'),
      thumbnail: 'https://i3.ytimg.com/vi/NDgS__J1U-M/hqdefault.jpg',
      viewCount: '173007',
      publishedAt: '2026-10-30T15:47:25.000Z',
      badges: [],
      channel: { id: CHANNEL, name: 'Computerphile' },
    })
    expect(new Set(videos.map(video => video.id)).size).toBe(15)
    expect(videos.every(video => video.channel?.id === CHANNEL && video.publishedAt && video.viewCount)).toBe(true)
  })

  it('decodes the entities upstream escapes in titles', () => {
    const titles = parseChannelFeed(feed).map(video => video.title)
    expect(titles).toContain('Multiplayer Gaming & Flight Simulation - Computerphile')
    expect(titles.some(title => title.includes('&amp;') || title.includes('&quot;'))).toBe(false)
    expect(parseChannelFeed(entry('<yt:videoId>abcdefghijk</yt:videoId><title>&lt;3 &#39;n&#x27; &#128512;</title>'))[0]?.title)
      .toBe('<3 \'n\' \u{1F600}')
  })

  it('drops an entry without a video id or a title, and keeps one without a date', () => {
    const videos = parseChannelFeed([
      entry('<title>No id</title>'),
      entry('<yt:videoId>abcdefghijk</yt:videoId>'),
      entry('<yt:videoId>not an id</yt:videoId><title>Bad id</title>'),
      entry('<yt:videoId>lmnopqrstuv</yt:videoId><title>Kept</title><published>soon</published>'),
    ].join(''))
    expect(videos).toEqual([{ id: 'lmnopqrstuv', title: 'Kept', description: undefined, badges: [], publishedAt: undefined, thumbnail: undefined, viewCount: undefined, channel: undefined }])
  })

  it('tells a Short by its link, where a feed has every kind', () => {
    const linked = (id: string, path: string) =>
      entry(`<yt:videoId>${id}</yt:videoId><title>Any</title><link rel="alternate" href="https://www.youtube.com/${path}${id}"/><media:thumbnail url="https://i4.ytimg.com/vi/${id}/hqdefault.jpg" width="480" height="360"/>`)
    const videos = parseChannelFeed(linked('dQ9NDe3BaEk', 'watch?v=') + linked('aAbSWX4KpUI', 'shorts/'))
    expect(videos.map(({ id, isShort, thumbnail }) => [id, isShort, thumbnail])).toEqual([
      ['dQ9NDe3BaEk', undefined, 'https://i4.ytimg.com/vi/dQ9NDe3BaEk/hqdefault.jpg'],
      ['aAbSWX4KpUI', true, 'https://i.ytimg.com/vi_webp/aAbSWX4KpUI/hq720.webp'],
    ])
  })

  it('reads an empty feed as no videos', () => {
    expect(parseChannelFeed('<?xml version="1.0"?><feed><title>Videos</title></feed>')).toEqual([])
  })

  it('asks for the long uploads playlist, with a query string that changes every 10 minutes', () => {
    const at = Date.UTC(2026, 10, 1, 12, 0, 0)
    const url = new URL(channelFeedUrl(CHANNEL, at))
    expect(url.origin + url.pathname).toBe('https://www.youtube.com/feeds/videos.xml')
    expect(url.searchParams.get('playlist_id')).toBe('UULF9-y-6csu5WGm29I7JiwpnA')
    expect(new URL(channelFeedUrl(CHANNEL, at, { everyKind: true })).searchParams.get('playlist_id')).toBe('UU9-y-6csu5WGm29I7JiwpnA')
    expect(channelFeedUrl(CHANNEL, at + 9 * 60_000)).toBe(channelFeedUrl(CHANNEL, at))
    expect(channelFeedUrl(CHANNEL, at + 10 * 60_000)).not.toBe(channelFeedUrl(CHANNEL, at))
  })

  it('dates a video from its relative time, in the short and the long wording', () => {
    const now = Date.UTC(2026, 10, 9, 12, 0, 0)
    const ago = (text: string) => timeFromAgo(text, now)
    expect(ago('6d ago')).toBe('2026-11-03T12:00:00.000Z')
    expect(ago('19h ago')).toBe('2026-11-08T17:00:00.000Z')
    expect(ago('5m ago')).toBe('2026-11-09T11:55:00.000Z')
    expect(ago('1mo ago')).toBe('2026-10-10T12:00:00.000Z')
    expect(ago('2w ago')).toBe('2026-10-26T12:00:00.000Z')
    expect(ago('1y ago')).toBe('2025-11-09T12:00:00.000Z')
    expect(ago('3 days ago')).toBe('2026-11-06T12:00:00.000Z')
    expect(ago('Streamed 2 months ago')).toBe('2026-09-10T12:00:00.000Z')
    expect(ago('30 seconds ago')).toBe('2026-11-09T11:59:30.000Z')
    expect(ago('Premieres in 2 days')).toBeUndefined()
    expect(timeFromAgo(undefined, now)).toBeUndefined()
  })

  it('tells a channel id from a handle or a playlist id', () => {
    expect(isChannelId(CHANNEL)).toBe(true)
    expect(isChannelId('@Computerphile')).toBe(false)
    expect(isChannelId('UULF9-y-6csu5WGm29I7JiwpnA')).toBe(false)
    expect(isChannelId(`${CHANNEL}x`)).toBe(false)
  })
})

describe('feed pacing', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('starts tasks at least 100 ms apart, in call order', async () => {
    vi.useFakeTimers()
    const pace = createPacer(100)
    const starts: [number, number][] = []
    const begin = Date.now()
    const runs = [0, 1, 2, 3].map(index => pace(async () => {
      starts.push([index, Date.now() - begin])
      return index
    }))
    expect(starts).toEqual([[0, 0]])
    await vi.advanceTimersByTimeAsync(99)
    expect(starts).toEqual([[0, 0]])
    await vi.advanceTimersByTimeAsync(1)
    expect(starts).toEqual([[0, 0], [1, 100]])
    await vi.advanceTimersByTimeAsync(200)
    expect(starts).toEqual([[0, 0], [1, 100], [2, 200], [3, 300]])
    await expect(Promise.all(runs)).resolves.toEqual([0, 1, 2, 3])
  })

  it('starts at once after a quiet spell', async () => {
    vi.useFakeTimers()
    const pace = createPacer(100)
    await pace(async () => {})
    await vi.advanceTimersByTimeAsync(500)
    let started = false
    void pace(async () => {
      started = true
    })
    expect(started).toBe(true)
  })
})

describe('channelUploads', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const sourceWith = (
    fetch: (url: string) => Promise<Response>,
    execute: (endpoint: string, args: unknown) => Promise<unknown> = async () => ({}),
  ) => createYoutubeSource({
    fetch: fetch as typeof globalThis.fetch,
    createClient: async () => ({ actions: { execute } }) as never,
  })

  const madeList = { data: { contents: { twoColumnWatchNextResults: { playlist: { playlist: { playlistId: 'TLGGmade' } } } } } }

  it('reads the feed through the source fetch and fills in durations from a list of its videos', async () => {
    const urls: string[] = []
    const asked: unknown[] = []
    const source = sourceWith(
      async (url) => {
        urls.push(url)
        return new Response(feed)
      },
      async (endpoint, args) => {
        asked.push(args)
        return endpoint.startsWith('/next?')
          ? madeList
          : { contents_memo: new Map([['LockupView', ['NDgS__J1U-M', 'cI8IquVEyVY'].map((id, index) => ({
              content_type: 'VIDEO',
              content_id: id,
              content_image: { overlays: [{ badges: [{ text: ['24:36', '10:12'][index] }] }] },
              metadata: { title: { text: 'Ignored' } },
            }))]]) }
      },
    )
    const videos = await source.channelUploads(CHANNEL)
    expect(videos).toHaveLength(15)
    expect(new URL(urls[0]!).searchParams.get('playlist_id')).toBe('UULF9-y-6csu5WGm29I7JiwpnA')
    expect(asked).toEqual([
      { videoId: 'NDgS__J1U-M', params: expect.stringMatching(/^KgtORGdTX19KMVUtTS/) },
      { browseId: 'VLTLGGmade', parse: true },
    ])
    expect(videos[0]?.durationSeconds).toBe(1476)
    expect(videos[0]?.publishedAt).toBe('2026-10-30T15:47:25.000Z')
    expect(videos[0]?.viewCount).toBe('173007')
    expect(videos[1]?.durationSeconds).toBe(612)
  })

  it('says how long videos are and which are live or to come, in one list for all of them', async () => {
    const asked: [string, unknown][] = []
    const source = sourceWith(
      async () => { throw new Error('read a feed') },
      async (endpoint, args) => {
        asked.push([endpoint, args])
        return endpoint.startsWith('/next?') ? madeList : Parser.parseResponse(listRows as never)
      },
    )
    const ids = ['dQ9NDe3BaEk', '-7rurBIgjgw', 'PhI1EBqEcmc', '0ZozwjqRTt4', 'aAbSWX4KpUI', 'yFeEP5P1pE8']
    const videos = await source.videosNow(ids)
    expect(asked).toHaveLength(2)
    expect(asked[0]![1]).toEqual({
      videoId: 'dQ9NDe3BaEk',
      // a last one, 'jNQXAC9IVRw', so that no list is of Shorts alone
      params: 'KgtkUTlORGUzQmFFayoLLTdydXJCSWdqZ3cqC1BoSTFFQnFFY21jKgswWm96d2pxUlR0NCoLYUFiU1dYNEtwVUkqC3lGZUVQNVAxcEU4KgtqTlFYQUM5SVZSdw==',
    })
    expect(videos.map(({ id, durationSeconds, viewCount, publishedText, isLive, isUpcoming }) =>
      [id, durationSeconds, viewCount, publishedText, isLive, isUpcoming])).toEqual([
      ['dQ9NDe3BaEk', 100, '64K views', '1 day ago', undefined, undefined],
      ['-7rurBIgjgw', undefined, '87 watching', undefined, true, undefined],
      ['PhI1EBqEcmc', undefined, '17 waiting', 'Scheduled for 12/28/26, 3:00\u202fAM', undefined, true],
      ['0ZozwjqRTt4', 29_473, '302K views', 'Streamed 1 day ago', undefined, undefined],
      ['aAbSWX4KpUI', 23, '330K views', '2 days ago', undefined, undefined],
      ['yFeEP5P1pE8', undefined, 'No views', '2 days ago', undefined, undefined],
    ])
    expect(videos[1]?.channel).toMatchObject({ id: 'UCLA_DiR1FfKNvjuUpBHmylQ', name: 'NASA', avatar: expect.stringMatching(/^https:\/\/yt3\.ggpht\.com\//) })
  })

  it('reads the picture of a channel out of an answer that has little else', async () => {
    const asked: [string, unknown][] = []
    const source = sourceWith(
      async () => { throw new Error('read a feed') },
      async (endpoint, args) => {
        asked.push([endpoint, args])
        return { data: asked.length > 1 ? {} : { metadata: { channelMetadataRenderer: {
          title: 'Computerphile', avatar: { thumbnails: [{ url: 'https://yt3.googleusercontent.com/computerphile=s900-c-k-c0x00ffffff-no-rj' }] },
        } } } }
      },
    )
    await expect(source.channelPicture(CHANNEL)).resolves.toEqual({ id: CHANNEL, name: 'Computerphile', avatar: 'https://yt3.googleusercontent.com/computerphile=s900-c-k-c0x00ffffff-no-rj' })
    await expect(source.channelPicture(CHANNEL)).resolves.toBeUndefined()
    expect(asked[0]).toEqual([expect.stringMatching(/^\/browse\?\$fields=metadata\//), { browseId: CHANNEL }])
  })

  it('reads every kind of upload from a feed of its own', async () => {
    const urls: string[] = []
    const source = sourceWith(
      async (url) => {
        urls.push(url)
        return new Response(feed)
      },
      async () => { throw new Error('asked for more') },
    )
    await expect(source.channelUploads(CHANNEL, false, true)).resolves.toHaveLength(15)
    expect(urls.map(url => new URL(url).searchParams.get('playlist_id'))).toEqual(['UU9-y-6csu5WGm29I7JiwpnA'])
  })

  it('keeps the feed results when the list for their durations fails', async () => {
    const source = sourceWith(
      async () => new Response(feed),
      async () => { throw new Error('browse failed') },
    )
    const videos = await source.channelUploads(CHANNEL)
    expect(videos).toHaveLength(15)
    expect(videos[0]?.id).toBe('NDgS__J1U-M')
    expect(videos[0]?.durationSeconds).toBeUndefined()
  })

  it('never treats an unreadable or incomplete response as an empty inactive channel', async () => {
    for (const response of [
      '<html>Temporarily unavailable</html>',
      '<feed><title>Uploads</title>',
      '<feed><entry><title>Missing ID</title></entry></feed>',
    ]) {
      const source = sourceWith(async () => new Response(response))
      await expect(source.channelUploads(CHANNEL, false)).rejects.toThrow('incomplete upload history')
    }
    const empty = sourceWith(async () => new Response('<?xml version="1.0"?><feed><title>Uploads</title></feed>'))
    await expect(empty.channelUploads(CHANNEL, false)).resolves.toEqual([])
  })

  it('asks for no durations when includeDurations is false', async () => {
    let asked = 0
    const source = sourceWith(
      async () => new Response(feed),
      async () => {
        asked += 1
        return madeList
      },
    )
    const videos = await source.channelUploads(CHANNEL, false)
    expect(videos).toHaveLength(15)
    expect(asked).toBe(0)
    expect(videos[0]?.publishedAt).toBe('2026-10-30T15:47:25.000Z')
    expect(videos[0]?.durationSeconds).toBeUndefined()
  })

  const feedsDown = async () => new Response(notFound, { status: 404, headers: { 'content-type': 'text/html; charset=UTF-8' } })
  // a list of a channel's uploads, in which all have an age or are live or to come
  const uploadsList = (times = 1) => {
    const { contents } = structuredClone(listRows)
    const section = contents.twoColumnBrowseResultsRenderer.tabs[0]!.tabRenderer.content.sectionListRenderer.contents[0]!.itemSectionRenderer
    const uploads = section.contents.slice(0, -1)
    section.contents = Array.from({ length: times }, () => uploads).flat()
    return Parser.parseResponse({ contents } as never)
  }
  // a list of nothing but Shorts, cut down to their ids as FTube asks for it
  const shortsList = { data: { contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: [{ richGridRenderer: { contents: [
    { richItemRenderer: { content: { shortsLockupViewModel: { onTap: { innertubeCommand: { reelWatchEndpoint: { videoId: 'aAbSWX4KpUI' } } } } } } },
  ] } }] } }] } } } }] } } } }

  it('reads the list that a feed is made of when the feed server fails, dated off its relative times', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.UTC(2026, 11, 26, 12, 0, 0))
    const asked: unknown[] = []
    const source = sourceWith(feedsDown, async (_, args) => {
      asked.push(args)
      return uploadsList()
    })
    const videos = await source.channelUploads(CHANNEL)
    expect(asked).toEqual([{ browseId: 'VLUULF9-y-6csu5WGm29I7JiwpnA', parse: true }])
    expect(videos.map(({ id, viewCount, publishedAt }) => [id, viewCount, publishedAt])).toEqual([
      ['dQ9NDe3BaEk', '64000', '2026-12-25T12:00:00.000Z'],
      ['-7rurBIgjgw', '87', '2026-12-26T12:00:00.000Z'],
      ['PhI1EBqEcmc', '17', '2026-12-26T12:00:00.000Z'],
      ['0ZozwjqRTt4', '302000', '2026-12-25T12:00:00.000Z'],
      ['aAbSWX4KpUI', '330000', '2026-12-24T12:00:00.000Z'],
      ['yFeEP5P1pE8', undefined, '2026-12-24T12:00:00.000Z'],
    ])
    expect(videos[0]).toMatchObject({ title: 'What is a "Short Stack" Rocket?', thumbnail: 'https://i.ytimg.com/vi/dQ9NDe3BaEk/hqdefault.jpg' })
  })

  it('takes the Shorts and the streams from the list of every kind then, each as what it is', async () => {
    const asked: unknown[] = []
    const source = sourceWith(feedsDown, async (_, args) => {
      asked.push(args)
      return asked.length > 1 ? shortsList : uploadsList()
    })
    const videos = await source.channelUploads(CHANNEL, false, true)
    expect(asked).toEqual([{ browseId: 'VLUU9-y-6csu5WGm29I7JiwpnA', parse: true }, { browseId: 'VLUUSH9-y-6csu5WGm29I7JiwpnA' }])
    expect(videos.map(({ id, isShort }) => [id, isShort])).toEqual([
      ['-7rurBIgjgw', undefined],
      ['PhI1EBqEcmc', undefined],
      ['0ZozwjqRTt4', undefined],
      ['aAbSWX4KpUI', true],
    ])
    expect(videos[3]?.thumbnail).toBe('https://i.ytimg.com/vi_webp/aAbSWX4KpUI/hq720.webp')
  })

  it.each([
    ['returns an error', feedsDown],
    ['does not respond', async () => { throw new TypeError('Failed to fetch') }],
  ] as const)('dates the Shorts of a channel that has nothing else when its feed %s', async (_, fetch) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.UTC(2026, 11, 26, 12, 0, 0))
    const asked: unknown[] = []
    const source = sourceWith(fetch, async (endpoint, args) => {
      asked.push(args)
      if (endpoint.startsWith('/next?')) return madeList
      const { browseId } = args as { browseId: string }
      return browseId === 'VLTLGGmade' ? uploadsList() : browseId.startsWith('VLUUSH') ? shortsList : Parser.parseResponse({} as never)
    })
    const videos = await source.channelUploads(CHANNEL, false, true)
    expect(asked.slice(2)).toEqual([{ videoId: 'aAbSWX4KpUI', params: expect.any(String) }, { browseId: 'VLTLGGmade', parse: true }])
    expect(videos.map(({ id, isShort, publishedAt }) => [id, isShort, publishedAt])).toEqual([['aAbSWX4KpUI', true, '2026-12-24T12:00:00.000Z']])
  })

  it('has no more of a list than of a feed', async () => {
    const source = sourceWith(feedsDown, async () => uploadsList(5))
    await expect(source.channelUploads(CHANNEL)).resolves.toHaveLength(15)
  })

  it('knows a channel that has no such videos from a list that cannot be read', async () => {
    const answers = [
      Parser.parseResponse({ alerts: [{ alertRenderer: { type: 'ERROR', text: { runs: [{ text: 'The playlist does not exist.' }] } } }] } as never),
      Parser.parseResponse({} as never),
    ]
    const source = sourceWith(feedsDown, async () => answers.shift() ?? Promise.reject(new Error('browse failed')))
    await expect(source.channelUploads(CHANNEL)).resolves.toEqual([])
    await expect(source.channelUploads(CHANNEL)).rejects.toThrow('no list')
    await expect(source.channelUploads(CHANNEL)).rejects.toThrow('browse failed')
  })

  it('refuses an id that is not a channel id before any request', async () => {
    const urls: string[] = []
    const source = sourceWith(async (url) => {
      urls.push(url)
      return new Response(feed)
    })
    await expect(source.channelUploads('@Computerphile')).rejects.toThrow('not a channel id')
    expect(urls).toEqual([])
  })

  it('spaces the feeds of one source 100 ms apart, those of every kind among them', async () => {
    vi.useFakeTimers()
    const begin = Date.now()
    const starts: number[] = []
    const source = sourceWith(async () => {
      starts.push(Date.now() - begin)
      return new Response(feed)
    })
    const reads = Promise.all([false, true, false, true].map(everyKind => source.channelUploads(CHANNEL, false, everyKind)))
    await vi.runAllTimersAsync()
    await reads
    expect(starts).toEqual([0, 100, 200, 300])
  })

  it('spaces the lists of failed feeds 100 ms apart from every other request', async () => {
    vi.useFakeTimers()
    const begin = Date.now()
    const starts: [string, number][] = []
    const source = sourceWith(
      async () => {
        starts.push(['feed', Date.now() - begin])
        return new Response(notFound, { status: 404 })
      },
      async (_, args) => {
        starts.push([(args as { browseId: string }).browseId.slice(0, 6), Date.now() - begin])
        return { ...shortsList, ...uploadsList() }
      },
    )
    const reads = Promise.all([false, true].map(everyKind => source.channelUploads(CHANNEL, false, everyKind)))
    await vi.runAllTimersAsync()
    await reads
    expect(starts).toEqual([['feed', 0], ['feed', 100], ['VLUULF', 200], ['VLUU9-', 300], ['VLUUSH', 400]])
  })
})
