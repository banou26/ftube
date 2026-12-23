import { describe, expect, it, vi } from 'vite-plus/test'

import type { SourceApi } from '../../../src/sources/types'

import { setSource, sourceApi } from '../../../src/sources/runtime'

// startEngine hands out whichever engine is live, and the dying engine leaves its successor live, like a restarted frame
const engine = vi.hoisted(() => ({ live: undefined as unknown }))
vi.mock('../../../src/engine/client', () => ({ startEngine: async () => engine.live }))

const restartDuring = (method: keyof SourceApi, result: unknown = { items: [] }) => {
  const replayed: unknown[][] = []
  const next = {
    [method]: async (...args: unknown[]) => {
      replayed.push(args)
      return result
    },
  }
  const dying = {
    [method]: async () => {
      engine.live = next
      throw new Error('yt-client: frame API is closed')
    },
  }
  engine.live = dying
  setSource(dying as unknown as SourceApi)
  return replayed
}

const TAIL = 'CONTINUATION_REQUEST_TYPE_WATCH_NEXT'

const COMMENT_READS = {
  comments: ['abc', undefined, `youtube:comments:abc:TOP:k3j2f1.2|${TAIL}|PAGE_abc-2`],
  postComments: ['post', 'UC1', undefined, `youtube:post-comments:post:TOP:k3j2f1.3|${TAIL}|PAGE_post-2`],
  commentReplies: [`youtube:replies:abc-1-3:k3j2f1.4|${TAIL}|REPLIES_abc-1-3`],
} satisfies Partial<Record<keyof SourceApi, unknown[]>>

describe('source calls across an engine restart', () => {
  it('replays a superseded account check once and returns the new engine’s answer', async () => {
    const replacement = { signedIn: true, name: 'Viewer', accounts: [] }
    const replayed = restartDuring('session', replacement)
    await expect(sourceApi.session()).resolves.toEqual(replacement)
    expect(replayed).toEqual([[]])
  })

  for (const [method, args] of Object.entries(COMMENT_READS)) {
    it(`replays ${method} with a cursor on the new engine, which reopens the cursor`, async () => {
      const replayed = restartDuring(method as keyof SourceApi)
      const call = sourceApi[method as keyof typeof COMMENT_READS] as (...call: unknown[]) => Promise<unknown>
      await expect(call(...args)).resolves.toEqual({ items: [] })
      expect(replayed).toEqual([args])
    })
  }

  it('still refuses to replay a feed page whose cursor the new engine cannot open', async () => {
    const replayed = restartDuring('home')
    await expect(sourceApi.home(undefined, 'youtube:home:k3j2f1.5')).rejects.toThrow('continuation expired after engine restart')
    expect(replayed).toEqual([])
  })
})

it('lists the playlists of YouTube or its own by what the session answered last, and never its own while a sign-in waits for its session', async () => {
  const account = { items: [{ id: 'PL1', title: 'Bread' }] }
  for (const signedIn of [true, false]) {
    const api = { session: async () => ({ signedIn, accounts: [] }), playlists: async () => account } as unknown as SourceApi
    engine.live = api
    setSource(api)
    await sourceApi.session()
    expect(await sourceApi.playlists()).toEqual(signedIn ? account : { items: [expect.objectContaining({ id: 'WL' })] })
  }
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'yt-client:signed-in' ? '1' : null })
  expect(await sourceApi.playlists()).toEqual(account)
  vi.unstubAllGlobals()
})
