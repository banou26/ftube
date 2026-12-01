import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  applySavedSearchFilters,
  clearFilterSearch,
  clearSavedSearchFilters,
  extractSearchFilterParams,
  hasActiveSearchFilters,
  readSavedSearchFilters,
  SEARCH_FILTERS_STORAGE_KEY,
  searchParams,
  searchQueryHref,
  writeSavedSearchFilters,
} from '../../../src/components/search-filters'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('search filter memory', () => {
  it('extracts valid search filters, checks active state, and clears filter parameters cleanly', () => {
    const params = searchParams('?search_query=music&upload_date=MONTH&sort=POPULARITY&unwatched=1&bogus=nope')
    expect(hasActiveSearchFilters(params)).toBe(true)
    expect(extractSearchFilterParams(params)).toEqual({
      upload_date: 'MONTH',
      sort: 'POPULARITY',
      unwatched: '1',
    })
    expect(clearFilterSearch(params)).toBe('search_query=music')
    expect(hasActiveSearchFilters(new URLSearchParams('?search_query=music'))).toBe(false)
  })

  it('persists, reloads, and clears filters in localStorage while handling corrupt payloads', () => {
    const map = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => { map.set(key, value) },
      removeItem: (key: string) => { map.delete(key) },
    })

    expect(readSavedSearchFilters()).toEqual({})
    writeSavedSearchFilters(new URLSearchParams('?search_query=ignored&type=VIDEO&duration=UNDER_THREE_MINS'))
    expect(readSavedSearchFilters()).toEqual({
      type: 'VIDEO',
      duration: 'UNDER_THREE_MINS',
    })

    map.set(SEARCH_FILTERS_STORAGE_KEY, '{invalid-json')
    expect(readSavedSearchFilters()).toEqual({})

    writeSavedSearchFilters({ upload_date: 'WEEK', features: 'HD,FOUR_K' })
    expect(readSavedSearchFilters()).toEqual({ upload_date: 'WEEK', features: 'HD,FOUR_K' })

    clearSavedSearchFilters()
    expect(readSavedSearchFilters()).toEqual({})
  })

  it('applies remembered filters onto new queries and omits Shorts when hideShorts is active', () => {
    const saved = { type: 'SHORTS', upload_date: 'MONTH', duration: 'UNDER_THREE_MINS' }
    const unmasked = applySavedSearchFilters(new URLSearchParams('search_query=cats'), saved)
    expect(unmasked.get('search_query')).toBe('cats')
    expect(unmasked.get('type')).toBe('SHORTS')
    expect(unmasked.get('upload_date')).toBe('MONTH')
    expect(unmasked.get('duration')).toBe('UNDER_THREE_MINS')

    const masked = applySavedSearchFilters(new URLSearchParams('search_query=cats'), saved, { hideShorts: true })
    expect(masked.get('type')).toBeNull()
    expect(masked.get('upload_date')).toBe('MONTH')
    expect(masked.get('duration')).toBe('UNDER_THREE_MINS')

    const href = searchQueryHref('jazz', { upload_date: 'TODAY', type: 'SHORTS' }, { hideShorts: true })
    expect(href).toBe('/results?search_query=jazz&upload_date=TODAY')
  })
})
