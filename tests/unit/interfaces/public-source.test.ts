import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { Innertube } from 'youtubei.js/web'

import { realm } from '../../../src/frame/realm'
import { createPublicSource } from '../../../src/interfaces/public-source'
import { createYoutubeSource } from '../../../src/sources/youtube'

const ready = vi.hoisted(() => vi.fn(() => true))
vi.mock('../../../src/engine/client', () => ({ hasActiveEngine: ready }))

const original = { ...realm }
const viewer = vi.fn<typeof fetch>()
const transport = vi.fn<typeof fetch>()
const storage = { getItem: vi.fn(() => 'viewer-data'), setItem: vi.fn() }
const signal = () => new AbortController().signal
const pathOf = (input: RequestInfo | URL) => new URL(input instanceof Request ? input.url : input).pathname
const next = {
  continuationItemRenderer: {
    continuationEndpoint: {
      commandMetadata: { webCommandMetadata: { sendPost: true, apiUrl: '/youtubei/v1/search' } },
      continuationCommand: { token: 'more-public', request: 'CONTINUATION_REQUEST_TYPE_SEARCH' },
    },
  },
}
const answer = (title = 'Public result') => Response.json({
  contents: {
    twoColumnSearchResultsRenderer: {
      primaryContents: {
        sectionListRenderer: {
          contents: [
            { itemSectionRenderer: { contents: [{ videoRenderer: { videoId: 'public00001', title: { simpleText: title } } }] } },
            next,
          ],
        },
      },
    },
  },
})

beforeEach(() => {
  ready.mockReturnValue(true)
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected default network request') }))
  vi.stubGlobal('navigator', { language: 'en-US' })
  vi.stubGlobal('localStorage', storage)
  viewer.mockImplementation(async () => answer('Viewer result'))
  transport.mockImplementation(async () => answer())
  Object.assign(realm, { fetch: viewer, cookie: 'test-viewer', anonymousFetch: transport })
})

afterEach(() => {
  Object.assign(realm, original)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('the public source for an interface', () => {
  it('isolates even identical reads from the current viewer and from other grants', async () => {
    const active = createYoutubeSource({
      fetch: viewer,
      signedIn: () => true,
      createClient: async () => ({
        actions: { execute: async () => ({ contents_memo: new Map([
          ['ItemSection', [{ contents: [{ video_id: 'public00001', title: { text: 'Viewer result' } }] }]],
        ]) }) },
      }) as never,
    })
    expect((await active.search('same')).results).toMatchObject([{ title: 'Viewer result' }])
    const first = createPublicSource(signal())
    expect(Object.keys(first).sort()).toEqual(['channel', 'comments', 'hashtag', 'search', 'watch'])
    expect(transport).not.toHaveBeenCalled()
    const result = await first.search('same')
    expect(result.results).toMatchObject([{ kind: 'video', id: 'public00001', title: 'Public result' }])
    expect(result.cursor).toBeTruthy()
    await first.search('same', undefined, result.cursor)
    const second = createPublicSource(signal())
    await expect(second.search('same', undefined, result.cursor)).rejects.toThrow('unknown continuation')
    await second.search('same')
    expect(transport).toHaveBeenCalledTimes(3)
    const visitors = transport.mock.calls.map(([url, init]) => {
      expect(pathOf(url)).toBe('/youtubei/v1/search')
      expect(init).toMatchObject({ method: 'POST', credentials: 'omit' })
      if (typeof init?.body !== 'string') throw new Error('Expected a JSON request')
      const { context } = JSON.parse(init.body)
      const headers = new Headers(init.headers)
      expect(context.client.clientName).toBe('WEB')
      expect(context.client.visitorData).toBeTruthy()
      expect(headers.get('x-goog-visitor-id')).toBe(context.client.visitorData)
      expect(context.user.onBehalfOfUser).toBeUndefined()
      for (const key of ['authorization', 'cookie', 'x-goog-authuser', 'x-goog-pageid']) expect(headers.has(key)).toBe(false)
      return context.client.visitorData
    })
    expect(visitors[0]).toBe(visitors[1])
    expect(visitors[0]).not.toBe(visitors[2])
    expect(storage.getItem).not.toHaveBeenCalled()
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(viewer).not.toHaveBeenCalled()
    expect(realm.cookie).toBe('test-viewer')
  })

  it('limits requests to catalogue endpoints and forwards only public headers', async () => {
    const create = vi.spyOn(Innertube, 'create')
    createPublicSource(signal())
    const read = create.mock.calls[0]![0]!.fetch!
    const search = 'https://www.youtube.com/youtubei/v1/search'
    const init = { method: 'POST', body: '{}' }
    for (const url of [search.replace('www.youtube.com', 'example.org'), search.replace('https:', 'http:'),
      search.replace('/search', '/player'), search.replace('/search', '/like/like')]) {
      await expect(read(url, init)).rejects.toThrow('Unsupported catalogue request')
    }
    await expect(read(search, { method: 'GET' })).rejects.toThrow('Unsupported catalogue request')
    expect(transport).not.toHaveBeenCalled()
    await read(search, { ...init, headers: { 'x-goog-authuser': '3', 'x-goog-visitor-id': 'fresh', 'x-extra': 'extra' } })
    expect(Object.fromEntries(new Headers(transport.mock.calls[0]![1]?.headers))).toEqual({
      'content-type': 'application/json',
      'x-goog-visitor-id': 'fresh',
    })
  })

  it('keeps the other reads on the same anonymous connection when metadata is unavailable', async () => {
    transport.mockRejectedValue(new Error('Offline'))
    const source = createPublicSource(signal())
    await expect(source.hashtag('technology')).rejects.toThrow('Offline')
    await expect(source.channel('UCxxxxxxxxxxxxxxxxxxxxxx')).rejects.toThrow('Offline')
    await expect(source.watch('public00001')).rejects.toThrow('Offline')
    await expect(source.comments('public00001')).rejects.toThrow('Offline')
    expect(transport.mock.calls.map(([url]) => pathOf(url))).toEqual([
      '/youtubei/v1/browse', '/youtubei/v1/browse', '/youtubei/v1/next', '/youtubei/v1/next',
    ])
    expect(viewer).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does not start without an active engine and discards replies from its previous anonymous transport', async () => {
    ready.mockReturnValue(false)
    expect(() => createPublicSource(signal())).toThrow('Catalogue unavailable')
    ready.mockReturnValue(true)
    const source = createPublicSource(signal())
    const started = Promise.withResolvers<void>()
    const response = Promise.withResolvers<Response>()
    transport.mockImplementationOnce(() => {
      started.resolve()
      return response.promise
    })
    const loading = source.search('same')
    await started.promise
    const fresh = vi.fn<typeof fetch>(async () => answer())
    realm.anonymousFetch = fresh
    response.resolve(answer())
    await expect(loading).rejects.toThrow('Catalogue unavailable')
    await expect(source.search('same')).rejects.toThrow('Catalogue unavailable')
    expect(fresh).not.toHaveBeenCalled()
    await expect(createPublicSource(signal()).search('same')).resolves.toBeDefined()
    expect(fresh).toHaveBeenCalledOnce()
  })

  it('blocks cached pages after shutdown even before the next transport is installed', async () => {
    const source = createPublicSource(signal())
    const { cursor } = await source.search('same')
    const load = () => source.search('same', undefined, cursor)
    await load()
    await load()
    expect(transport).toHaveBeenCalledTimes(2)
    ready.mockReturnValue(false)
    await expect(load()).rejects.toThrow('Catalogue unavailable')
    expect(transport).toHaveBeenCalledTimes(2)
  })

  it('passes cancellation to the transport and withholds an answer even if it ignores cancellation', async () => {
    const stop = new AbortController()
    const source = createPublicSource(stop.signal)
    const started = Promise.withResolvers<void>()
    const response = Promise.withResolvers<Response>()
    transport.mockImplementation(() => {
      started.resolve()
      return response.promise
    })
    const reading = source.search('same')
    await started.promise
    const signal = transport.mock.calls[0]![1]!.signal!
    expect(signal.aborted).toBe(false)
    stop.abort()
    expect(signal.aborted).toBe(true)
    response.resolve(answer())
    await expect(reading).rejects.toMatchObject({ name: 'AbortError' })
    await expect(source.search('same')).rejects.toMatchObject({ name: 'AbortError' })
    expect(() => createPublicSource(stop.signal)).toThrow()
    expect(transport).toHaveBeenCalledOnce()
  })
})
