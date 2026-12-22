import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const hooks = vi.hoisted(() => ({ on: true, load: vi.fn(), post: vi.fn() }))
vi.mock('../../../src/settings', () => ({ getSettings: () => ({ postFinishedVideos: hooks.on }) }))
vi.mock('../../../src/social/live-activity-bridge', () => ({ loadLiveActivitySocial: hooks.load }))

import { postFinished } from '../../../src/social/finished'

const VIDEO = { videoId: 'jNQXAC9IVRw', title: 'Me at the zoo', channelName: 'jawed' }

describe('postFinished', () => {
  beforeEach(() => {
    hooks.on = true
    hooks.post.mockReset().mockResolvedValue({ ok: true, id: 'one' })
    hooks.load.mockReset().mockResolvedValue({ post: hooks.post })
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

  it('does not even load Social for who left it off, or for a video without a title', async () => {
    await postFinished({ ...VIDEO, title: undefined })
    hooks.on = false
    await postFinished(VIDEO)
    expect(hooks.load).not.toHaveBeenCalled()
  })
})
