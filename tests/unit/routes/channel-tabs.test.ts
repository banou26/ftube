import { describe, expect, it } from 'vite-plus/test'

import { channelPlace } from '../../../src/routes/channel-tabs'

/* youtube.com's channel addresses, measured signed out on 2026-11-10: a tab opens at /@handle/<word> (Home at
   /featured, Live at /streams, Posts at /posts), under the /channel/, /c/ and /user/ addresses too. */

const place = (address: string, hideShorts = false) => {
  const { pathname, search, hash } = new URL(address, 'https://youtube.fkn.app')
  const [, base, word] = /^(\/@[^/]+|\/(?:channel|c|user)\/[^/]+)(?:\/(.+))?$/.exec(pathname)!
  return channelPlace({ base: base!, word, search, hash, hideShorts })
}

describe('a channel\'s address', () => {
  it.each([
    ['/@Blender', undefined],
    ['/@Blender/videos', 'VIDEOS'],
    ['/@Blender/streams', 'LIVE'],
    ['/@Blender/featured', 'HOME'],
    ['/@Blender/channels', 'CHANNELS'],
    ['/@Blender/about', 'ABOUT'],
    ['/@Blender/store', 'STORE'],
    ['/@Blender/search?query=donut', 'SEARCH'],
    ['/channel/UCBJycsmduvYEL83R_U4JriQ/videos', 'VIDEOS'],
    ['/c/mkbhd/shorts', 'SHORTS'],
    // pages of their own: the first moves on to Posts when the channel has no community
    ['/@Blender/community', 'community'],
    ['/@Blender/live', 'live'],
  ])('%s opens in place', (address, tab) => {
    expect(place(address)).toEqual({ tab })
  })

  it.each([
    ['/@Blender?tab=VIDEOS', '/@Blender/videos'],
    ['/@Blender?tab=LIVE', '/@Blender/streams'],
    ['/@Blender?tab=COMMUNITY', '/@Blender/posts'],
    ['/@Blender?tab=ABOUT', '/@Blender/about'],
    ['/@Blender?tab=CHANNELS', '/@Blender/channels'],
    ['/@Blender?tab=HOME', '/@Blender/featured'],
    ['/@Blender?tab=VIDEOS&sort=Popular', '/@Blender/videos?sort=Popular'],
    ['/@Blender?tab=SEARCH&query=donut#top', '/@Blender/search?query=donut#top'],
    ['/@Blender?tab=nonsense', '/@Blender'],
    ['/@Blender/live?tab=VIDEOS', '/@Blender/videos'],
    ['/@Blender/Videos?sort=Popular', '/@Blender/videos?sort=Popular'],
    ['/@khanacademy/playables', '/@khanacademy/featured'],
    ['/channel/UCBJycsmduvYEL83R_U4JriQ?tab=VIDEOS', '/channel/UCBJycsmduvYEL83R_U4JriQ/videos'],
    ['/user/marquesbrownlee?tab=PLAYLISTS', '/user/marquesbrownlee/playlists'],
  ])('%s moves on to %s', (address, redirect) => {
    expect(place(address)).toEqual({ redirect })
  })

  it('names no tab with another word', () => {
    expect(place('/@Blender/nonsense')).toBeUndefined()
  })

  it('leads to the channel itself where Shorts are hidden', () => {
    expect(place('/@mkbhd/shorts?sort=Popular', true)).toEqual({ redirect: '/@mkbhd?sort=Popular' })
    expect(place('/@mkbhd?tab=SHORTS', true)).toEqual({ redirect: '/@mkbhd' })
    expect(place('/@mkbhd/videos', true)).toEqual({ tab: 'VIDEOS' })
  })
})
