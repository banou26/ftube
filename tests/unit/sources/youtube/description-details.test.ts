import { describe, expect, it } from 'vite-plus/test'

import { Parser } from 'youtubei.js'

import { normalizeWatchMeta } from '../../../../src/sources/youtube/normalize'
import fixture from '../../fixtures/description-details.json'

/* description-details.json holds sections of the expanded description in youtube.com's signed-out /next answers of 2026-12-25,
   cut to what is read of them: the big card of an album, a podcast or a game, and the rows of the video's details. */

const metaOf = (id: keyof typeof fixture) => normalizeWatchMeta({
  ...Parser.parseResponse({
    engagementPanels: [{ engagementPanelSectionListRenderer: { content: { structuredDescriptionContentRenderer: { items: fixture[id] } } } }],
  } as never),
  contents_memo: new Map(),
}, id)

describe('the expanded description\'s Music section, of one song', () => {
  it('reads the song off the sheet that the details\' Music row opens, and its album off the big card', () => {
    expect(metaOf('dQw4w9WgXcQ')?.music).toEqual({
      countText: '1 song',
      songs: [{
        title: 'Never Gonna Give You Up (7" Mix)',
        artist: 'Rick Astley',
        album: 'Whenever You Need Somebody',
        thumbnail: 'https://yt3.googleusercontent.com/eC9DfRcYSk4FE-fvDCJSu_4xsKdVMKxwmFTYFZwP8OqB7R4TKxAjKoR-Kp1lXeRi2WddPFYulSte4eW-',
        videoId: 'lYBUbBu4W08',
      }],
    })
  })
})

describe('how a video was made', () => {
  it('reads YouTube\'s words off the sheet that the details\' row opens', () => {
    expect(metaOf('3kvqX54GLAc')?.howThisWasMade).toEqual({
      title: 'How this was made',
      header: 'Made with AI',
      body: 'Sounds or visuals were altered or fully generated. Learn more',
      bodyRuns: [
        { text: 'Sounds or visuals were altered or fully generated. ' },
        { text: 'Learn more', url: 'https://support.google.com/youtube/answer/15447836?hl=en' },
      ],
    })
    expect(metaOf('dQw4w9WgXcQ')?.howThisWasMade).toBeUndefined()
  })
})
