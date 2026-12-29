import { inviteFromHash } from '@banou/watch-together/invite'
import { describe, expect, it } from 'vite-plus/test'

import { ROOM_NAME } from '../../party-state'
import { inviteLink, partyPath, videoIdOfPath } from '../../../src/party/path'

describe('the pages a party can be on', () => {
  it.each(['/watch?v=dQw4w9WgXcQ', '/watch?v=dQw4w9WgXcQ&list=PL1&index=3', '/watch?v=dQw4w9WgXcQ&start=10&end=20.5', '/shorts/dQw4w9WgXcQ'])('are those of a video and of a Short: %s', (page) => {
    expect(partyPath(page)).toBe(page)
  })

  it.each([
    '/', '/results?search_query=a+present', '/playlist?list=PL1', '/channel/UC1', '/@someone', '/feed/subscriptions', '/feed/history', '/settings', '/party', '/party?v=dQw4w9WgXcQ',
    // the way to such a page
    '/shorts', '/shorts/', '/watch', '/watch?v=', '/watch?list=PL1', '/embed/dQw4w9WgXcQ',
    // what somebody could send
    '//evil.invalid/watch?v=dQw4w9WgXcQ', 'https://evil.invalid/watch?v=dQw4w9WgXcQ', '/watch\\?v=dQw4w9WgXcQ', '/shorts/../settings', '/shorts//evil.invalid', `/watch?v=${'a'.repeat(1_024)}`, '', undefined, 7,
  ])('are no others: %s', (page) => {
    expect(partyPath(page)).toBeUndefined()
  })

  it('are written in one way, without the place in the video or where a link came from', () => {
    expect(partyPath('/watch?v=abc&t=42s&list=PL1')).toBe('/watch?v=abc&list=PL1')
    expect(partyPath('/watch?si=somebody&list=PL1&v=abc&pp=x')).toBe('/watch?v=abc&list=PL1')
    expect(partyPath('/shorts/abc?t=3')).toBe('/shorts/abc')
    expect(partyPath('/watch?v=a\nb&list=%2F%2Fc')).toBe('/watch?v=a%0Ab&list=%2F%2Fc')
  })

  it('name the video of a watch page', () => {
    expect(videoIdOfPath('/watch?v=abc&list=PL1')).toBe('abc')
    expect(videoIdOfPath('/shorts/abc')).toBeUndefined()
    expect(videoIdOfPath('/results?v=abc')).toBeUndefined()
    expect(videoIdOfPath(undefined)).toBeUndefined()
  })
})

describe('the link that invites to a party', () => {
  const ORIGIN = 'https://ftube.fkn.app'
  const KEY = 'k'.repeat(43)

  it('names the video for a server, and keeps the invite from it', () => {
    const link = new URL(inviteLink(ORIGIN, `${KEY}.${ORIGIN}/${ROOM_NAME}`, 'dQw4w9WgXcQ'))
    expect(`${link.pathname}${link.search}`).toBe('/party?v=dQw4w9WgXcQ')
    expect(link.hash).toBe(`#${KEY}.${ROOM_NAME}`)
    expect(inviteFromHash(link.hash, ORIGIN)).toBe(`${KEY}.${ORIGIN}/${ROOM_NAME}`)
    // nowhere for a party to go, so whoever opens it waits for the host's page
    expect(partyPath(`${link.pathname}${link.search}`)).toBeUndefined()
  })

  it('is as it always was without a video', () => {
    expect(inviteLink(ORIGIN, `${KEY}.${ORIGIN}/${ROOM_NAME}`)).toBe(`${ORIGIN}/party#${KEY}.${ROOM_NAME}`)
  })
})
