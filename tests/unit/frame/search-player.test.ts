import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { Player } from 'youtubei.js/web'

import { searchPlayer } from '../../../src/frame/search-player'

vi.mock('../../../src/engine/line', () => ({ bringFile: async () => {} }))

// the parts of YouTube's program that the search looks for
const PROGRAM = `var _yt_player={};(function(g){var window=this;
g.U=function(a){this.url=a};g.U.prototype.set=function(a,b){this[a]=b;return this};
var turn=function(a){return a.split("").reverse().join("")};
var sign=function(a,b="",c=""){a=new g.U(a);a.set("alr","yes");c&&a.set(b,turn(c));return a};
var time=function(){return{playbackContext:{signatureTimestamp:20811}}};
})(_yt_player);`

const asked: string[] = []
const fetchProgram = (async (url: string | URL) => {
  asked.push(String(url))
  return new Response(PROGRAM)
}) as typeof fetch

const createCache = () => {
  const kept = new Map<string, ArrayBuffer>()
  return {
    cache_dir: '',
    get: async (key: string) => kept.get(key),
    set: async (key: string, value: ArrayBuffer) => void kept.set(key, value),
    remove: async (key: string) => void kept.delete(key),
  }
}

let running = 0

describe("the search through YouTube's player program", () => {
  beforeEach(async () => {
    vi.resetModules()
    asked.length = 0
    let search!: (event: { data: unknown }) => void
    let answer!: (data: unknown) => void
    vi.stubGlobal('addEventListener', (_type: string, listener: typeof search) => { search = listener })
    vi.stubGlobal('postMessage', (data: unknown) => answer(data))
    await import('../../../src/frame/player.worker')
    vi.stubGlobal('Worker', class {
      onmessage?: (event: { data: unknown }) => void
      onerror?: (error: unknown) => void
      constructor () { running += 1 }
      terminate () { running -= 1 }
      postMessage (data: unknown) {
        answer = found => this.onmessage?.({ data: structuredClone(found) })
        try {
          search({ data })
        } catch (error) {
          this.onerror?.(error)
        }
      }
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('finds in a worker what the library finds on the page, and keeps it', async () => {
    const own = await Player.create(undefined, fetchProgram, undefined, 'e03ac44d')
    const cache = createCache()
    expect(await searchPlayer('e03ac44d', fetchProgram, cache)).toEqual(own)
    expect(own.signature_timestamp).toBe(20811)
    expect(asked).toEqual([asked[0], asked[0]])
    expect(await searchPlayer('e03ac44d', fetchProgram, cache)).toEqual(own)
    expect(asked).toHaveLength(2)
    expect(running).toBe(0)
  })

  it('fails where the answer is no program, leaves no worker behind, and keeps nothing of it', async () => {
    const cache = createCache()
    // nothing and one word are programs too, in which there is nothing to find
    for (const [body, status] of [['<!doctype html><title>404</title>', 200], ['', 503], ['Forbidden', 403]] as const) {
      await expect(searchPlayer('e03ac44d', async () => new Response(body, { status }), cache), String(status)).rejects.toBeDefined()
    }
    expect(running).toBe(0)
    await searchPlayer('e03ac44d', fetchProgram, cache)
    expect(asked).toHaveLength(1)
  })
})
