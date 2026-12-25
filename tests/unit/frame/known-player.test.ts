import type { Types } from 'youtubei.js/web'

import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

const DAY = 86_400_000

// a file as YouTube's is, with two functions of it that sign
const { FILE, RECIPE, SCRIPT } = await vi.hoisted(async () => {
  const { createHash } = await import('node:crypto')
  const [turn, sign] = ['text=>text.split("").reverse().join("")', 'text=>T(text)+"!"']
  const FILE = `(function(){var a=1;T=${turn};${'b();'.repeat(9)}S=${sign}})()`
  const placeOf = (text: string) => [FILE.indexOf(text), FILE.indexOf(text) + text.length] as [number, number]
  const parts = [[placeOf(turn)[0] - 2, placeOf(turn)[1]], placeOf(sign)]
  const SCRIPT = `const T = ${turn};const S = ${sign};`
  return {
    FILE,
    SCRIPT,
    RECIPE: {
      playerId: 'abcd1234',
      signatureTimestamp: 20810,
      file: 'https://www.youtube.com/s/player/abcd1234/base.js',
      parts,
      code: ['const T = ', [0, 2, 2 + turn.length], ';const S = ', [1, 0, sign.length], ';'],
      hash: createHash('sha256').update(SCRIPT).digest('base64'),
    },
  }
})

vi.mock('../../../src/frame/known-player.json', () => ({ default: RECIPE }))

const createCache = () => {
  const kept = new Map<string, ArrayBuffer>()
  return {
    kept,
    cache: {
      cache_dir: '',
      get: async (key: string) => kept.get(key),
      set: async (key: string, value: ArrayBuffer) => { kept.set(key, value) },
      remove: async (key: string) => { kept.delete(key) },
    } satisfies Types.ICache,
  }
}

// as YouTube does, which counts the bytes of the packed file unless it is asked for the plain one
const answer = (file: string) => vi.fn(async (_: RequestInfo | URL, init?: RequestInit) => {
  const headers = new Headers(init?.headers)
  if (headers.get('accept-encoding') !== 'identity') return new Response(null, { status: 416 })
  const [from, to] = headers.get('range')!.match(/^bytes=(\d+)-(\d+)$/)!.slice(1).map(Number)
  return new Response(file.slice(from, to! + 1), { status: 206 })
})

beforeEach(() => {
  vi.resetModules()
  vi.setSystemTime(RECIPE.signatureTimestamp * DAY)
})
afterEach(() => vi.useRealTimers())

it('is the one to ask with for 21 days from its own day, and not once YouTube refused a player here', async () => {
  const { clearLastPlayer } = await import('../../../src/engine/last-player')
  const { knownPlayer } = await import('../../../src/frame/known-player')
  vi.setSystemTime((RECIPE.signatureTimestamp + 21) * DAY)
  expect(knownPlayer()).toBeUndefined()
  vi.setSystemTime((RECIPE.signatureTimestamp + 20.9) * DAY)
  expect(knownPlayer()).toMatchObject({ playerId: 'abcd1234', signatureTimestamp: 20810 })
  clearLastPlayer()
  expect(knownPlayer()).toBeUndefined()
})

it('is put together from the parts of its file that sign, and kept', async () => {
  const { loadKnownPlayer } = await import('../../../src/frame/known-player')
  const { cache } = createCache()
  const fetch = answer(FILE)
  const player = await loadKnownPlayer('abcd1234', fetch, cache)
  expect(player).toMatchObject({ player_id: 'abcd1234', signature_timestamp: 20810, data: { output: SCRIPT } })
  expect(fetch).toHaveBeenCalledTimes(2)
  expect((await loadKnownPlayer('abcd1234', fetch, cache))?.data?.output).toBe(SCRIPT)
  expect(await loadKnownPlayer('dcba4321', fetch, cache)).toBeUndefined()
  expect(fetch).toHaveBeenCalledTimes(2)
})

it.each([
  ['refuses a part', vi.fn(async () => new Response(null, { status: 429 }))],
  ['sends the whole file for a part', vi.fn(async () => new Response(FILE))],
  ['has another file there', answer(FILE.replace('reverse', 'inverse'))],
])('is none where YouTube %s', async (_, fetch) => {
  const { loadKnownPlayer } = await import('../../../src/frame/known-player')
  const { cache, kept } = createCache()
  await expect(loadKnownPlayer('abcd1234', fetch, cache)).rejects.toThrow("youtube: these are not the player's parts")
  expect(kept.size).toBe(0)
})

it("holds names and places of YouTube's file, and none of its code", async () => {
  const { default: real } = await vi.importActual<{ default: { parts: number[][], code: (string | number[])[] } }>('../../../src/frame/known-player.json')
  const between = real.code.filter(piece => typeof piece === 'string').slice(1, -1)
  expect(between.length).toBeGreaterThan(20)
  for (const text of between) expect(text).toMatch(/^;\n {2}(?:var )?[\w$.]+ = $/)
  for (const [part, from, to] of real.code.filter(piece => typeof piece !== 'string')) {
    expect(from!).toBeLessThan(to!)
    expect(to!).toBeLessThanOrEqual(real.parts[part!]![1]! - real.parts[part!]![0]!)
  }
})
