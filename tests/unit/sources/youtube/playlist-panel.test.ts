import { describe, expect, it } from 'vite-plus/test'

import { Parser } from 'youtubei.js/web'

import { createYoutubeSource } from '../../../../src/sources/youtube'
import search from '../../fixtures/search-collaboration.json'

/* The list beside the player of /watch?v=j8pR1tyoRFc&list=PLFpGk3uRTlkc as youtube.com sent it signed out on 2026-12-25,
   cut to what a row shows. A video of several channels names them there as in a search, whose Collaborators dialog
   search-collaboration.json has whole. */

const row = (videoId: string, title: string, longBylineText: unknown, more: object) => ({
  playlistPanelVideoRenderer: { videoId, title: { simpleText: title }, longBylineText, shortBylineText: longBylineText, ...more },
})
const status = (style: string, text: string) =>
  ({ thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { style, text: { simpleText: text } } }] })

const SWIFT = { runs: [{ text: 'Taylor Swift', navigationEndpoint: { browseEndpoint: { browseId: 'UCqECaJ8Gagnn7YCbPEzWH6g' } } }] }
const TWO_CHANNELS = search.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.contents[0]!.itemSectionRenderer.contents
  .find(({ videoRenderer }) => videoRenderer.videoId === 'e3fz3dqhN44')!.videoRenderer.ownerText

const answer = (more: object = {}) => ({
  contents: {
    twoColumnWatchNextResults: {
      results: { results: { contents: [] } },
      secondaryResults: { secondaryResults: { results: [] } },
      playlist: {
        playlist: {
          playlistId: 'PLFpGk3uRTlkc',
          title: 'The Life of a Showgirl',
          currentIndex: 0,
          contents: [
            row('j8pR1tyoRFc', 'Opalite', SWIFT, { lengthText: { simpleText: '8:19' }, ...status('DEFAULT', '8:19') }),
            row('e3fz3dqhN44', 'Quantum Computers', TWO_CHANNELS, { lengthText: { simpleText: '17:36' }, ...status('DEFAULT', '17:36') }),
            row('c0Y4PqvDvqc', 'The Encore STATION', SWIFT, status('LIVE', 'STATION')),
          ],
          ...more,
        },
      },
    },
  },
})

const listOf = async (more?: object) => {
  const source = createYoutubeSource({
    fetch: globalThis.fetch,
    createClient: async () => ({ actions: { execute: async () => Parser.parseResponse(answer(more) as never) } }) as never,
  })
  return (await source.watch('j8pR1tyoRFc', 'PLFpGk3uRTlkc'))?.playlist
}
const items = async () => (await listOf())?.items

describe('the list beside the player', () => {
  it('has the channel of each video, and every one of several', async () => {
    expect(await items()).toMatchObject([
      { id: 'j8pR1tyoRFc', durationSeconds: 499, channel: { id: 'UCqECaJ8Gagnn7YCbPEzWH6g', name: 'Taylor Swift' } },
      { id: 'e3fz3dqhN44', channel: { name: 'Cleo Abram' }, byline: [{ text: 'Cleo Abram' }, { text: 'and Marques Brownlee' }] },
      { id: 'c0Y4PqvDvqc', channel: { name: 'Taylor Swift' } },
    ])
  })

  it('marks the live one, which has no length', async () => {
    expect((await items())?.map(({ isLive, durationSeconds }) => ({ isLive, durationSeconds }))).toEqual([
      { isLive: undefined, durationSeconds: 499 },
      { isLive: undefined, durationSeconds: 1056 },
      { isLive: true, durationSeconds: undefined },
    ])
  })

  // ?v=cdiD-9MMpb0&list=PLrAXtmErZgOdP_8GztsuKi9nrraNbKKp4 at its 251st video on 2026-12-26: rows 51 to 450, cut to three
  it('knows where in a long playlist its rows start', async () => {
    expect(await listOf({
      currentIndex: 250,
      localCurrentIndex: 1,
      totalVideos: 452,
      contents: [
        row('rowvid00250', 'The one before', SWIFT, { selected: false }),
        row('rowvid00251', 'The one that plays', SWIFT, { selected: true }),
        row('rowvid00252', 'The one after', SWIFT, { selected: false }),
      ],
    })).toMatchObject({ currentIndex: 1, offset: 249, total: 452, items: [{ id: 'rowvid00250' }, { id: 'rowvid00251' }, { id: 'rowvid00252' }] })
  })
})
