import type { Access, LiveActivity } from '@banou/social'
import type { LiveActivityPlaybackTarget, WatchLiveActivitySettings } from '../../../src/social/live-activity'
import type { LiveActivitySettings } from '../../../src/social/live-activity-settings'

import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  ACCESS_AGAIN_MS,
  buildWatchLiveActivity,
  createWatchLiveActivityController,
  FTUBE_DISCORD_APPLICATION_ID,
  PAUSED_FOR_MS,
  shouldShareLiveActivity,
} from '../../../src/social/live-activity'
import { cloneDefaultLiveActivitySettings } from '../../../src/social/live-activity-settings'

const ALLOWED: Access = { ready: true, posts: [], activity: true, asked: [] }
const NOTHING: Access = { ready: true, posts: [], activity: false, asked: [] }
const ASKED: Access = { ready: true, posts: [], activity: false, asked: ['activity'] }
const UNREADY = ['signed-out', 'locked', 'setup', 'unavailable'] as const

const flushMicrotasks = async (turns = 6) => {
  for (let i = 0; i < turns; i += 1) await Promise.resolve()
}

/**
 * `@banou/social` as a bound player reaches it: each set that reaches Social in order, an activity or nothing as null,
 * where a session showing nothing sends no null, as the library's does; the sessions made and ended; the loads of the
 * library; and the access, told to each listener in a microtask as the library reads it, then at each `tell`, and read
 * with `access` (counted in `reads`) as it stands, which `answer` changes without telling anyone, as Social coming back
 * does.
 */
const fakeSocial = (first: Access = ALLOWED) => {
  const listeners = new Set<(access: Access) => void>()
  const state = { access: first, sets: [] as (LiveActivity | null)[], sessions: 0, ended: 0, listens: 0, reads: 0, loads: 0 }
  const calls = {
    activity: () => {
      state.sessions++
      let shows = false
      let over = false
      const set = (activity: LiveActivity | null) => {
        if (over || (activity === null && !shows)) return
        shows = activity !== null
        state.sets.push(activity)
      }
      return {
        set,
        end: () => {
          if (over) return
          set(null)
          over = true
          state.ended++
        },
      }
    },
    onAccess: (listener: (access: Access) => void) => {
      state.listens++
      listeners.add(listener)
      queueMicrotask(() => {
        if (listeners.has(listener)) listener(state.access)
      })
      return () => {
        listeners.delete(listener)
      }
    },
    access: async () => {
      state.reads++
      return state.access
    },
  }
  return Object.assign(state, {
    loadSocial: async () => {
      state.loads++
      return calls
    },
    listening: () => listeners.size,
    answer: (access: Access) => {
      state.access = access
    },
    tell: (access: Access) => {
      state.access = access
      for (const listener of listeners) listener(access)
    },
  })
}

const settingsStore = (initial: WatchLiveActivitySettings = { shareLiveActivity: true }) => {
  let current = initial
  const listeners = new Set<(settings: WatchLiveActivitySettings) => void>()
  return {
    get: () => current,
    subscribe: (listener: (settings: WatchLiveActivitySettings) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set: (next: WatchLiveActivitySettings) => {
      current = next
      for (const listener of listeners) listener(next)
    },
    subscribers: () => listeners.size,
  }
}

const options = (patch: Partial<LiveActivitySettings> = {}): LiveActivitySettings => ({ ...cloneDefaultLiveActivitySettings(), ...patch })

const META = {
  videoId: 'dQw4w9WgXcQ',
  title: 'First Video',
  channelName: 'Channel One',
  channelId: 'UC1',
}

const playerOf = (over: Partial<LiveActivityPlaybackTarget> = {}) => ({
  paused: false,
  ended: false,
  currentTime: 10,
  duration: 180,
  playbackRate: 1,
  ...over,
})

const setup = (first: Access = ALLOWED, initial?: WatchLiveActivitySettings) => {
  let now = 1_700_000_000_000
  const social = fakeSocial(first)
  const settings = settingsStore(initial)
  const controller = createWatchLiveActivityController({
    loadSocial: social.loadSocial,
    getSettings: settings.get,
    subscribeSettings: settings.subscribe,
    now: () => now,
  })
  return {
    social,
    settings,
    controller,
    advance: (ms: number) => {
      now += ms
    },
  }
}

const positions = (sets: readonly (LiveActivity | null)[]) => sets.map(activity => activity?.playback?.position ?? null)

afterEach(() => {
  vi.useRealTimers()
})

describe('buildWatchLiveActivity', () => {
  it('builds a video with its links on youtube.fkn.app, the channel and its picture, the thumbnail, and playback in seconds', () => {
    expect(buildWatchLiveActivity({
      ...META,
      title: '  Song Title  ',
      channelAvatar: '//yt3.ggpht.com/avatar=s88',
      currentTime: 30,
      duration: 212,
      playbackRate: 1.5,
    })).toEqual({
      kind: 'watching',
      title: 'Song Title',
      titleLink: 'https://youtube.fkn.app/watch?v=dQw4w9WgXcQ',
      detail: 'Channel One',
      detailLink: 'https://youtube.fkn.app/channel/UC1',
      image: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      imageText: 'Song Title',
      imageLink: 'https://youtube.fkn.app/watch?v=dQw4w9WgXcQ',
      icon: 'https://yt3.ggpht.com/avatar=s88',
      iconText: 'Channel One',
      iconLink: 'https://youtube.fkn.app/channel/UC1',
      link: 'https://youtube.fkn.app/watch?v=dQw4w9WgXcQ',
      buttons: [{ label: 'Watch on FTube', url: 'https://youtube.fkn.app/watch?v=dQw4w9WgXcQ' }],
      playback: { position: 30, duration: 212, rate: 1.5 },
      discord: { applicationId: FTUBE_DISCORD_APPLICATION_ID, name: 'FTube', show: 'title' },
    })
  })

  it('gives a live stream the seconds since FTube started showing it and no duration, a Short its own path, and an untitled video nothing', () => {
    const now = 1_700_000_100_000
    const live = buildWatchLiveActivity({
      ...META,
      videoId: 'live123',
      isLive: true,
      liveStartedAt: now - 60_000,
      currentTime: 9_999,
      duration: Infinity,
      poster: 'https://i.ytimg.com/vi/live123/maxresdefault.jpg',
    }, now)
    expect(live).toMatchObject({
      image: 'https://i.ytimg.com/vi/live123/maxresdefault.jpg',
      imageText: 'Live on FTube',
      playback: { position: 60 },
    })
    expect(live?.playback).toStrictEqual({ position: 60 })

    const short = buildWatchLiveActivity({ videoId: 'short999', title: 'Quick Tip', isShort: true, currentTime: 5, duration: 45 })
    expect(short).toMatchObject({
      titleLink: 'https://youtube.fkn.app/shorts/short999',
      imageText: 'FTube Short',
      link: 'https://youtube.fkn.app/shorts/short999',
      buttons: [{ label: 'Watch on FTube', url: 'https://youtube.fkn.app/shorts/short999' }],
    })

    expect(buildWatchLiveActivity({ videoId: 'abc', title: '   ' })).toBeUndefined()
    expect(buildWatchLiveActivity({ videoId: ' ', title: 'Title' })).toBeUndefined()
  })

  it('keeps a position within the video, and leaves out a duration or rate it cannot use', () => {
    expect(buildWatchLiveActivity({ ...META, currentTime: 500, duration: 180 })?.playback).toStrictEqual({ position: 180, duration: 180 })
    expect(buildWatchLiveActivity({ ...META, currentTime: -3, duration: NaN, playbackRate: 0 })?.playback).toStrictEqual({ position: 0 })
  })

  it('takes a poster that is not https as the thumbnail it falls back to', () => {
    expect(buildWatchLiveActivity({ ...META, poster: 'blob:https://youtube.fkn.app/1' })?.image).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg')
    expect(buildWatchLiveActivity({ ...META, channelAvatar: 'http://yt3.ggpht.com/a' })?.icon).toBeUndefined()
  })

  it('filters content types independently', () => {
    const base = { videoId: 'v1', title: 'Video Title', duration: 60 }
    const noVideos = options({ videos: false })
    const noShorts = options({ shorts: false })
    const noLive = options({ livestreams: false })

    expect(shouldShareLiveActivity({ isShort: false, isLive: false }, noVideos)).toBe(false)
    expect(shouldShareLiveActivity({ isShort: true, isLive: false }, noVideos)).toBe(true)
    expect(shouldShareLiveActivity({ isShort: false, isLive: true }, noVideos)).toBe(true)
    expect(buildWatchLiveActivity(base, 0, noVideos)).toBeUndefined()

    expect(buildWatchLiveActivity({ ...base, isShort: true }, 0, noShorts)).toBeUndefined()
    expect(buildWatchLiveActivity(base, 0, noShorts)).toBeDefined()

    expect(buildWatchLiveActivity({ ...base, isLive: true }, 0, noLive)).toBeUndefined()
    expect(buildWatchLiveActivity(base, 0, noLive)).toBeDefined()
  })

  it('honors each field toggle, the member list line, and a pause, which says Paused even with the progress kept out', () => {
    const base = {
      ...META,
      channelAvatar: 'https://yt3.ggpht.com/avatar.jpg',
      poster: 'https://i.ytimg.com/vi/v1/maxresdefault.jpg',
      currentTime: 25,
      duration: 180,
    }

    expect(buildWatchLiveActivity(base, 0, options({
      showChannel: false,
      showThumbnail: false,
      showTimestamps: false,
      showButtons: false,
      statusDisplay: 'detail',
    }))).toEqual({
      kind: 'watching',
      title: 'First Video',
      discord: { applicationId: FTUBE_DISCORD_APPLICATION_ID, name: 'FTube', show: 'title' },
    })

    const channelLine = buildWatchLiveActivity(base, 0, options({ statusDisplay: 'detail', showButtons: false }))
    expect(channelLine?.discord?.show).toBe('detail')
    expect(channelLine?.detailLink).toBeUndefined()
    expect(channelLine?.iconLink).toBeUndefined()
    expect(buildWatchLiveActivity(base, 0, options({ statusDisplay: 'name' }))?.discord?.show).toBe('name')

    expect(buildWatchLiveActivity({ ...base, paused: true })).toBeUndefined()
    expect(buildWatchLiveActivity({ ...base, paused: true }, 0, options({ showWhilePaused: true }))?.playback)
      .toStrictEqual({ position: 25, duration: 180, paused: 'Paused' })
    expect(buildWatchLiveActivity({ ...base, paused: true }, 0, options({ showWhilePaused: true, showTimestamps: false }))?.playback)
      .toStrictEqual({ position: 0, paused: 'Paused' })
    expect(buildWatchLiveActivity(base, 0, options({ showTimestamps: false }))?.playback).toBeUndefined()
  })
})

describe('watch live activity controller', () => {
  it('loads nothing of Social while Share is off, before the player first plays, or for a kind of video kept out', async () => {
    for (const [initial, player] of [
      [{ shareLiveActivity: false }, playerOf()],
      [{ shareLiveActivity: true }, playerOf({ paused: true })],
      [{ shareLiveActivity: true, liveActivity: options({ showWhilePaused: true }) }, playerOf({ paused: true })],
      [{ shareLiveActivity: true, liveActivity: options({ videos: false }) }, playerOf()],
    ] as const) {
      const { social, controller } = setup(ALLOWED, initial)
      const handle = controller.bind({ ...player }, META)
      handle.sync()
      await flushMicrotasks()
      expect([social.loads, social.sessions, social.sets], JSON.stringify(initial)).toEqual([0, 0, []])
      handle.unbind()
    }
  })

  it('is one session per bound player, set at each event, nothing at the end, and ended at unbind', async () => {
    vi.useFakeTimers()
    const { social, controller, advance, settings } = setup()
    const player = playerOf()
    const handle = controller.bind(player, META)
    await flushMicrotasks()
    expect([social.loads, social.sessions, social.listens]).toEqual([1, 1, 1])
    expect(social.sets).toHaveLength(1)
    expect(social.sets[0]).toMatchObject({ title: 'First Video', playback: { position: 10, duration: 180, rate: 1 } })

    advance(5_000)
    player.currentTime = 15
    handle.sync()
    player.currentTime = 95
    handle.sync()
    player.playbackRate = 2
    handle.sync()
    expect(social.sets.slice(1).map(activity => activity?.playback)).toEqual([
      { position: 15, duration: 180, rate: 1 },
      { position: 95, duration: 180, rate: 1 },
      { position: 95, duration: 180, rate: 2 },
    ])
    expect(vi.getTimerCount(), 'no timer while it plays').toBe(0)

    player.ended = true
    player.paused = true
    handle.sync()
    expect(social.sets.at(-1)).toBeNull()

    handle.unbind()
    expect([social.sessions, social.ended, social.listening(), settings.subscribers()]).toEqual([1, 1, 0, 0])
    const count = social.sets.length
    handle.sync()
    expect(social.sets).toHaveLength(count)
  })

  // Mutation: set while Social has not answered that it is allowed, and what plays reaches Social before it read the
  // viewer's allow.
  it('sets nothing until Social answers that live activity is allowed, and shows what plays from where it is once it does', async () => {
    for (const first of [NOTHING, ASKED, ...UNREADY.map(reason => ({ ready: false, reason }) as Access)]) {
      const { social, controller, advance } = setup(first)
      const player = playerOf()
      const handle = controller.bind(player, META)
      await flushMicrotasks()
      advance(5_000)
      player.currentTime = 15
      handle.sync()
      expect(social.sets, JSON.stringify(first)).toEqual([])
      player.currentTime = 18
      social.tell(ALLOWED)
      expect(positions(social.sets), JSON.stringify(first)).toEqual([18])
      social.tell(NOTHING)
      expect(positions(social.sets), JSON.stringify(first)).toEqual([18, null])
      handle.unbind()
    }
  })

  // Mutation: read the access only when Social tells it, and Social out of reach a minute as a watch starts shares none of
  // it until the page is hidden and shown again.
  it('while Social answers not ready, playing reads the access again every 45 seconds, and sets once it is ready', async () => {
    for (const reason of UNREADY) {
      const { social, controller, advance } = setup({ ready: false, reason })
      const player = playerOf({ currentTime: 0 })
      const handle = controller.bind(player, META)
      await flushMicrotasks()
      const playFor = async (ms: number, paused = false) => {
        player.paused = paused
        for (let at = 0; at < ms; at += 5_000) {
          advance(5_000)
          if (!paused) player.currentTime += 5
          handle.tick()
          await flushMicrotasks()
        }
      }

      await playFor(ACCESS_AGAIN_MS - 5_000)
      expect([social.reads, social.sets], `${reason}: the first answer stands 45 seconds`).toEqual([0, []])
      await playFor(5_000)
      expect([social.reads, social.sets], `${reason}: a read is not a set`).toEqual([1, []])
      social.answer(ALLOWED)
      await playFor(40_000)
      await playFor(60_000, true)
      expect([social.reads, social.sets], `${reason}: a pause reads nothing`).toEqual([1, []])
      await playFor(5_000)
      expect([social.listens, social.reads, positions(social.sets)], reason).toEqual([1, 2, [90]])
      await playFor(90_000)
      expect(social.reads, `${reason}: ready, it is not read again`).toBe(2)
      handle.unbind()
    }
  })

  // Mutation: take every answer of a read of the access, and one sent before Social told a newer one hides what shows.
  it('drops a read of the access that Social answers after it told a newer one', async () => {
    const { social, controller, advance } = setup({ ready: false, reason: 'unavailable' })
    const player = playerOf({ currentTime: 0 })
    const handle = controller.bind(player, META)
    await flushMicrotasks()
    advance(ACCESS_AGAIN_MS)
    player.currentTime = 45
    handle.tick()
    social.tell(ALLOWED)
    await flushMicrotasks()
    expect([social.reads, positions(social.sets)]).toEqual([1, [45]])
    handle.unbind()
  })

  // Mutation: set again at each event while paused, or leave the pause to Social, and the library sets the last pause
  // again each time the page shows, for two more minutes each time.
  it('shows a pause once, with Keep showing while paused on, ends it after two minutes, and shows again at the next play', async () => {
    vi.useFakeTimers()
    const { social, controller } = setup(ALLOWED, { shareLiveActivity: true, liveActivity: options({ showWhilePaused: true }) })
    const player = playerOf()
    const handle = controller.bind(player, META)
    await flushMicrotasks()
    player.paused = true
    handle.sync()
    player.currentTime = 50
    handle.sync()
    social.tell(ALLOWED)
    expect(social.sets.map(activity => activity?.playback)).toEqual([
      { position: 10, duration: 180, rate: 1 },
      { position: 10, duration: 180, rate: 1, paused: 'Paused' },
    ])
    await vi.advanceTimersByTimeAsync(PAUSED_FOR_MS - 1)
    expect(social.sets).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(social.sets.at(-1)).toBeNull()
    social.tell(ALLOWED)
    handle.sync()
    expect(social.sets).toHaveLength(3)

    player.paused = false
    handle.sync()
    expect(positions(social.sets.slice(3))).toEqual([50])
    expect(vi.getTimerCount()).toBe(0)
    handle.unbind()
  })

  it('hides a pause with Keep showing while paused off, and plays again from where the player is', async () => {
    const { social, controller } = setup()
    const player = playerOf()
    const handle = controller.bind(player, META)
    await flushMicrotasks()
    player.paused = true
    handle.sync()
    player.currentTime = 40
    player.paused = false
    handle.sync()
    expect(positions(social.sets)).toEqual([10, null, 40])
    handle.unbind()
  })

  it('follows Share and its options as they change, and sets nothing for any other setting', async () => {
    const { social, controller, settings } = setup()
    const handle = controller.bind(playerOf(), META)
    await flushMicrotasks()
    expect(social.sets).toHaveLength(1)

    settings.set({ ...settings.get() })
    expect(social.sets).toHaveLength(1)
    settings.set({ shareLiveActivity: true, liveActivity: options({ showChannel: false }) })
    expect(social.sets.at(-1)?.detail).toBeUndefined()
    settings.set({ shareLiveActivity: false, liveActivity: options({ showChannel: false }) })
    expect(social.sets.at(-1)).toBeNull()
    settings.set({ shareLiveActivity: true, liveActivity: options({ showChannel: false, statusDisplay: 'name' }) })
    expect(social.sets.at(-1)?.discord?.show).toBe('name')
    settings.set({ shareLiveActivity: true, liveActivity: options({ shorts: false, videos: false }) })
    expect(social.sets.at(-1)).toBeNull()
    expect(social.sessions).toBe(1)
    handle.unbind()
  })

  it('takes a new video in the same player: the old one hides while the new one waits paused, and the new one shows as it plays', async () => {
    const { social, controller } = setup()
    const player = playerOf()
    const handle = controller.bind(player, META)
    await flushMicrotasks()
    handle.update({ ...META, title: 'First Video, renamed' })
    expect(social.sets.at(-1)?.title).toBe('First Video, renamed')

    player.paused = true
    player.currentTime = 0
    handle.update({ ...META, videoId: 'next0000001', title: 'Next Video' })
    expect(social.sets.at(-1)).toBeNull()
    player.paused = false
    handle.sync()
    expect(social.sets.at(-1)).toMatchObject({ title: 'Next Video', titleLink: 'https://youtube.fkn.app/watch?v=next0000001' })

    // a video changed while it plays shows at once
    handle.update({ ...META, videoId: 'third000001', title: 'Third Video' })
    expect(social.sets.at(-1)?.title).toBe('Third Video')
    handle.unbind()
  })

  it('counts a live stream from the first time it shows, and again for the next live stream', async () => {
    const { social, controller, advance } = setup()
    const player = playerOf({ duration: Infinity, currentTime: 7_200 })
    const handle = controller.bind(player, { ...META, isLive: true })
    await flushMicrotasks()
    advance(30_000)
    handle.sync()
    handle.update({ ...META, videoId: 'live0000002', isLive: true })
    advance(10_000)
    handle.sync()
    expect(social.sets.map(activity => activity?.playback)).toEqual([{ position: 0 }, { position: 30 }, { position: 0 }, { position: 10 }])
    handle.unbind()
  })

  it('makes no session for a player unbound before Social loaded', async () => {
    const { social, controller } = setup()
    const handle = controller.bind(playerOf(), META)
    handle.unbind()
    await flushMicrotasks()
    expect([social.loads, social.sessions, social.listens]).toEqual([1, 0, 0])
  })

  it('gives two bound players a session each, and one unbinding leaves the other showing', async () => {
    const { social, controller } = setup()
    const first = controller.bind(playerOf(), META)
    const second = controller.bind(playerOf({ currentTime: 3 }), { ...META, videoId: 'short000001', isShort: true })
    await flushMicrotasks()
    expect([social.sessions, social.sets.length]).toEqual([2, 2])
    first.unbind()
    expect([social.ended, social.listening()]).toEqual([1, 1])
    second.sync()
    expect(social.sets.at(-1)?.titleLink).toBe('https://youtube.fkn.app/shorts/short000001')
    second.unbind()
  })

  it('binds a video element: its events set, a loop back to the start sets, and timeupdate otherwise only reads the access when due', async () => {
    const { social, controller, advance } = setup({ ready: false, reason: 'unavailable' })
    const video = Object.assign(new EventTarget(), playerOf({ currentTime: 100 }))
    const handle = controller.bindVideo(video as unknown as HTMLVideoElement, META)
    await flushMicrotasks()
    social.tell(ALLOWED)
    expect(positions(social.sets)).toEqual([100])

    video.currentTime = 101
    video.dispatchEvent(new Event('timeupdate'))
    expect(social.sets).toHaveLength(1)
    video.currentTime = 0.2
    video.dispatchEvent(new Event('timeupdate'))
    expect(positions(social.sets)).toEqual([100, 0.2])
    video.currentTime = 60
    video.dispatchEvent(new Event('seeked'))
    video.paused = true
    video.dispatchEvent(new Event('pause'))
    expect(positions(social.sets)).toEqual([100, 0.2, 60, null])

    social.tell({ ready: false, reason: 'unavailable' })
    video.paused = false
    advance(ACCESS_AGAIN_MS)
    video.dispatchEvent(new Event('timeupdate'))
    expect(social.reads).toBe(1)

    handle.unbind()
    video.dispatchEvent(new Event('playing'))
    expect(social.ended).toBe(1)
  })
})
