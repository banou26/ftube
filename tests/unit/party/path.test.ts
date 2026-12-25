import { inviteFromHash } from '@banou/watch-together/invite'
import { describe, expect, it } from 'vite-plus/test'

import { inviteLink, normalizePartyPath, sanitizePath, videoIdOfPath } from '../../../src/party/path'

describe('the pages a party can be on', () => {
  it('sanitizes route paths and rejects external URLs, control chars, and /party', () => {
    expect(sanitizePath('/watch?v=dQw4w9WgXcQ')).toBe('/watch?v=dQw4w9WgXcQ')
    expect(sanitizePath('/results?search_query=music')).toBe('/results?search_query=music')
    expect(sanitizePath('//evil.invalid/watch')).toBeUndefined()
    expect(sanitizePath('https://youtube.com/watch')).toBeUndefined()
    expect(sanitizePath('/watch\\x')).toBeUndefined()
    expect(sanitizePath('/watch\nfoo')).toBeUndefined()
    expect(sanitizePath('/party')).toBeUndefined()
    expect(sanitizePath('/party?foo=1')).toBeUndefined()
    expect(sanitizePath('/party/sub')).toBeUndefined()
  })

  it('strips watch t= params during normalization and extracts video IDs', () => {
    expect(normalizePartyPath('/watch', 'v=abc&t=42s&list=PL1')).toBe('/watch?v=abc&list=PL1')
    expect(normalizePartyPath('/watch', '?v=abc&t=12')).toBe('/watch?v=abc')
    expect(normalizePartyPath('/party', '')).toBeUndefined()
    expect(normalizePartyPath('/results', 'search_query=cats')).toBe('/results?search_query=cats')
    expect(videoIdOfPath('/watch?v=abc&list=PL1')).toBe('abc')
    expect(videoIdOfPath('/results?v=abc')).toBeUndefined()
    expect(videoIdOfPath(undefined)).toBeUndefined()
  })
})

describe('the link that invites to a party', () => {
  const ORIGIN = 'https://ftube.fkn.app'
  const KEY = 'k'.repeat(43)

  it('names the video for a server, and keeps the invite from it', () => {
    const link = new URL(inviteLink(ORIGIN, `${KEY}.${ORIGIN}/room-1`, 'dQw4w9WgXcQ'))
    expect(`${link.pathname}${link.search}`).toBe('/party?v=dQw4w9WgXcQ')
    expect(link.hash).toBe(`#${KEY}.room-1`)
    expect(inviteFromHash(link.hash, ORIGIN)).toBe(`${KEY}.${ORIGIN}/room-1`)
    // nowhere for a party to go, so whoever opens it waits for the host's page
    expect(normalizePartyPath(link.pathname, link.search)).toBeUndefined()
  })

  it('is as it always was without a video', () => {
    expect(inviteLink(ORIGIN, `${KEY}.${ORIGIN}/room-1`)).toBe(`${ORIGIN}/party#${KEY}.room-1`)
  })
})
