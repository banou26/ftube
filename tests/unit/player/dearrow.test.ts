import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  cleanDeArrowTitle,
  clearDeArrowCache,
  deArrowThumbnailUrl,
  fetchDeArrowBranding,
  isDeArrowShowingOriginal,
  parseDeArrowBranding,
  toggleDeArrowOriginal,
} from '../../../src/player/dearrow'
import { hashPrefix } from '../../../src/player/sponsorblock'

describe('cleanDeArrowTitle', () => {
  it('removes formatting > markers at start or after spaces while preserving inner comparisons', () => {
    expect(cleanDeArrowTitle('  >How >Computers >Work  ')).toBe('How Computers Work')
    expect(cleanDeArrowTitle('10 > 5 in >Python')).toBe('10 > 5 in Python')
    expect(cleanDeArrowTitle('Just a normal title')).toBe('Just a normal title')
  })
})

describe('parseDeArrowBranding', () => {
  it('picks locked entries over higher-voted unlocked entries', () => {
    const parsed = parseDeArrowBranding({
      dQw4w9WgXcQ: {
        titles: [
          { title: 'Unlocked higher votes', original: false, votes: 10, locked: false },
          { title: '>Official >Music Video', original: false, votes: 1, locked: true },
        ],
        thumbnails: [
          { timestamp: null, original: true, votes: 9, locked: false },
          { timestamp: 3.92349, original: false, votes: 2, locked: true },
        ],
      },
    }, 'dQw4w9WgXcQ')

    expect(parsed).toEqual({
      title: 'Official Music Video',
      thumbnailTimestamp: 3.92349,
      thumbnailUrl: deArrowThumbnailUrl('dQw4w9WgXcQ', 3.92349),
    })
  })

  it('ignores negative-vote submissions and stops at original: true without falling through', () => {
    const parsed = parseDeArrowBranding({
      abc12345678: {
        titles: [
          { title: 'Downvoted suggestion', original: false, votes: -2, locked: false },
          { title: 'Ignored because original', original: true, votes: 5, locked: false },
          { title: 'Lower ranked alternative', original: false, votes: 1, locked: false },
        ],
        thumbnails: [
          { timestamp: 12, original: false, votes: -1, locked: false },
          { timestamp: 4.5, original: false, votes: 3, locked: false },
        ],
      },
    }, 'abc12345678')

    expect(parsed).toEqual({
      thumbnailTimestamp: 4.5,
      thumbnailUrl: deArrowThumbnailUrl('abc12345678', 4.5),
    })
  })

  it('returns null on missing video, malformed payloads, or empty title and thumbnail results', () => {
    expect(parseDeArrowBranding(null, 'dQw4w9WgXcQ')).toBeNull()
    expect(parseDeArrowBranding([], 'dQw4w9WgXcQ')).toBeNull()
    expect(parseDeArrowBranding({}, 'dQw4w9WgXcQ')).toBeNull()
    expect(parseDeArrowBranding({
      dQw4w9WgXcQ: {
        titles: [{ title: '   ', original: false, votes: 1, locked: false }],
        thumbnails: [{ timestamp: null, original: true, votes: 1, locked: false }],
      },
    }, 'dQw4w9WgXcQ')).toBeNull()
  })
})

describe('fetchDeArrowBranding and original overrides', () => {
  afterEach(() => {
    clearDeArrowCache()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('deduplicates concurrent and repeated prefix fetches and caches 404 responses', async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (input.endsWith(await hashPrefix('dQw4w9WgXcQ'))) {
        return new Response(JSON.stringify({
          dQw4w9WgXcQ: {
            titles: [{ title: 'Never gonna give you up', original: false, votes: 2, locked: true }],
            thumbnails: [],
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response('{}', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const [a, b] = await Promise.all([
      fetchDeArrowBranding('dQw4w9WgXcQ'),
      fetchDeArrowBranding('dQw4w9WgXcQ'),
    ])
    expect(a).toEqual({ title: 'Never gonna give you up' })
    expect(b).toEqual({ title: 'Never gonna give you up' })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const cached = await fetchDeArrowBranding('dQw4w9WgXcQ')
    expect(cached).toEqual({ title: 'Never gonna give you up' })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    expect(await fetchDeArrowBranding('notfound123')).toBeNull()
    expect(await fetchDeArrowBranding('notfound123')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('backs off briefly on 5xx errors and recovers once backoff expires', async () => {
    let now = 1_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    let calls = 0
    const fetchMock = vi.fn(async () => {
      calls += 1
      if (calls === 1) return new Response('upstream error', { status: 500 })
      return new Response(JSON.stringify({
        retryvid001: {
          titles: [{ title: 'Recovered title', original: false, votes: 1, locked: false }],
          thumbnails: [],
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    vi.stubGlobal('fetch', fetchMock)

    expect(await fetchDeArrowBranding('retryvid001')).toBeNull()
    expect(await fetchDeArrowBranding('retryvid001')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    now += 31_000
    expect(await fetchDeArrowBranding('retryvid001')).toEqual({ title: 'Recovered title' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('toggles per-video original display cleanly and clears on cache reset', () => {
    expect(isDeArrowShowingOriginal('vid1')).toBe(false)
    expect(toggleDeArrowOriginal('vid1')).toBe(true)
    expect(isDeArrowShowingOriginal('vid1')).toBe(true)
    clearDeArrowCache()
    expect(isDeArrowShowingOriginal('vid1')).toBe(false)
  })
})
