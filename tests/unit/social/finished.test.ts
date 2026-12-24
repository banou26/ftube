import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const hooks = vi.hoisted(() => ({ access: vi.fn(), load: vi.fn(), post: vi.fn() }))
vi.mock('../../../src/social/live-activity-bridge', () => ({ loadLiveActivitySocial: hooks.load }))

import { postFinished } from '../../../src/social/finished'

const VIDEO = { videoId: 'jNQXAC9IVRw', title: 'Me at the zoo', channelName: 'jawed' }

describe('postFinished', () => {
  beforeEach(() => {
    hooks.access.mockReset().mockResolvedValue({ ready: true, posts: ['watched'], activity: false, asked: [] })
    hooks.post.mockReset().mockResolvedValue({ ok: true, id: 'one' })
    hooks.load.mockReset().mockResolvedValue({ access: hooks.access, post: hooks.post })
  })

  it('posts the video with its title, channel, link and picture', async () => {
    await postFinished(VIDEO)
    expect(hooks.post.mock.calls).toEqual([[{
      kind: 'watched',
      title: 'Me at the zoo',
      detail: 'jawed',
      link: 'https://youtube.fkn.app/watch?v=jNQXAC9IVRw',
      image: 'https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg',
      subject: 'jNQXAC9IVRw',
    }]])
  })

  it('tells Social of no video without a yes there, and asks nothing for a video without a title', async () => {
    await postFinished({ ...VIDEO, title: undefined })
    expect(hooks.load).not.toHaveBeenCalled()
    for (const access of [
      { ready: true, posts: [], activity: true, asked: ['posts'] },
      { ready: true, posts: ['started'], activity: true, asked: [] },
      ...['signed-out', 'locked', 'setup', 'unavailable'].map(reason => ({ ready: false, reason })),
    ]) {
      hooks.access.mockResolvedValue(access)
      await postFinished(VIDEO)
    }
    expect(hooks.access).toHaveBeenCalledTimes(6)
    expect(hooks.post).not.toHaveBeenCalled()
  })
})
