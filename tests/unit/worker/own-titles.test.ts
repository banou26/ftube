import type { SourceApi, SourceSearchPage, SourceVideo } from '../../../src/sources/types'

import { createSchema, createYoga } from 'graphql-yoga'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import typeDefs from '../../../src/worker/schema.gql?raw'

const video = (id: string): SourceVideo => ({ id, title: `${id} in English`, badges: [] })

type Titles = { id: string, title: string }[]

/** A tab's worker, which knows no title yet, over a source whose searches find the videos named in the words. */
const tab = async (videoTitles: (ids: string[]) => Promise<Titles>) => {
  vi.resetModules()
  const { resolvers } = await import('../../../src/worker/resolvers')
  const asked: string[] = []
  const source = {
    search: async (words: string): Promise<SourceSearchPage> => ({
      results: [
        ...words.split(' ').map(id => ({ kind: 'video' as const, ...video(id) })),
        { kind: 'shelf', title: 'People also watched', videos: [video('shelved')], shorts: [] },
      ],
      refinements: [],
      unwatchedChip: false,
    }),
    videoTitles: (ids: string[]) => {
      asked.push(ids.join(' '))
      return videoTitles(ids)
    },
  } as unknown as SourceApi
  const yoga = createYoga({ schema: createSchema({ typeDefs, resolvers: resolvers as never }), context: { source }, logging: false })
  const ask = async (query: string) => {
    const answer = await yoga.fetch('http://x/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query }),
    })
    const { data, errors } = await answer.json() as { data: Record<string, unknown>, errors?: unknown }
    expect(errors).toBeUndefined()
    return data
  }
  const search = async (words: string) => {
    const { search } = await ask(`{ search(query: "${words}") { results { ... on Video { title } ... on SearchShelf { videos { title } } } } }`) as
      { search: { results: { title: string, videos?: { title: string }[] }[] } }
    return search.results.flatMap(one => one.videos ?? one).map(({ title }) => title)
  }
  return { ask, asked, search }
}

const inFrench = async (ids: string[]) => ids.map(id => ({ id, title: `${id} en français` }))

beforeEach(() => { vi.stubGlobal('navigator', { language: 'fr-FR' }) })
afterEach(() => { vi.unstubAllGlobals() })

describe("the titles of an answer's videos", () => {
  it('are asked for together, and never again in this tab', async () => {
    const { asked, search } = await tab(inFrench)
    expect(await search('a b')).toEqual(['a en français', 'b en français', 'shelved en français'])
    expect(await search('b c')).toEqual(['b en français', 'c en français', 'shelved en français'])
    expect(asked).toEqual(['a b shelved', 'c'])
  })

  it('go together with those of the answers that came while others were asked for', async () => {
    const waiting: (() => void)[] = []
    const { asked, search } = await tab(ids => new Promise(resolve => { waiting.push(() => { void inFrench(ids).then(resolve) }) }))
    const first = search('a')
    await vi.waitFor(() => { expect(asked).toEqual(['a shelved']) })
    const more = ['b', 'c'].map(search)
    await new Promise(resolve => { setTimeout(resolve, 50) })
    expect(asked).toHaveLength(1)
    waiting[0]!()
    await vi.waitFor(() => { expect(asked).toEqual(['a shelved', 'b c']) })
    waiting[1]!()
    expect((await Promise.all([first, ...more])).map(([title]) => title)).toEqual(['a en français', 'b en français', 'c en français'])
  })

  it('stay in English when they cannot be had, and are asked for by the next answer', async () => {
    let refused = true
    const { asked, search } = await tab(async ids => {
      if (refused) throw new Error('HTTP 429')
      return inFrench(ids.filter(id => id !== 'private'))
    })
    expect(await search('a')).toEqual(['a in English', 'shelved in English'])
    refused = false
    expect(await search('a private')).toEqual(['a en français', 'private in English', 'shelved en français'])
    expect(asked).toEqual(['a shelved', 'a private shelved'])
  })

  it('do not hold a page for long, and are there for the next one when they come after all', async () => {
    let come = () => {}
    const { asked, search } = await tab(ids => new Promise(resolve => { come = () => { void inFrench(ids).then(resolve) } }))
    const start = performance.now()
    expect(await search('a')).toEqual(['a in English', 'shelved in English'])
    expect(performance.now() - start).toBeLessThan(3_000)
    come()
    await new Promise(resolve => { setTimeout(resolve) })
    expect(await search('a')).toEqual(['a en français', 'shelved en français'])
    expect(asked).toHaveLength(1)
  })

  it('are not asked for by a browser in English', async () => {
    vi.stubGlobal('navigator', { language: 'en-US' })
    const { asked, ask, search } = await tab(inFrench)
    expect(await search('a')).toEqual(['a in English', 'shelved in English'])
    expect(await ask('{ videoTitles(ids: ["a"]) }')).toEqual({ videoTitles: [null] })
    expect(asked).toEqual([])
  })
})

it('gives titles alone for what is not in an answer, and none for a video that has none', async () => {
  const { ask } = await tab(ids => inFrench(ids.filter(id => id !== 'private')))
  expect(await ask('{ videoTitles(ids: ["a", "private"]) }')).toEqual({ videoTitles: ['a en français', null] })
})
