import { describe, expect, it } from 'vite-plus/test'

import { Parser } from 'youtubei.js'

import { normalizeWatchMeta } from '../../../../src/sources/youtube/normalize'
import fixture from '../../fixtures/description-details.json'

/* description-details.json holds sections of the expanded description in youtube.com's signed-out /next answers of 2026-12-25,
   cut to what is read of them, with a made-up person: the big card of an album or a podcast, the people and games in the
   video, its course, and the rows of its details. */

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

describe('the boxes beside Music, and the rows of the details', () => {
  it('reads the podcast and the people mentioned, and does not repeat the podcast in a row', () => {
    const meta = metaOf('cdiD-9MMpb0')
    expect(meta?.shelves).toEqual([
      {
        title: 'Podcast',
        cards: [{
          title: 'Lex Fridman Podcast',
          subtitle: '452 episodes',
          thumbnail: expect.stringContaining('/PLrAXtmErZgOdP_8GztsuKi9nrraNbKKp4/studio_square_thumbnail.jpg?sqp=CI6dudkG-oaymwEICOADEOAD'),
          url: '/playlist?list=PLrAXtmErZgOdP_8GztsuKi9nrraNbKKp4',
        }],
      },
      {
        title: 'People mentioned',
        subtitle: '1 person',
        cards: [{
          title: 'Ada Example',
          subtitle: 'Researcher (born 1986)',
          thumbnail: 'https://www.gstatic.com/youtube/img/watch/yt_person_channel_v2.png',
        }],
      },
    ])
    expect(meta?.details).toEqual([])
  })

  it('reads the games in a video, each with the channel it opens', () => {
    const meta = metaOf('HtVdAasjOgU')
    expect(meta?.shelves?.map(shelf => [shelf.title, shelf.cards.map(card => [card.title, card.subtitle, card.url])])).toEqual([
      ['Games', [['The Witcher 3: Wild Hunt', '2015', '/channel/UC7wBpgWYqCZZ2bih_K5yOxA']]],
    ])
    expect(meta?.details).toEqual([])
  })

  it('reads the course of a video with the number of its lessons', () => {
    expect(metaOf('aircAruvnKk')?.shelves).toEqual([{
      title: 'Explore this course',
      cards: [{
        title: 'Neural networks',
        subtitle: '3Blue1Brown',
        thumbnail: 'https://i.ytimg.com/vi/aircAruvnKk/hqdefault.jpg',
        duration: '10 lessons',
        url: '/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi',
      }],
    }])
  })

  it('reads the album of an official song, and its name, artist and provider as rows', () => {
    const meta = metaOf('RBaSiVjtKR4')
    expect(meta?.shelves?.map(shelf => [shelf.title, shelf.cards[0]?.title, shelf.cards[0]?.subtitle])).toEqual([['Album', 'ARIRANG', 'BTS']])
    expect(meta?.details).toEqual([
      { label: 'Song', runs: [{ text: 'Body to Body' }] },
      { label: 'Artist', runs: [{ text: 'BTS', url: '/channel/UCLkAepWjdylmXSltofFvsYQ' }] },
      { label: 'Provider', runs: [{ text: 'BIGHIT MUSIC' }] },
    ])
  })

  it('leaves the album of a lone song to Music, and what a row\'s sheet says to its own section', () => {
    expect(metaOf('dQw4w9WgXcQ')).toMatchObject({ shelves: [], details: [] })
    expect(metaOf('3kvqX54GLAc')).toMatchObject({ shelves: [], details: [] })
  })
})
