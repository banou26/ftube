import { describe, expect, it, vi } from 'vite-plus/test'
import { YTNodes } from 'youtubei.js'

import { createYoutubeSource } from '../../../../src/sources/youtube'
import { normalizeNotification } from '../../../../src/sources/youtube/normalize'
import { notificationTarget, rememberNotificationTargets } from '../../../../src/sources/youtube/notification-target'

const creator = 'UC' + 'a'.repeat(22)
const second = 'UC' + 'b'.repeat(22)
const videoId = 'AbCdEf-gh_9'

describe('structured notification destinations', () => {
  it('reads the linked creator and exact live target from a parsed notification, independently of the words', () => {
    const alert = new YTNodes.Notification({
      notificationId: 'notice',
      shortMessage: { runs: [{ text: '新しい投稿', navigationEndpoint: { browseEndpoint: { browseId: creator } } }] },
      sentTimeText: { simpleText: '今' },
      navigationEndpoint: {
        commandMetadata: { webCommandMetadata: { url: `/live/${videoId}` } },
        watchEndpoint: { videoId },
      },
    })
    expect(normalizeNotification(alert)).toMatchObject({
      id: 'notice', channelId: creator, videoId, contentType: 'LIVESTREAM', message: '新しい投稿',
    })
  })

  it('can read a creator from the existing preference command without invoking any endpoint', () => {
    const call = vi.fn()
    const params = encodeURIComponent(btoa(String.fromCharCode(10, 24) + creator))
    const endpoint = { name: 'modifyChannelNotificationPreferenceEndpoint', payload: { params }, call }
    const item = { endpoint: { metadata: { url: '/post/Ug-example' } }, menu: { items: [{ endpoint }] } }
    expect(notificationTarget(item)).toMatchObject({ channelId: creator, contentType: 'POST' })
    expect(call).not.toHaveBeenCalled()
    expect(notificationTarget({ ...item, menu: { items: [{ endpoint: { ...endpoint, name: 'otherEndpoint' } }] } }).channelId).toBeUndefined()
    expect(notificationTarget({ ...item, menu: { items: [{ endpoint: { ...endpoint, payload: { params: '%bad' } } }] } }).channelId).toBeUndefined()
  })

  it('does not guess a video type from an opaque watch target, title, thumbnail or conflicting channel IDs', () => {
    const copy = { short_message: { text: `${creator} uploaded ${videoId}` }, video_thumbnails: [{ url: '/live/abc' }] }
    expect(notificationTarget(copy)).toMatchObject({ videoId: undefined, channelId: undefined, contentType: undefined })
    const watch = { endpoint: { payload: { videoId } } }
    expect(notificationTarget({ ...copy, ...watch }).contentType).toBeUndefined()
    expect(notificationTarget({
      endpoint: { payload: { videoId, channelId: second, isLive: false } },
      short_message: { runs: [{ endpoint: { payload: { browseId: creator } } }] },
    }).channelId).toBeUndefined()
    expect(notificationTarget({ endpoint: { metadata: { url: `https://unrelated.example/live/${videoId}` } } }).videoId).toBeUndefined()
    expect(notificationTarget({ endpoint: { metadata: { url: `/watch?v=${videoId}&lc=comment` } } }).contentType).toBe('OTHER')
  })

  it('matches only exact previously loaded subscription targets and bounds the in-memory index', () => {
    const known = new Map()
    const channel = { id: creator, name: 'Creator' }
    const video = { id: videoId, title: 'Recording', channel, badges: [], durationSeconds: 65 }
    rememberNotificationTargets(known, {
      items: [video, { ...video, id: 'stream', isLive: true }, { ...video, id: 'future', isUpcoming: true }],
      posts: [{ id: 'post', author: channel, text: 'An update' }],
      playlists: [],
    })
    const target = (videoId: string) => notificationTarget({ endpoint: { payload: { videoId } } }, known)
    expect(target(videoId)).toMatchObject({ channelId: creator, contentType: 'VIDEO' })
    expect(target('stream')).toMatchObject({ channelId: creator, contentType: 'LIVESTREAM' })
    expect(target('future').contentType).toBeUndefined()
    expect(target('future').channelId).toBeUndefined()
    expect(notificationTarget({ endpoint: { payload: { postId: 'post' } } }, known)).toMatchObject({ channelId: creator, contentType: 'POST' })
    rememberNotificationTargets(known, { items: Array.from({ length: 510 }, (_, i) => ({ ...video, id: String(i) })), playlists: [] })
    expect(known.size).toBe(500)
    expect(target(videoId).channelId).toBeUndefined()
  })

  it('rejects an explicitly refused native preference without claiming the new level', async () => {
    const setNotificationPreferences = vi.fn(async () => ({ success: false }))
    const source = createYoutubeSource({
      fetch: globalThis.fetch,
      createClient: async () => ({ session: { logged_in: true }, interact: { setNotificationPreferences } }) as never,
    })
    await expect(source.setNotificationLevel(creator, 'NONE')).rejects.toThrow('notification preference was refused')
    expect(setNotificationPreferences).toHaveBeenCalledExactlyOnceWith(creator, 'NONE')
  })
})
