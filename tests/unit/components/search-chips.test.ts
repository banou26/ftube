import { describe, expect, it } from 'vite-plus/test'

import { chipSearch, chipSelected, SEARCH_CHIPS } from '../../../src/components/search-chips'

const chip = (id: string) => SEARCH_CHIPS.find(candidate => candidate.id === id)!
const selected = (search: string) => {
  const params = new URLSearchParams(search)
  return SEARCH_CHIPS.filter(entry => chipSelected(params, entry)).map(entry => entry.id)
}

describe('search chips', () => {
  it('starts with All, Videos and Shorts and keeps the watch choices adjacent', () => {
    expect(SEARCH_CHIPS.map(candidate => candidate.label)).toEqual(['All', 'Videos', 'Shorts', 'Unwatched', 'Watched', 'Recently uploaded', 'Live'])
  })

  it('maps each shortcut to its readable URL', () => {
    const base = new URLSearchParams('search_query=lofi')
    expect(chipSearch(base, chip('shorts'))).toBe('search_query=lofi&type=SHORTS')
    expect(chipSearch(base, chip('unwatched'))).toBe('search_query=lofi&unwatched=1')
    expect(chipSearch(base, chip('watched'))).toBe('search_query=lofi&watched=1')
    expect(chipSearch(base, chip('videos'))).toBe('search_query=lofi&type=VIDEO')
    expect(chipSearch(base, chip('recent'))).toBe('search_query=lofi&upload_date=WEEK')
    expect(chipSearch(base, chip('live'))).toBe('search_query=lofi&features=LIVE')
  })

  it('combines unrelated groups, swaps conflicting watch choices and clears only the shortcuts', () => {
    const base = 'search_query=lofi&duration=OVER_TWENTY_MINS&sort=POPULARITY&features=HD&upload_date=MONTH'
    const videos = chipSearch(new URLSearchParams(base), chip('videos'))
    const live = chipSearch(new URLSearchParams(videos), chip('live'))
    const watched = chipSearch(new URLSearchParams(live), chip('watched'))
    expect(selected(watched)).toEqual(['videos', 'watched', 'live'])
    const unseen = chipSearch(new URLSearchParams(watched), chip('unwatched'))
    expect(selected(unseen)).toEqual(['videos', 'unwatched', 'live'])
    expect(new URLSearchParams(unseen).get('features')).toBe('HD,LIVE')
    expect(chipSearch(new URLSearchParams(unseen), chip('all'))).toBe(base)
  })

  it('keeps All for an unfiltered query or a duration alone', () => {
    expect(selected('search_query=lofi')).toEqual(['all'])
    expect(selected('search_query=lofi&duration=OVER_TWENTY_MINS')).toEqual(['all'])
    expect(selected('type=SHORTS&upload_date=WEEK')).toEqual(['shorts', 'recent'])
  })
})
