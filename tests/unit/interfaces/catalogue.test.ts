import type { Source, SourceChannelPage, SourceSearchPage, SourceVideo, SourceWatchMeta } from '../../../src/sources/types'
import type { BrowseRead, BrowseResult, OpenVideo } from '../../../src/interfaces/protocol'
import type { HomeReader } from '../../../src/interfaces/home'

import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { EMPTY_PAGES_LIMIT } from '../../../src/feeds/filter'
import { defaultFeedViewSettings } from '../../../src/feeds/settings'
import { createCatalogue } from '../../../src/interfaces/catalogue'
import { createInterfaceHost } from '../../../src/interfaces/host'
import { createDirectoryHistory } from '../../../src/interfaces/navigation'

const channel = { id: 'UC' + 'x'.repeat(22), name: 'Studio', isSubscribed: true, notificationLevel: 'ALL' as const }
const video: SourceVideo = {
  id: 'xVa3FD9c938', title: 'First', channel, badges: [], durationSeconds: 180, progressPercent: 77,
  thumbnail: 'https://example.com/private', inlinePlayerParams: 'private', notInterestedToken: 'private',
}
const metadata: SourceWatchMeta = {
  id: video.id, title: 'Title', channel, related: [], description: 'A short film', descriptionRuns: [],
  hashtags: [], relatedChips: [], chapters: [], heatmap: [], cardTeasers: [], likeStatus: 'LIKE', relatedCursor: 'private',
}
const searchResults = (items: SourceVideo[] = [video]): SourceSearchPage => ({
  results: items.map(item => ({ ...item, kind: 'video' })), refinements: [],
})
const search = { kind: 'search.v1', query: '  studio ', sort: 'POPULARITY' } as const

const setup = ({ comments = false, evict, links = false, hideShorts = true, home }: {
  comments?: boolean, evict?: (key: string) => void, links?: boolean, hideShorts?: boolean, home?: HomeReader
} = {}) => {
  const source = {
    search: vi.fn<Source['search']>().mockResolvedValue(searchResults()),
    hashtag: vi.fn<Source['hashtag']>().mockResolvedValue({
      tag: 'technology', title: 'Technology', tab: 'ALL', availableTabs: ['ALL'], items: [video],
    }),
    channel: vi.fn<Source['channel']>().mockResolvedValue({
      channel, tab: 'VIDEOS', videos: { items: [video], playlists: [] }, availableTabs: [], sortOptions: [],
      sortMenu: false, filterOptions: [],
    }),
    watch: vi.fn<Source['watch']>().mockResolvedValue(metadata),
    comments: vi.fn<Source['comments']>().mockResolvedValue({ items: [] }),
  }
  const confirm = vi.fn(() => true)
  const settings = defaultFeedViewSettings()
  const controller = new AbortController()
  const api = createCatalogue({ source, settings, confirm, hideShorts, comments, evict, links, home }, controller.signal)
  const select = async () => {
    const page = await api.read(search)
    if (page.kind !== 'videos') throw Error('No videos')
    return page.items[0]!
  }
  return { ...api, select, source, settings, confirm, controller }
}

afterEach(() => { vi.useRealTimers() })

describe('public browsing from one interface', () => {
  it('requires a separate Home grant and projects only the usual card fields even for personal results', async () => {
    const request = { kind: 'home.v1' } as const
    expect(await setup().read(request)).toEqual({ kind: 'error', reason: 'denied' })
    const load = vi.fn<HomeReader['read']>()
      .mockResolvedValueOnce({ items: [video, { ...video, id: 'privateclip', isMembersOnly: true }], cursor: 'private cursor' })
      .mockResolvedValueOnce({ items: [video, { ...video, id: 'secondvideo' }] })
    const { read, source } = setup({ home: { read: load, current: () => true } })
    expect(await read({ ...request, channel: channel.id } as BrowseRead)).toMatchObject({ reason: 'invalid' })
    expect(load).not.toHaveBeenCalled()
    const first = await read(request)
    if (first.kind !== 'videos') throw Error('No Home')
    expect(first.items).toEqual([{
      ref: expect.any(String), title: 'First', url: 'https://ftube.fkn.app/watch?v=xVa3FD9c938',
      thumbnail: 'https://i.ytimg.com/vi/xVa3FD9c938/hqdefault.jpg', duration: 180, short: false, live: false,
      channel: { ref: expect.any(String), name: 'Studio', url: 'https://ftube.fkn.app/channel/' + channel.id },
    }])
    expect(JSON.stringify(first)).not.toMatch(/private|isSubscribed|progressPercent|notificationLevel/)
    expect(first.next).toBeTruthy()
    const more = { kind: 'more.v1', page: first.next! } as const
    const next = await read(more)
    if (next.kind !== 'videos') throw Error('No next page')
    expect(next.items.map(item => item.url)).toEqual(['https://ftube.fkn.app/watch?v=secondvideo'])
    expect(await read(more)).toMatchObject({ reason: 'stale' })
    expect(load).toHaveBeenLastCalledWith('private cursor')
    await read({ kind: 'video.v1', video: first.items[0]!.ref })
    expect(source.watch).toHaveBeenCalledWith(video.id)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('does not restore a saved list after its first video or channel reference expires', async () => {
    const history = createDirectoryHistory(() => true, () => 0)
    const { read, source } = setup({ evict: history.evict })
    const readPage = async () => {
      source.search.mockResolvedValueOnce(searchResults(Array.from({ length: 30 }, (_, n) =>
        ({ ...video, id: String(n).padStart(11, '0') }))))
      const page = history.offer(search, await read(search))
      if (page.kind !== 'videos' || !page.route) throw Error('Missing route')
      expect(history.navigate(page.route)).toBe('ok')
      return page.route
    }
    const first = await readPage()
    const second = await readPage()
    for (let n = 0; n < 7; n++) await readPage()
    const path = '/results?search_query=studio&sort=POPULARITY'
    expect(history.restore(first, path, false)).toBe(false)
    expect(history.restore(second, path, false)).toBe(true)
  })

  it('projects a new public card, and lets FTube alone confirm its destination', async () => {
    const { source, confirm, select, open } = setup()
    const card = await select()
    expect(source.search).toHaveBeenCalledWith('studio', { sortBy: 'POPULARITY' }, undefined)
    expect(card).toEqual({
      ref: expect.any(String), title: 'First', url: 'https://ftube.fkn.app/watch?v=xVa3FD9c938',
      thumbnail: 'https://i.ytimg.com/vi/xVa3FD9c938/hqdefault.jpg',
      channel: { ref: expect.any(String), name: 'Studio', url: 'https://ftube.fkn.app/channel/' + channel.id },
      duration: 180, short: false, live: false,
    })
    expect(card.ref).not.toBe(video.id)
    expect(source.watch).not.toHaveBeenCalled()
    for (const request of [
      null, {}, { video: video.id }, { video: card.channel!.ref }, { video: card.ref, url: 'https://example.org' },
      ...['0', NaN, -1, Infinity, 1.1, 181].map(seconds => ({ video: card.ref, seconds })),
    ]) expect(open(request as OpenVideo)).toBe('denied')
    expect(confirm).not.toHaveBeenCalled()
    expect(open({ video: card.ref, seconds: 0 })).toBe('requested')
    expect(confirm).toHaveBeenCalledWith({ id: video.id, card, comments: false, seconds: 0, path: '/watch?v=xVa3FD9c938&t=0' })
    confirm.mockReturnValue(false)
    expect(open({ video: card.ref })).toBe('denied')
    expect(setup().open({ video: card.ref })).toBe('denied')
  })

  it('uses only named topics, constrained sorts and references issued by this mount', async () => {
    const { source, read } = setup()
    for (const input of [
      null, {}, { kind: 'home' }, { kind: 'explore.v1', topic: 'constructor' }, { ...search, query: '   ' },
      { ...search, query: 'a'.repeat(257) }, { ...search, sort: 'WATCHED' }, { ...search, includeHistory: true },
      { kind: 'more.v1', page: 'raw' }, { kind: 'video.v1', video: video.id }, { kind: 'channel.v1', channel: channel.id },
      { kind: 'comments.v1', video: video.id }, { kind: 'comments.v1', video: 'x', sort: 'LIKED' },
    ]) expect(await read(input as BrowseRead)).toMatchObject({ kind: 'error' })
    for (const call of Object.values(source)) expect(call).not.toHaveBeenCalled()
    expect(await read({ kind: 'explore.v1', topic: 'Technology' })).toMatchObject({ kind: 'videos', items: [{ title: 'First' }] })
    expect(source.hashtag).toHaveBeenCalledWith('technology')
    const result = await read({ kind: 'explore.v1', topic: 'Music' })
    expect(source.channel).toHaveBeenCalledWith('UC-9-kyTW8ZkZNDHQJ6FgpwQ')
    if (result.kind !== 'videos') throw Error('No channel')
    expect(await read({ kind: 'channel.v1', channel: result.items[0]!.channel!.ref }))
      .toMatchObject({ kind: 'videos', channel: { name: 'Studio' } })
    expect(source.channel).toHaveBeenLastCalledWith(channel.id, 'VIDEOS', undefined, undefined, undefined)
  })

  it('filters before paging and consumes each local and upstream cursor once', async () => {
    const { source, settings, read } = setup()
    settings.blockedKeywords = ['blocked']
    source.search.mockResolvedValueOnce({
      ...searchResults([
        { ...video, title: 'Blocked' }, { ...video, id: 'not-a-video-id' }, { ...video, id: 'member00001', isMembersOnly: true },
        ...Array.from({ length: 32 }, (_, i) => ({ ...video, id: String(i).padStart(11, '0'), title: String(i) })),
      ]), cursor: 'private-next',
    })
    const first = await read(search)
    if (first.kind !== 'videos') throw Error('No page')
    expect(first.items).toHaveLength(30)
    expect(first.items[0]!.title).toBe('0')
    expect(JSON.stringify(first)).not.toContain('private')
    const next = { kind: 'more.v1', page: first.next! } as const
    expect(await setup().read(next)).toMatchObject({ reason: 'stale' })
    const second = await read(next)
    expect(await read(next)).toMatchObject({ reason: 'stale' })
    if (second.kind !== 'videos') throw Error('No page')
    expect(second.items.map(v => v.title)).toEqual(['30', '31'])
    expect(source.search).toHaveBeenCalledOnce()
    const last = { kind: 'more.v1', page: second.next! } as const
    expect((await Promise.all([read(last), read(last)])).map(row => row.kind)).toEqual(['videos', 'error'])
    expect(source.search).toHaveBeenLastCalledWith('studio', { sortBy: 'POPULARITY' }, 'private-next')
  })

  it('continues a filtered Technology feed with a single-use reference and stops a repeated cursor', async () => {
    const { source, read } = setup()
    const hashtag = { tag: 'technology', title: 'Technology', tab: 'ALL' as const, availableTabs: [], cursor: 'private' }
    source.hashtag.mockResolvedValueOnce({ ...hashtag, items: [{ ...video, isShort: true }] })
    source.hashtag.mockResolvedValueOnce({ ...hashtag, items: [video] })
    const first = await read({ kind: 'explore.v1', topic: 'Technology' })
    if (first.kind !== 'videos' || !first.next) throw Error('Missing hashtag continuation')
    expect(first.items).toEqual([])
    expect(first.next).not.toBe('private')
    const more = { kind: 'more.v1', page: first.next } as const
    const result = await read(more)
    if (result.kind !== 'videos') throw Error('No hashtag results')
    expect(result.items.map(item => item.title)).toEqual(['First'])
    expect(result.next).toBeUndefined()
    expect(await read(more)).toMatchObject({ reason: 'stale' })
    expect(source.hashtag).toHaveBeenLastCalledWith('technology', 'ALL', 'private')
  })

  it('drains local slices before continuing cumulative Explore shelves and only returns new videos', async () => {
    const { source, read } = setup()
    const items = Array.from({ length: 32 }, (_, i) => ({ ...video, id: String(i).padStart(11, '0'), title: String(i) }))
    const home = (count: number, cursor?: string): SourceChannelPage => ({
      channel, tab: 'HOME', availableTabs: ['HOME'], sortMenu: false, sortOptions: [], filterOptions: [],
      videos: { items: [], playlists: [], cursor },
      home: { shelves: [{
        title: 'New', videos: items.slice(0, count), shorts: [], channels: [], games: [], playlists: [], posts: [],
      }] },
    })
    source.channel.mockResolvedValueOnce(home(31, 'private')).mockResolvedValueOnce(home(32))
    const first = await read({ kind: 'explore.v1', topic: 'Music' })
    if (first.kind !== 'videos' || !first.next) throw Error('Missing local slice')
    expect(first.items).toHaveLength(30)
    const second = await read({ kind: 'more.v1', page: first.next })
    if (second.kind !== 'videos' || !second.next) throw Error('Missing channel continuation')
    expect(second.items.map(item => item.title)).toEqual(['30'])
    expect(source.channel).toHaveBeenCalledOnce()
    const final = await read({ kind: 'more.v1', page: second.next })
    if (final.kind !== 'videos') throw Error('No channel results')
    expect(final.items.map(item => item.title)).toEqual(['31'])
    expect(final.next).toBeUndefined()
    expect(source.channel).toHaveBeenLastCalledWith('UC-9-kyTW8ZkZNDHQJ6FgpwQ', undefined, undefined, undefined, 'private')
  })

  it.each(['Technology', 'Music'] as const)('stops paging %s when only the cursor changes', async topic => {
    const { source, read } = setup()
    let cursor = 0
    source.hashtag.mockImplementation(async () => ({
      tag: 'technology', title: 'Technology', tab: 'ALL', availableTabs: [], cursor: String(++cursor), items: [video],
    }))
    source.channel.mockImplementation(async () => ({
      channel, tab: 'VIDEOS', availableTabs: ['VIDEOS'], sortMenu: false, sortOptions: [], filterOptions: [],
      videos: { items: [video], playlists: [], cursor: String(++cursor) },
    }))
    let page = await read({ kind: 'explore.v1', topic })
    expect(page).toMatchObject({ kind: 'videos', items: [{ title: video.title }] })
    for (let n = 0; n < EMPTY_PAGES_LIMIT; n++) {
      if (page.kind !== 'videos' || !page.next) throw Error('Missing next page')
      page = await read({ kind: 'more.v1', page: page.next })
      expect(page).toMatchObject({ kind: 'videos', items: [] })
    }
    if (page.kind !== 'videos') throw Error('No results')
    expect(page.next).toBeUndefined()
    expect(cursor).toBe(EMPTY_PAGES_LIMIT + 1)
  })

  it('stops offering empty topic pages even when the source keeps issuing new cursors', async () => {
    const { source, read } = setup()
    let cursor = 0
    source.channel.mockImplementation(async () => ({
      channel, tab: 'VIDEOS', availableTabs: ['VIDEOS'], sortMenu: false, sortOptions: [], filterOptions: [],
      videos: { items: [{ ...video, isMembersOnly: true }], playlists: [], cursor: String(++cursor) },
    }))
    let page = await read({ kind: 'explore.v1', topic: 'Gaming' })
    for (let n = 1; n < EMPTY_PAGES_LIMIT; n++) {
      if (page.kind !== 'videos' || !page.next) throw Error('Missing next page')
      page = await read({ kind: 'more.v1', page: page.next })
    }
    if (page.kind !== 'videos') throw Error('No topic results')
    expect(page.items).toEqual([])
    expect(page.next).toBeUndefined()
    expect(cursor).toBe(EMPTY_PAGES_LIMIT)
  })

  it('updates an upcoming card before playback if its details now say it is live', async () => {
    const { source, select, read, open, confirm } = setup()
    const card = await select()
    const sibling = await select()
    expect(card.live).toBe(false)
    source.watch.mockResolvedValueOnce({ ...metadata, isLive: true })
    const details = await read({ kind: 'video.v1', video: card.ref })
    expect(details).toMatchObject({ kind: 'video', video: { ref: card.ref, live: true } })
    expect(open({ video: card.ref })).toBe('requested')
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ card: { ...card, live: true } }))
    expect(open({ video: sibling.ref })).toBe('requested')
    expect(confirm).toHaveBeenLastCalledWith(expect.objectContaining({ card: { ...sibling, live: true } }))
  })

  it('requires an additional comments grant and a public discussion for the issued video', async () => {
    for (const allowed of [false, true]) {
      const { source, select, read } = setup({ comments: allowed })
      const card = await select()
      const request = { kind: 'comments.v1', video: card.ref } as const
      expect(await read(request)).toMatchObject({ reason: 'denied' })
      source.watch.mockResolvedValueOnce({ ...metadata, commentsOff: true })
      const detail = await read({ kind: 'video.v1', video: card.ref })
      expect(detail).toEqual({ kind: 'video', video: card, description: 'A short film', comments: false })
      expect(await read(request)).toMatchObject({ reason: 'denied' })
      expect(source.comments).not.toHaveBeenCalled()
      expect(await read({ kind: 'video.v1', video: card.ref })).toMatchObject({ comments: allowed })
      expect((await read(request)).kind).toBe(allowed ? 'comments' : 'error')
      expect(source.comments).toHaveBeenCalledTimes(allowed ? 1 : 0)
    }
  })

  it('keeps timestamp URLs on FTube and excludes tokens, reactions and unrelated link targets', async () => {
    const { source, select, read } = setup({ comments: true })
    source.comments.mockResolvedValueOnce({
      cursor: 'private',
      items: [{
        id: 'private', text: '0:00 1:04 Other', author: channel, isLiked: true, actionsToken: 'private',
        runs: [
          { text: '0:00', videoId: video.id, startSeconds: 0 },
          { text: '1:04', videoId: video.id, startSeconds: 64, url: 'private' },
          { text: 'Other', videoId: 'notthisone1', startSeconds: 24, url: 'private' },
        ],
      }],
    })
    const card = await select()
    await read({ kind: 'video.v1', video: card.ref })
    const result = await read({ kind: 'comments.v1', video: card.ref, sort: 'NEWEST' })
    if (result.kind !== 'comments') throw Error('No comments')
    expect(result.items).toEqual([{ author: 'Studio', runs: [
      { text: '0:00', seconds: 0, url: card.url + '&t=0' },
      { text: '1:04', seconds: 64, url: card.url + '&t=64' },
      { text: 'Other' },
    ] }])
    expect(JSON.stringify(result)).not.toContain('private')
    await read({ kind: 'more.v1', page: result.next! })
    expect(source.comments).toHaveBeenLastCalledWith(video.id, 'NEWEST', 'private')
  })

  it('opens a Short in Shorts and keeps its comment timestamps on Watch within the video', async () => {
    const { source, select, link, read } = setup({ comments: true, links: true, hideShorts: false })
    source.search.mockResolvedValueOnce(searchResults([{ ...video, isShort: true }]))
    const card = await select()
    expect(card.url).toBe('https://ftube.fkn.app/shorts/xVa3FD9c938')
    expect(link?.(card.ref)).toBe(card.url)
    source.comments.mockResolvedValueOnce({
      items: [{ id: 'message', text: '1:04 3:01', runs: [
        { text: '1:04', videoId: video.id, startSeconds: 64 },
        { text: '3:01', videoId: video.id, startSeconds: 181 },
      ] }],
    })
    await read({ kind: 'video.v1', video: card.ref })
    const result = await read({ kind: 'comments.v1', video: card.ref })
    if (result.kind !== 'comments') throw Error('No comments')
    const runs = result.items[0]!.runs
    expect(runs[0]!.url).toBe('https://ftube.fkn.app/watch?v=xVa3FD9c938&t=64')
    expect(link?.(runs[0]!.ref!)).toBe(runs[0]!.url)
    expect(runs[1]).toEqual({ text: '3:01' })
  })

  it('resolves only issued public links while the card and discussion are available', async () => {
    const { select, source, read, link, controller } = setup({ comments: true, links: true })
    if (!link) throw Error('Expected public link support')
    const card = await select()
    expect(link(card.ref)).toBe(card.url)
    expect(link(card.channel!.ref)).toBe('https://ftube.fkn.app/channel/' + channel.id)
    expect(link(card.url)).toBeUndefined()
    expect(link(video.id)).toBeUndefined()
    expect(setup().link).toBeUndefined()
    expect(setup({ comments: true, links: true }).link?.(card.ref)).toBeUndefined()
    source.comments.mockResolvedValueOnce({
      items: [{ id: 'message', text: 'See 1:04', runs: [
        { text: 'See ' }, { text: '1:04', videoId: video.id, startSeconds: 64, url: 'https://other.example/' },
        { text: '0:00', videoId: video.id, startSeconds: 0 }, { text: 'Other', videoId: 'notthisone1', startSeconds: 3 },
      ] }],
    })
    await read({ kind: 'video.v1', video: card.ref })
    const result = await read({ kind: 'comments.v1', video: card.ref })
    if (result.kind !== 'comments') throw Error('No discussion')
    const runs = result.items[0]!.runs
    expect(runs[0]!.ref).toBeUndefined()
    expect(runs[3]!.ref).toBeUndefined()
    expect(link(runs[1]!.ref!)).toBe(card.url + '&t=64')
    expect(link(runs[2]!.ref!)).toBe(card.url + '&t=0')
    source.watch.mockResolvedValueOnce({ ...metadata, commentsOff: true })
    await read({ kind: 'video.v1', video: card.ref })
    expect(link(runs[1]!.ref!)).toBeUndefined()
    expect(link(card.ref)).toBe(card.url)
    source.watch.mockResolvedValueOnce({ ...metadata, isMembersOnly: true })
    await read({ kind: 'video.v1', video: card.ref })
    expect(link(card.ref)).toBeUndefined()
    controller.abort()
    expect(link(card.channel!.ref)).toBeUndefined()
  })

  it('keeps all comments across a split page and the upstream continuation', async () => {
    const { source, select, read } = setup({ comments: true })
    const rows = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({
      id: String(from + i), text: String(from + i), runs: [],
    }))
    source.comments.mockResolvedValueOnce({ items: rows(1, 33), cursor: 'next' })
    source.comments.mockResolvedValueOnce({ items: rows(34, 1) })
    const { ref: video } = await select()
    await read({ kind: 'video.v1', video })
    const seen = []
    let request: BrowseRead = { kind: 'comments.v1', video }
    for (let i = 0; i < 3; i++) {
      const page: BrowseResult = await read(request)
      if (page.kind !== 'comments') throw Error('Missing comments')
      expect(page.items.length).toBeLessThanOrEqual(30)
      seen.push(...page.items.map(row => row.runs[0]?.text))
      if (!page.next) break
      request = { kind: 'more.v1', page: page.next }
    }
    expect(seen).toEqual(rows(1, 34).map(row => row.text))
    expect(source.comments).toHaveBeenCalledTimes(2)
  })

  it('cannot enable comments with a stale response after suspension or a newer video read', async () => {
    const grant = setup({ comments: true })
    const { controller, select, source } = grant
    vi.stubGlobal('document', { documentElement: { lang: 'en', dir: 'ltr', dataset: {} } })
    try {
      const host = createInterfaceHost({
        place: vi.fn(), width: () => 360, command: vi.fn(), playback: vi.fn(), current: () => false, browse: () => grant,
      }, controller.signal)
      const { revision } = host.view('browse', true)
      expect(host.api.layout({ revision, height: 360, video: null })).toBe(true)
      expect(host.acknowledge(revision)).toBe(true)
      const { ref: video } = await select()
      const request = { kind: 'video.v1', video } as const
      const comments = { kind: 'comments.v1', video } as const
      for (const suspend of [true, false]) {
        const response = Promise.withResolvers<SourceWatchMeta>()
        source.watch.mockReturnValueOnce(response.promise)
        const stale = host.api.read(request)
        if (suspend) {
          host.suspend(true)
          host.suspend(false)
        } else {
          source.watch.mockResolvedValueOnce({ ...metadata, commentsOff: true })
          expect(await host.api.read(request)).toMatchObject({ comments: false })
        }
        response.resolve(metadata)
        expect(await stale).toMatchObject({ reason: 'stale' })
        expect(await host.api.read(comments)).toMatchObject({ reason: 'denied' })
      }
      expect(source.comments).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('retires prior comment pages and pending replies when details become unavailable', async () => {
    const { source, select, read, open } = setup({ comments: true })
    const { ref: video } = await select()
    const watch = { kind: 'video.v1', video } as const
    const comments = { kind: 'comments.v1', video } as const
    await read(watch)
    source.comments.mockResolvedValueOnce({ items: [], cursor: 'private' })
    const first = await read(comments)
    if (first.kind !== 'comments') throw Error('Missing comments')
    const delayed = Promise.withResolvers<{ items: [] }>()
    source.comments.mockReturnValueOnce(delayed.promise)
    const pending = read(comments)
    source.watch.mockResolvedValueOnce(undefined)
    expect(await read(watch)).toMatchObject({ reason: 'unavailable' })
    expect(open({ video })).toBe('denied')
    delayed.resolve({ items: [] })
    expect(await pending).toMatchObject({ reason: 'stale' })
    expect(await read(comments)).toMatchObject({ reason: 'denied' })
    await read(watch)
    expect(open({ video })).toBe('requested')
    expect(await read({ kind: 'more.v1', page: first.next! })).toMatchObject({ reason: 'stale' })
    expect(source.comments).toHaveBeenCalledTimes(2)
  })

  it('retires earlier comments, links and availability across distinct cards for one video', async () => {
    const { source, select, read, open, link } = setup({ comments: true, links: true })
    const first = await select()
    const second = await select()
    expect(first.ref).not.toBe(second.ref)
    expect(first.channel!.ref).not.toBe(second.channel!.ref)
    const details = (video: string) => read({ kind: 'video.v1', video })
    const discussion = (video: string) => read({ kind: 'comments.v1', video })
    await details(first.ref)
    expect(await discussion(second.ref)).toMatchObject({ reason: 'denied' })
    source.comments.mockResolvedValueOnce({
      items: [{ id: 'message', text: '1:04', runs: [{ text: '1:04', videoId: video.id, startSeconds: 64 }] }],
      cursor: 'private',
    })
    const page = await discussion(first.ref)
    if (page.kind !== 'comments' || !page.next) throw Error('Missing comment continuation')
    const stamp = page.items[0]!.runs[0]!.ref!
    expect(link?.(stamp)).toBe(first.url + '&t=64')
    source.watch.mockResolvedValueOnce({ ...metadata, commentsOff: true })
    expect(await details(second.ref)).toMatchObject({ comments: false })
    expect(await discussion(first.ref)).toMatchObject({ reason: 'denied' })
    expect(await read({ kind: 'more.v1', page: page.next })).toMatchObject({ reason: 'stale' })
    expect(link?.(stamp)).toBeUndefined()
    expect(open({ video: first.ref })).toBe('requested')
    source.watch.mockResolvedValueOnce(undefined)
    expect(await details(second.ref)).toMatchObject({ reason: 'unavailable' })
    const third = await select()
    for (const card of [first, second, third]) {
      expect(open({ video: card.ref })).toBe('denied')
      expect(link?.(card.ref)).toBeUndefined()
    }
    expect(await details(third.ref)).toMatchObject({ comments: true, video: { ref: third.ref } })
    expect(open({ video: first.ref })).toBe('requested')
    expect(link?.(stamp)).toBeUndefined()
    expect(source.comments).toHaveBeenCalledOnce()
  })

  it('rejects a delayed detail answer after a sibling card loses access', async () => {
    const { source, read, select, open } = setup({ comments: true })
    const first = await select()
    const delayed = Promise.withResolvers<SourceWatchMeta>()
    source.watch.mockReturnValueOnce(delayed.promise)
    const pending = read({ kind: 'video.v1', video: first.ref })
    const second = await select()
    expect(open({ video: second.ref })).toBe('denied')
    source.watch.mockResolvedValueOnce({ ...metadata, isMembersOnly: true })
    expect(await read({ kind: 'video.v1', video: second.ref })).toMatchObject({ reason: 'unavailable' })
    delayed.resolve(metadata)
    expect(await pending).toMatchObject({ reason: 'stale' })
    expect(open({ video: first.ref })).toBe('denied')
    expect(await read({ kind: 'comments.v1', video: first.ref })).toMatchObject({ reason: 'denied' })
  })

  it('cannot restore comment access with a video answer that missed the deadline', async () => {
    vi.useFakeTimers()
    const { select, source, read } = setup({ comments: true })
    const { ref: video } = await select()
    const delayed = Promise.withResolvers<SourceWatchMeta>()
    source.watch.mockReturnValueOnce(delayed.promise)
    const overdue = read({ kind: 'video.v1', video })
    await vi.advanceTimersByTimeAsync(15_001)
    expect(await overdue).toEqual({ kind: 'error', reason: 'unavailable' })
    delayed.resolve(metadata)
    await vi.advanceTimersByTimeAsync(1)
    expect(await read({ kind: 'comments.v1', video })).toMatchObject({ reason: 'denied' })
    expect(source.comments).not.toHaveBeenCalled()
  })

  it('bounds work, returns minimal errors and discards replies after cancellation', async () => {
    vi.useFakeTimers()
    const { source, controller, select, read, open } = setup()
    const card = await select()
    source.search.mockRejectedValueOnce(Error('private'))
    expect(await read(search)).toEqual({ kind: 'error', reason: 'unavailable' })
    const delayed = Promise.withResolvers<SourceSearchPage>()
    source.search.mockReturnValue(delayed.promise)
    const pending = Array.from({ length: 4 }, () => read(search))
    expect(await read(search)).toMatchObject({ reason: 'busy' })
    await vi.advanceTimersByTimeAsync(15_010)
    for (const result of await Promise.all(pending)) expect(result).toMatchObject({ reason: 'unavailable' })
    expect(await read(search)).toMatchObject({ reason: 'busy' })
    controller.abort()
    delayed.resolve(searchResults())
    expect(await read(search)).toMatchObject({ reason: 'stale' })
    expect(open({ video: card.ref })).toBe('denied')
  })
})
