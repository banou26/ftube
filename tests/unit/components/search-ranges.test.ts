import { describe, expect, it } from 'vite-plus/test'

import { chipSearch, SEARCH_CHIPS } from '../../../src/components/search-chips'
import {
  applySavedSearchFilters, extractSearchFilterParams, FILTER_GROUPS, filterSearch, hasActiveSearchFilters,
  searchCorrectionHref, searchFilters, searchParams, searchQueryHref,
} from '../../../src/components/search-filters'
import { dateOperators, dateRangeSearch, durationCheck, searchDates, validSearchDates } from '../../../src/components/search-ranges'

const dates = { from: '2024-02-29', to: '2024-02-29' }
const query = new URLSearchParams({ search_query: 'mall before:2006', exact: '1', upload_date: 'YEAR', type: 'VIDEO', features: 'HD' })

describe('custom upload dates', () => {
  it('preserves typed text and unrelated filters while making the final day inclusive', () => {
    const selected = dateRangeSearch(query, dates)
    expect(selected.get('search_query')).toBe('mall before:2006')
    expect(selected.has('upload_date')).toBe(false)
    expect(query.get('upload_date')).toBe('YEAR')
    expect(searchFilters(selected)).toMatchObject({ type: 'VIDEO', exact: true, features: ['HD'], uploadDate: undefined })
    expect(dateOperators(selected)).toBe(' after:2024-02-29 before:2024-03-01')
    expect(searchDates(searchParams(selected.toString()))).toEqual(dates)
    expect(hasActiveSearchFilters(dateRangeSearch(new URLSearchParams(), dates))).toBe(true)
    expect(dateRangeSearch(selected).toString()).toBe('search_query=mall+before%3A2006&exact=1&type=VIDEO&features=HD')
    expect(searchCorrectionHref('mall', selected, false)).toContain('upload_from=2024-02-29&upload_to=2024-02-29')
  })

  it('compares calendar dates independently of the local offset and daylight-saving transitions', () => {
    for (const [to, before] of [
      ['2024-03-10', '2024-03-11'], ['2024-11-03', '2024-11-04'],
      ['2024-12-31', '2025-01-01'], ['2024-02-28', '2024-02-29'],
    ] as const) {
      const params = dateRangeSearch(new URLSearchParams(), { from: to, to })
      expect(dateOperators(params)).toBe(` after:${to} before:${before}`)
    }
  })

  it('rejects impossible, incomplete or reversed ranges, including malformed shared and saved values', () => {
    for (const [from, to] of [
      ['2023-02-29', '2024-01-01'], ['2024-01-01', '2024-04-31'], ['2024-01-02', '2024-01-01'],
      ['2024-07-01', ''], ['', '2025-02-01'], ['0000-01-01', '2024-01-01'], ['2024-2-2', '2024-10-01'],
    ] as const) {
      expect(validSearchDates(from, to)).toBe(false)
      const raw = new URLSearchParams({ upload_from: from, upload_to: to, type: 'VIDEO' })
      expect(searchParams(raw.toString()).toString()).toBe('type=VIDEO')
      expect(extractSearchFilterParams(raw)).toEqual({ type: 'VIDEO' })
      expect(dateOperators(raw)).toBe('')
    }
  })

  it('replaces custom dates when a relative date is picked and avoids applying saved dates to a typed date operator', () => {
    const selected = dateRangeSearch(query, dates)
    const upload = FILTER_GROUPS.find(group => group.param === 'upload_date')!
    const recent = SEARCH_CHIPS.find(chip => chip.id === 'recent')!
    const relative = filterSearch(selected, upload, 'WEEK')
    expect(relative).toBe(chipSearch(selected, recent))
    expect(relative).not.toContain('upload_from')
    expect(relative).toContain('upload_date=WEEK')
    const saved = extractSearchFilterParams(selected)
    expect(saved).toEqual({ upload_from: dates.from, upload_to: dates.to, type: 'VIDEO', features: 'HD' })
    expect(searchQueryHref('new', saved)).toContain('upload_from=2024-02-29&upload_to=2024-02-29')
    expect(searchQueryHref('mall before:2006', saved)).toBe('/results?search_query=mall+before%3A2006&type=VIDEO&features=HD')
    expect(applySavedSearchFilters(query, saved).has('upload_from')).toBe(false)
  })
})

describe('precise search durations', () => {
  const values = ['UNDER_ONE_MINUTE', 'ONE_TO_FOUR_MINS', 'FOUR_TO_TWENTY_MINS', 'OVER_TWENTY_MINS']
  it('covers boundaries exactly once and excludes unknown, upcoming and live lengths', () => {
    for (const [seconds, index] of [[1, 0], [59, 0], [60, 1], [179, 1], [180, 1], [239, 1],
      [240, 2], [1_199, 2], [1_200, 2], [1_201, 3]] as const) {
      expect(values.filter(value => durationCheck(value)!({ durationSeconds: seconds }))).toEqual([values[index]])
    }
    for (const value of values) {
      const matches = durationCheck(value)!
      for (const durationSeconds of [undefined, null, -1, 0, Infinity, NaN]) expect(matches({ durationSeconds })).toBe(false)
      for (const durationSeconds of [59, 60, 240, 1_201]) {
        expect(matches({ isLive: true, durationSeconds })).toBe(false)
        expect(matches({ isUpcoming: true, durationSeconds })).toBe(false)
      }
    }
  })

  it('takes a Short, which comes without its length, for one of under a minute', () => {
    expect(values.map(value => durationCheck(value)!({ isShort: true, durationSeconds: null }))).toEqual([true, false, false, false])
    expect(values.map(value => durationCheck(value)!({ isShort: true, durationSeconds: 90 }))).toEqual([false, true, false, false])
  })

  it('sends only native superset filters and retains each exact option in links and memory', () => {
    const native = ['UNDER_THREE_MINS', 'UNDER_FOUR_MINS', 'THREE_TO_TWENTY_MINS', 'OVER_TWENTY_MINS']
    for (const [index, value] of values.entries()) {
      const params = searchParams(`search_query=dance&duration=${value}&features=HD&exact=1`)
      expect(searchFilters(params)).toMatchObject({ duration: native[index], features: ['HD'], exact: true })
      expect(extractSearchFilterParams(params)).toEqual({ duration: value, features: 'HD' })
      expect(searchQueryHref('dance', extractSearchFilterParams(params))).toContain(`duration=${value}`)
    }
    for (const legacy of ['UNDER_THREE_MINS', 'THREE_TO_TWENTY_MINS']) {
      const old = searchParams(`duration=${legacy}`)
      expect(searchFilters(old).duration).toBe(legacy)
      expect(extractSearchFilterParams(old)).toEqual({ duration: legacy })
    }
  })
})
