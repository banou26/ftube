import { describe, expect, it } from 'vite-plus/test'

import { Parser } from 'youtubei.js/web'

import { createYoutubeSource } from '../../../../src/sources/youtube'
import { normalizeRawCommunityPost } from '../../../../src/sources/youtube/community'
import search from '../../fixtures/search-collaboration.json'

/* What posts hold, as youtube.com sent it signed out on 2026-12-25: a quiz (UgkxU1OUYuRply6iQeiKBTYmjKXfXqFdcGHa), a
   playlist (UgkxfcOOhlmFIvxIFyxTxk9e2E85h0HQbpSl) and a video that was made private (UgkxZQewsqDC2geuOCPTvCnpHrwsk3VR7rs8),
   cut to what is read. A video of two channels has the same videoRenderer there as in a search, whose Collaborators dialog
   search-collaboration.json has whole. */

const QUIZ = {
  quizRenderer: {
    choices: [
      { text: { runs: [{ text: 'Hydrogen' }] }, explanation: { runs: [{ text: 'Helium is so light' }] }, isCorrect: false },
      { text: { runs: [{ text: 'Helium' }] }, explanation: { runs: [{ text: 'Helium is so light' }] }, isCorrect: true },
    ],
    totalVotes: { simpleText: '107K answered' },
  },
}
const PRIVATE = {
  videoRenderer: {
    thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/img/no_thumbnail.jpg' }] },
    title: { simpleText: 'This video isn\'t publicly available' },
  },
}
const PLAYLIST = {
  playlistRenderer: {
    playlistId: 'PLUFqSoVs7Hmg',
    title: { simpleText: 'All things "Odyssey"' },
    thumbnails: [
      { thumbnails: [{ url: 'https://i.ytimg.com/vi/8Z9FQxcCAZ0/hqdefault.jpg', width: 480, height: 270 }] },
      { thumbnails: [{ url: 'https://i.ytimg.com/vi/_ZmTQIFA9fY/default.jpg', width: 43, height: 20 }] },
    ],
    thumbnailText: { runs: [{ text: '8', bold: true }, { text: ' videos' }] },
    longBylineText: { runs: [
      { text: 'TED-Ed', navigationEndpoint: { browseEndpoint: { browseId: 'UCsooa4yRKGN_zEE8iknghZA' } } },
      { text: ' · ' },
      { text: 'Playlist', navigationEndpoint: { browseEndpoint: { browseId: 'UCsooa4yRKGN_zEE8iknghZA' } } },
    ] },
    videos: [],
  },
}
const TWO_CHANNELS = search.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.contents[0]!.itemSectionRenderer.contents
  .find(({ videoRenderer }) => videoRenderer.videoId === 'e3fz3dqhN44')

const post = (backstageAttachment: unknown) => ({
  backstagePostRenderer: {
    postId: 'UgkxPost',
    authorText: { runs: [{ text: 'Veritasium', navigationEndpoint: { browseEndpoint: { browseId: 'UCHnyfMqiRRG1u-2MsSQLbXA' } } }] },
    contentText: { runs: [{ text: 'Which one?' }] },
    backstageAttachment,
  },
})

const onItsPage = async (attachment: unknown) => {
  const contents = [{ backstagePostThreadRenderer: { post: post(attachment) } }]
  const answer = {
    contents: { twoColumnBrowseResultsRenderer: { tabs: [{
      tabRenderer: { selected: true, content: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents } }] } } },
    }] } },
  }
  const source = createYoutubeSource({
    fetch: globalThis.fetch,
    createClient: async () => ({
      resolveURL: async () => ({ payload: { browseId: 'FEpost_detail' } }),
      actions: { execute: async () => Parser.parseResponse(answer as never) },
    }) as never,
  })
  return source.post('UgkxPost')
}

const inACommunity = async (attachment: unknown) => normalizeRawCommunityPost(post(attachment))?.post

for (const [where, read] of [['on its page', onItsPage], ['in a community', inACommunity]] as const) {
  describe(`what a post ${where} holds`, () => {
    it('is a quiz\'s choices and how many answered it, and not which one is right', async () => {
      expect((await read(QUIZ))?.poll).toEqual({
        totalVotesText: '107K answered',
        choices: [{ text: 'Hydrogen' }, { text: 'Helium' }],
      })
    })

    it('is a video with everyone who made it', async () => {
      expect((await read(TWO_CHANNELS))?.attachedVideo).toMatchObject({
        id: 'e3fz3dqhN44',
        channel: { name: 'Cleo Abram' },
        byline: [{ text: 'Cleo Abram' }, { text: 'and Marques Brownlee' }],
      })
    })

    it('is a playlist, whose maker keeps the name of the channel', async () => {
      const read_ = await read(PLAYLIST)
      expect(read_?.attachedPlaylist).toMatchObject({
        id: 'PLUFqSoVs7Hmg',
        title: 'All things "Odyssey"',
        thumbnail: 'https://i.ytimg.com/vi/8Z9FQxcCAZ0/hqdefault.jpg',
        videoCountText: '8 videos',
        channel: { id: 'UCsooa4yRKGN_zEE8iknghZA', name: 'TED-Ed' },
      })
      expect(read_?.attachedVideo).toBeUndefined()
      expect(read_?.attachedImage).toBeUndefined()
    })

    it('is YouTube\'s line where the video was made private, and no picture', async () => {
      const read_ = await read(PRIVATE)
      expect(read_?.unavailableVideoText).toBe('This video isn\'t publicly available')
      expect(read_?.attachedVideo).toBeUndefined()
      expect(read_?.attachedImage).toBeUndefined()
      expect((await read(TWO_CHANNELS))?.unavailableVideoText).toBeUndefined()
    })
  })
}
