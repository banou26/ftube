import { describe, expect, it } from 'vite-plus/test'

// via the package surface: `exports` does not publish dist/, so a deep import does not resolve
import { Parser, YT } from 'youtubei.js'

import { createYoutubeSource } from '../../../../src/sources/youtube'
import rows from '../../fixtures/search-rows.json'

/* search-rows.json holds single rows of signed-out searches, captured on 2026-12-25 and stripped of tracking. */

type Row = keyof typeof rows

const page = async (names: Row[], card?: Row) => {
  const answer = {
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: names.map(name => rows[name]) } }] } },
        secondaryContents: card && { secondarySearchContainerRenderer: { contents: [rows[card]] } },
      },
    },
  }
  const source = createYoutubeSource({
    fetch: globalThis.fetch,
    createClient: async () => ({
      search: async () => new YT.Search(undefined as never, Parser.parseResponse(answer as never), true),
    }) as never,
  })
  return source.search('rows')
}

const search = async (...names: Row[]) => (await page(names)).results

describe('the rows of a search', () => {
  it('names a film\'s maker without a page, its kind and year, and what it costs', async () => {
    expect(await search('film')).toMatchObject([{
      kind: 'video',
      id: 'uaSYEUugnzE',
      title: 'Interstellar',
      publishedText: 'Science fiction • 2014',
      byline: [{ text: 'YouTube Movies & TV', isVerified: true }],
      badges: ['Watch with Paramount Plus', 'Buy or rent', 'PG-13', '4K', 'CC'],
      verticalPoster: true,
    }])
  })

  it('names the one chapter that fits the search, whose place is no sign that the video was watched', async () => {
    const [row] = await search('matching')
    expect(row).toMatchObject({
      matchingChapter: { title: 'Blender GOATS', startSeconds: 34, thumbnail: expect.stringContaining('/hqdefault_34933.jpg') },
      chapters: [{ title: 'Intro' }, { title: 'Important context' }, { title: 'Blender GOATS' }],
      progressPercent: undefined,
    })
  })

  it('says nothing where YouTube has no views or no words about a video', async () => {
    const [premiere, undescribed] = await search('premiere', 'undescribed')
    expect(premiere).toMatchObject({ kind: 'shelf', videos: [{ title: 'A premiere', viewCount: undefined }] })
    expect(undescribed).toMatchObject({ viewCount: '49K', publishedText: '14h ago', description: undefined })
  })

  it('lists a course and a podcast as playlists, with their own count and name for the page', async () => {
    expect(await search('course', 'podcast')).toEqual([
      {
        kind: 'playlist',
        id: 'PLE7DDD91010BC51F8',
        title: 'MIT 18.06 Linear Algebra, Spring 2005',
        thumbnail: expect.stringContaining('/7UJ4CFRGd-U/'),
        videoCountText: '36 lessons',
        maker: 'MIT OpenCourseWare',
        channel: { id: 'UCEBb1b_L6zDS3xTUrIALZOw', name: 'MIT OpenCourseWare', isVerified: true },
        pageLabel: 'View full course',
      },
      {
        kind: 'playlist',
        id: 'PLrAXtmErZgOdP_8GztsuKi9nrraNbKKp4',
        title: 'Lex Fridman Podcast',
        thumbnail: expect.stringContaining('/Ghu6Od2nCuA/'),
        videoCountText: '452 episodes',
        updatedText: 'Updated 4 days ago',
        maker: 'Lex Fridman',
        channel: { id: 'UCSHZKyawb77ixDdsGog4iWA', name: 'Lex Fridman', isVerified: true },
        pageLabel: 'View full podcast',
      },
    ])
  })

  it('gives a mix, which has no page, its first video and who is in it', async () => {
    expect(await search('mix')).toEqual([{
      kind: 'playlist',
      id: 'RDfJ9rUzIMcZQ',
      title: 'Mix - Queen – Bohemian Rhapsody (Official Video Remastered)',
      thumbnail: expect.stringContaining('/fJ9rUzIMcZQ/'),
      videoCountText: 'Mix',
      mixVideoId: 'fJ9rUzIMcZQ',
      mixNames: 'Queen, Kiss, a-ha, and more',
    }])
    // its press plays a first video too, and it has a page
    expect(await search('course')).toMatchObject([{ mixVideoId: undefined }])
  })

  it('says how many follow a channel without a handle', async () => {
    expect(await search('unhandled')).toMatchObject([{ kind: 'channel', name: 'YouTube Movies', handle: undefined, subscriberCountText: '201M subscribers' }])
  })

  it('names the several channels that made a video on a card', async () => {
    expect((await page([], 'people')).topic).toMatchObject({
      hero: { id: 'TAa8aV8iOHM', subtitle: 'UR · Cristiano • 517K • 1d ago' },
      videos: [
        { id: 'TAa8aV8iOHM', channel: { name: 'UR · Cristiano' }, byline: undefined, subtitle: '517K • 1d ago' },
        { channel: undefined, byline: 'UR · Cristiano and 2 more', subtitle: '1.7M • Streamed 2mo ago' },
      ],
    })
  })

  it('opens an album\'s card on the album, with its cover, the button on it and its songs', async () => {
    expect((await page([], 'album')).topic).toEqual({
      title: 'Random Access Memories',
      subtitle: 'Album • Daft Punk',
      playlistId: 'OLAK5uy_neuzTO2KMn_6ilgyHagsib6AXTq8Wv13o',
      cover: expect.stringMatching(/^https:\/\/i9\.ytimg\.com\/s_p\/OLAK5uy_/),
      playLabel: 'Play album',
      videos: [
        { id: 'v9j_blPbiUk', title: 'Give Life Back to Music (Drumless Edition)', durationSeconds: 276, subtitle: 'Daft Punk' },
        { id: 'SSM4fCuCeAk', title: 'The Game of Love (Drumless Edition)', durationSeconds: 324, subtitle: 'Daft Punk' },
      ],
    })
  })

  it('asks for videos under four minutes in the code that youtube.com had for them', async () => {
    const asked: unknown[] = []
    const source = createYoutubeSource({
      fetch: globalThis.fetch,
      createClient: async () => ({
        actions: { execute: async (path: string, args: { params?: string }) => (asked.push([path, args.params]), {}) },
      }) as never,
    })
    await source.search('guitar lesson', { duration: 'UNDER_FOUR_MINS' })
    expect(asked).toEqual([['/search', 'EgIYAQ==']])
  })
})
