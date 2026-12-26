import { expect, it } from 'vite-plus/test'

import { Parser } from 'youtubei.js'

import { createYoutubeSource } from '../../../../src/sources/youtube'
import phone from '../../fixtures/search-phone.json'

/* search-phone.json is the signed-out search for "lofi hip hop" as an iPhone's browser got it on 2026-12-26, its first
   page and its next, cut to a row each and stripped of tracking. Neither has the header that a computer's have, and
   without which youtubei.js's own reader fails at the next page. */

it('goes on after the first page in a phone\'s browser (APP-2493)', async () => {
  const asked: unknown[] = []
  const actions = {
    execute: async (_path: string, { continuation }: { continuation?: string }) => {
      asked.push(continuation)
      return Parser.parseResponse((continuation ? phone.next : phone.first) as never)
    },
  }
  const source = createYoutubeSource({ fetch: globalThis.fetch, createClient: async () => ({ actions }) as never })
  const first = await source.search('lofi hip hop')
  expect(first.results).toMatchObject([{ kind: 'video', id: 'n61ULEU7CO0' }])
  const next = await source.search('lofi hip hop', undefined, first.cursor)
  expect(next.results).toMatchObject([{ kind: 'video', id: 'AMcVJmb5mvk' }])
  expect(next.cursor).toBeTruthy()
  expect(asked).toEqual([undefined, 'SECOND'])
})
