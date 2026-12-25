import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { Parser } from 'youtubei.js'

import { createYoutubeSource } from '../../../../src/sources/youtube'

const VIDEO = 'N0B65trufk0'

const still = (millis: number) => ({ thumbnails: [{ url: `https://i.ytimg.com/vi/${VIDEO}/hqdefault_${millis}.jpg`, width: 336, height: 188 }] })

const linked = (text: string, url: string, endpoint: object) => (content: string) =>
  ({ startIndex: content.indexOf(text), length: text.length, onTap: { innertubeCommand: { commandMetadata: { webCommandMetadata: { url } }, ...endpoint } } })

/* The page of that video as /next gave it on 2026-12-26 to a Japanese and to an English browser, both cut down to what
   its creator wrote: a title, and a description of two chapters and a link. */
const pageOf = (title: string, content: string, chapters: string[]) => ({
  contents: { twoColumnWatchNextResults: { results: { results: { contents: [
    { videoPrimaryInfoRenderer: { title: { runs: [{ text: title }] } } },
    { videoSecondaryInfoRenderer: { attributedDescription: {
      content,
      commandRuns: [
        linked('0:00', `/watch?v=${VIDEO}`, { watchEndpoint: { videoId: VIDEO, continuePlayback: true } }),
        linked('5:23', `/watch?v=${VIDEO}&t=323s`, { watchEndpoint: { videoId: VIDEO, continuePlayback: true, startTimeSeconds: 323 } }),
        linked('#', '/hashtag/x', { browseEndpoint: { browseId: 'FEhashtag', params: '6gUKCgbmlpnnkIYYAQ%3D%3D' } }),
      ].map(run => run(content)),
    } } },
  ] } } } },
  playerOverlays: { playerOverlayRenderer: { decoratedPlayerBarRenderer: { decoratedPlayerBarRenderer: { playerBar: { multiMarkersPlayerBarRenderer: {
    markersMap: [{ key: 'DESCRIPTION_CHAPTERS', value: { chapters: chapters.map((text, index) =>
      ({ chapterRenderer: { title: { simpleText: text }, timeRangeStartMillis: index * 323_000, thumbnail: still(index) } })) } }],
  } } } } } },
})

const JAPANESE = pageOf('毎日作れる簡単で美味しいチキンレシピ！', '0:00 レシピ #1 ✅\n5:23 レシピ #2 ✅', ['レシピ #1', 'レシピ #2'])
const ENGLISH = pageOf('Easy and delicious chicken recipes', '0:00 Recipe #1 ✅\n5:23 Recipe #2 ✅', ['Recipe #1', 'Recipe #2'])

/** The rows of the list that /next makes of its `params`, without the videos that nobody can watch. */
const listOf = (titles: Record<string, string>) => ({ contents: { twoColumnWatchNextResults: { playlist: { playlist: {
  contents: Object.entries(titles).map(([videoId, simpleText]) => ({ playlistPanelVideoRenderer: { title: { simpleText }, videoId } })),
} } } } })

type Asked = { url: URL, body: { context: { client: Record<string, unknown> }, videoId: string, params?: string } }

const sourceWith = (answer: (asked: Asked) => unknown) => {
  const asked: Asked[] = []
  const anonymousFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const one = { url: new URL(input as string), body: JSON.parse(init?.body as string) as Asked['body'] }
    asked.push(one)
    const given = await answer(one)
    return given ? Response.json(given) : new Response('{}', { status: 400 })
  }
  const source = createYoutubeSource({
    fetch: () => { throw new Error('asked as the person who is signed in') },
    anonymousFetch: anonymousFetch as typeof fetch,
    createClient: async () => ({ actions: { execute: async () => Parser.parseResponse(ENGLISH as never) } }) as never,
  })
  return { source, asked }
}

const idsOf = ({ body }: Asked) => atob(body.params!).match(/[\w-]{11}/g)

beforeEach(() => { vi.stubGlobal('navigator', { language: 'de-AT', languages: ['de-AT', 'en'] }) })
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the titles of videos in the language of the browser', () => {
  it('come out of the list that youtube.com makes of them, by their ids', async () => {
    const { source, asked } = sourceWith(() => listOf({ '0e3GPea1Tyg': '456.000$ Squid Game Im Echten Leben!', [VIDEO]: 'Hähnchen' }))
    // the second is private, and so not in the list
    expect(await source.videoTitles(['0e3GPea1Tyg', '9LvdPuDhewY', VIDEO])).toEqual([
      { id: '0e3GPea1Tyg', title: '456.000$ Squid Game Im Echten Leben!' },
      { id: VIDEO, title: 'Hähnchen' },
    ])
    expect(asked).toHaveLength(1)
    expect(asked[0]!.url.pathname).toBe('/youtubei/v1/next')
    expect(asked[0]!.url.searchParams.get('$fields')).toContain('playlistPanelVideoRenderer(videoId,title/simpleText)')
    // the params of /watch_videos?video_ids= for those three, as resolve_url gave them
    expect(asked[0]!.body.params).toBe('KgswZTNHUGVhMVR5ZyoLOUx2ZFB1RGhld1kqC04wQjY1dHJ1Zmsw')
  })

  it('are asked for by the code of the browser alone, which YouTube understands with any region', async () => {
    const { source, asked } = sourceWith(() => listOf({}))
    await source.videoTitles([VIDEO])
    expect(asked[0]!.body.context.client).toMatchObject({ clientName: 'WEB', acceptLanguage: 'de-AT' })
    expect(asked[0]!.body.context.client).not.toHaveProperty('hl')
  })

  it('come in steps of 200, as many as YouTube answers with', async () => {
    const ids = Array.from({ length: 450 }, (_, index) => `video-${String(index).padStart(5, '0')}`)
    const { source, asked } = sourceWith(one => listOf(Object.fromEntries(idsOf(one)!.map(id => [id, `Titel ${id}`]))))
    expect((await source.videoTitles(ids)).map(({ id }) => id)).toEqual(ids)
    expect(asked.map(one => idsOf(one)!.length)).toEqual([200, 200, 50])
  })

  it('fail when YouTube refuses them', async () => {
    await expect(sourceWith(() => undefined).source.videoTitles([VIDEO])).rejects.toThrow('HTTP 400')
  })
})

describe("a video's page", () => {
  const read = (page: Awaited<ReturnType<ReturnType<typeof createYoutubeSource>['watch']>>) => ({
    title: page?.title, description: page?.description?.split('\n'), chapters: page?.chapters?.map(({ title }) => title),
  })
  const inEnglish = { title: 'Easy and delicious chicken recipes', description: ['0:00 Recipe #1 ✅', '5:23 Recipe #2 ✅'], chapters: ['Recipe #1', 'Recipe #2'] }

  it('has the title, the description and the chapters of the browser\'s language, with links that lead where they did', async () => {
    const { source, asked } = sourceWith(() => JAPANESE)
    const page = await source.watch(VIDEO)
    expect(read(page)).toEqual({ title: '毎日作れる簡単で美味しいチキンレシピ！', description: ['0:00 レシピ #1 ✅', '5:23 レシピ #2 ✅'], chapters: ['レシピ #1', 'レシピ #2'] })
    expect(page?.descriptionRuns).toEqual([
      { text: '0:00', videoId: VIDEO, startSeconds: undefined },
      { text: ' レシピ ' },
      expect.objectContaining({ text: '#', browseId: 'FEhashtag' }),
      { text: '1 ✅\n' },
      { text: '5:23', videoId: VIDEO, startSeconds: 323 },
      { text: ' レシピ #2 ✅' },
    ])
    expect(asked).toHaveLength(1)
    expect(asked[0]!.body).toMatchObject({ videoId: VIDEO, context: { client: { acceptLanguage: 'de-AT' } } })
  })

  it('is asked for once by a browser in English', async () => {
    vi.stubGlobal('navigator', { language: 'en-GB', languages: ['en-GB', 'fr'] })
    const { source, asked } = sourceWith(() => JAPANESE)
    expect(read(await source.watch(VIDEO))).toEqual(inEnglish)
    expect(asked).toEqual([])
  })

  it('keeps from the English one what the other one lacks', async () => {
    const [primary] = JAPANESE.contents.twoColumnWatchNextResults.results.results.contents
    const { source } = sourceWith(() => ({ contents: { twoColumnWatchNextResults: { results: { results: { contents: [primary] } } } } }))
    expect(read(await source.watch(VIDEO))).toEqual({ ...inEnglish, title: '毎日作れる簡単で美味しいチキンレシピ！' })
  })

  it('stays in English when the other one fails, has no title, or takes too long', async () => {
    expect(read(await sourceWith(() => undefined).source.watch(VIDEO))).toEqual(inEnglish)
    expect(read(await sourceWith(() => ({ contents: { twoColumnWatchNextResults: {} } })).source.watch(VIDEO))).toEqual(inEnglish)
    vi.useFakeTimers()
    const page = sourceWith(() => new Promise(() => {})).source.watch(VIDEO)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(read(await page)).toEqual(inEnglish)
  })
})
