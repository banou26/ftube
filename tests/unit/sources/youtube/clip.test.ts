import { describe, expect, it } from 'vite-plus/test'

import { createYoutubeSource } from '../../../../src/sources/youtube'

const CLIP = 'UgkxzEYqyqbtoM1QSIjDkTWtIoTDhZtpP1CY'
/* What resolve_url answered for that clip on 2026-12-24, "25 seconds" on youtube.com, without its title and the name of
   whoever made it. */
const RESOLVED = { videoId: 'pir_muTzYM8', params: 'kgMuCiRVZ2t4ekVZcXlxYnRvTTFRU0lqRGtUV3RJb1REaFp0cFAxQ1kQ7LYIGMb9CQ' }

const clipOf = async (payload: unknown) => {
  const asked: string[] = []
  const source = createYoutubeSource({
    fetch: globalThis.fetch,
    createClient: async () => ({ resolveURL: async (url: string) => { asked.push(url); return { payload } } }) as never,
  })
  return { clip: await source.clip(CLIP), asked }
}

describe('a clip by its id (APP-2286)', () => {
  it('is the part of its video that YouTube names', async () => {
    expect(await clipOf(RESOLVED)).toEqual({
      asked: [`https://www.youtube.com/clip/${CLIP}`],
      clip: { videoId: 'pir_muTzYM8', start: 138.092, end: 163.526 },
    })
  })

  it('starts at 0 where YouTube names no start, and is the whole video where it names no part', async () => {
    // field 50, and in it field 3: 30 seconds
    expect((await clipOf({ videoId: 'v', params: 'kgMEGLDqAQ%3D%3D' })).clip).toEqual({ videoId: 'v', start: 0, end: 30 })
    expect((await clipOf({ videoId: 'v' })).clip).toEqual({ videoId: 'v', start: 0, end: 0 })
  })

  it('is none where the address leads to Home, as for one that is gone', async () => {
    expect((await clipOf({ browseId: 'FEwhat_to_watch', params: '0gYCCAY%3D' })).clip).toBeUndefined()
    expect((await clipOf(undefined)).clip).toBeUndefined()
  })
})
