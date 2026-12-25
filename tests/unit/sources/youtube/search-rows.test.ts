import { describe, expect, it } from 'vite-plus/test'

// via the package surface: `exports` does not publish dist/, so a deep import does not resolve
import { Parser, YT } from 'youtubei.js'

import { createYoutubeSource } from '../../../../src/sources/youtube'
import rows from '../../fixtures/search-rows.json'

/* search-rows.json holds single rows of signed-out searches, captured on 2026-12-25 and stripped of tracking. */

const search = async (...names: (keyof typeof rows)[]) => {
  const answer = {
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: names.map(name => rows[name]) } }] } },
      },
    },
  }
  const source = createYoutubeSource({
    fetch: globalThis.fetch,
    createClient: async () => ({
      search: async () => new YT.Search(undefined as never, Parser.parseResponse(answer as never), true),
    }) as never,
  })
  return (await source.search('rows')).results
}

describe('the rows of a search', () => {
  it('lists a course and a podcast as playlists, with their own count and name for the page', async () => {
    expect(await search('course', 'podcast')).toEqual([
      {
        kind: 'playlist',
        id: 'PLE7DDD91010BC51F8',
        title: 'MIT 18.06 Linear Algebra, Spring 2005',
        thumbnail: expect.stringContaining('/7UJ4CFRGd-U/'),
        videoCountText: '36 lessons',
        channel: { id: 'UCEBb1b_L6zDS3xTUrIALZOw', name: 'MIT OpenCourseWare', isVerified: true },
        pageLabel: 'View full course',
      },
      {
        kind: 'playlist',
        id: 'PLrAXtmErZgOdP_8GztsuKi9nrraNbKKp4',
        title: 'Lex Fridman Podcast',
        thumbnail: expect.stringContaining('/Ghu6Od2nCuA/'),
        videoCountText: '452 episodes',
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
})
