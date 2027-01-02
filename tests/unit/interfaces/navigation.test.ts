import type { BrowseRead, BrowseResult } from '../../../src/interfaces/protocol'

import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { createDirectoryHistory } from '../../../src/interfaces/navigation'

const setup = () => {
  const push = vi.fn((_path: string, _key: string) => true)
  const top = vi.fn(() => 0)
  const history = createDirectoryHistory(push, top)
  const issue = (request: BrowseRead, result: BrowseResult = { kind: 'videos', items: [] }) => {
    const response = history.offer(request, result)
    if (!('route' in response) || !response.route) throw Error('Missing route')
    return response.route
  }
  return { history, issue, push, top }
}

const search = { kind: 'search.v1', query: '  Hills & valleys? #1  ' } as const
const details = { kind: 'video.v1', video: 'video-ref' } as const
const video = {
  kind: 'video', comments: false,
  video: { title: 'Film', ref: details.video, url: 'https://ftube.fkn.app/watch?v=xVa3FD9c938', thumbnail: '', live: false, short: false },
} as const
const results = '/results?search_query=Hills+%26+valleys%3F+%231'

afterEach(() => { vi.useRealTimers() })

describe('public interface navigation', () => {
  it('uses canonical public paths without saved preferences, watch parameters or raw destinations', () => {
    const { history, issue, push } = setup()
    const visit = (ref: string, path: string) => {
      expect(history.navigate(ref)).toBe('ok')
      expect(push).toHaveBeenLastCalledWith(path, ref)
    }
    visit(issue({ kind: 'explore.v1', topic: 'Technology' }), '/hashtag/technology')
    visit(issue({ kind: 'explore.v1', topic: 'Gaming' }), '/channel/UCOpNcN46UbXVtpKMrmU4Abg')
    visit(issue(search), results)
    visit(issue({ ...search, sort: 'POPULARITY' }), results + '&sort=POPULARITY')
    const url = 'https://ftube.fkn.app/channel/UC1234567890123456789012'
    const request = { kind: 'channel.v1', channel: 'profile' } as const
    const channel = { kind: 'videos' as const, items: [], channel: { name: 'Studio', ref: 'ref', url } }
    visit(issue(request, channel), '/channel/UC1234567890123456789012/videos')
    for (const other of [url + '/posts', url + '?t=64', url.replace('ftube.fkn.app', 'example.com')]) {
      expect(history.offer(request, { ...channel, channel: { ...channel.channel, url: other } })).not.toHaveProperty('route')
    }
    expect(history.navigate('/account')).toBe('stale')
    expect(history.offer(search, { kind: 'error', reason: 'unavailable' })).not.toHaveProperty('route')
    expect(history.offer({ kind: 'more.v1', page: 'page' }, { kind: 'videos', items: [] })).not.toHaveProperty('route')
    expect(history.offer({ kind: 'comments.v1', video: 'ref' }, { kind: 'comments', items: [], disabled: false })).not.toHaveProperty('route')
    expect(push).toHaveBeenCalledTimes(5)
  })

  it('distinguishes two pages at one address and restores scroll without navigating again', () => {
    const { history, issue, push, top } = setup()
    const listing = issue(search)
    const stale = issue(search)
    expect(history.navigate(listing)).toBe('ok')
    expect(history.navigate(stale)).toBe('stale')
    top.mockReturnValue(305)
    const detail = issue(details, video)
    expect(history.navigate(detail)).toBe('ok')
    expect(detail).not.toBe(listing)
    expect(push).toHaveBeenLastCalledWith(results, detail)
    expect(history.restore(detail, '/watch?v=xVa3FD9c938', false)).toBe(false)
    expect(history.restore(null, results, false)).toBe(false)
    expect(setup().history.restore(detail, results, false)).toBe(false)
    top.mockReturnValue(42)
    expect(history.restore(listing, results, false)).toBe(true)
    expect(history.page).toMatchObject({ key: listing, top: 305 })
    expect(history.restore(detail, results, false)).toBe(true)
    expect(history.page).toMatchObject({ key: detail, top: 42 })
    top.mockReturnValue(0)
    expect(history.restore(detail, results, true)).toBe(true)
    expect(history.page?.top).toBe(42)
    expect(push).toHaveBeenCalledTimes(2)
  })

  it('bounds pending destinations, new entries and restored pages per mount', () => {
    vi.useFakeTimers()
    const { history, issue, push } = setup()
    const oldest = issue(search)
    for (let n = 0; n < 16; n++) issue(search)
    expect(history.navigate(oldest)).toBe('stale')
    const first = issue(search)
    expect(history.navigate(first)).toBe('ok')
    for (let n = 1; n < 12; n++) expect(history.navigate(issue(search))).toBe('ok')
    const waiting = issue(search)
    expect(history.navigate(waiting)).toBe('busy')
    vi.advanceTimersByTime(10_000)
    expect(history.navigate(waiting)).toBe('ok')
    for (let n = 1; n < 12; n++) expect(history.navigate(issue(search))).toBe('ok')
    vi.advanceTimersByTime(10_000)
    expect(history.restore(first, results, false)).toBe(true)
    expect(history.navigate(issue(search))).toBe('ok')
    expect(history.restore(first, results, false)).toBe(false)
    const previous = history.page
    push.mockReturnValue(false)
    expect(history.navigate(issue(search))).toBe('denied')
    expect(history.page).toBe(previous)
  })
})
