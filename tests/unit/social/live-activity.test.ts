import type { PartyState } from '../../../src/party'
import type { Access, LiveActivity } from '../../../src/social'
import type { LiveActivityBroadcastState, LiveActivityPlaybackTarget, WatchLiveActivitySettings } from '../../../src/social/live-activity'
import type { LiveActivitySettings } from '../../../src/social/live-activity-settings'

import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { partyOf } from '../../party-state'

import {
  buildWatchLiveActivity,
  createWatchLiveActivityController,
  FTUBE_DISCORD_APPLICATION_ID,
  INACTIVE_LIVE_ACTIVITY_STATE,
  liveActivityBroadcastLabel,
  PAUSED_FOR_MS,
  shouldShareLiveActivity,
} from '../../../src/social/live-activity'
import {
  cloneDefaultLiveActivitySettings,
  coerceLiveActivitySettings,
  DEFAULT_LIVE_ACTIVITY_SETTINGS,
  sameLiveActivitySettings,
} from '../../../src/social/live-activity-settings'

const flushMicrotasks = async (turns = 6) => {
  for (let i = 0; i < turns; i += 1) await Promise.resolve()
}

const ALLOWED: Access = { ready: true, friendLinks: [], friends: false, posts: [], activity: true, asked: [] }
const NOT_ALLOWED: Access = { ready: true, friendLinks: [], friends: false, posts: [], activity: false, asked: [] }
const AWAY: Access[] = (['signed-out', 'locked', 'setup', 'unavailable'] as const).map(reason => ({ ready: false, reason }))
const SAMPLE_INVITE = `${'A'.repeat(43)}.room01`
const SAMPLE_PARTY_URL = `https://ftube.fkn.app/party#${SAMPLE_INVITE}`

/**
 * `@banou/social` as a bound player reaches it: each set that reaches Social in order, an activity or nothing as null,
 * where a session showing nothing sends no null, as the library's does; the sessions made and ended; the loads of the
 * library; access listeners; and reads of `access()`, which a bound player makes none of.
 */
const fakeSocial = (initialAccess: Access = ALLOWED) => {
  let access = initialAccess
  const accessListeners = new Set<(next: Access) => void>()
  const state = { sets: [] as (LiveActivity | null)[], sessions: 0, ended: 0, listens: 0, reads: 0, loads: 0 }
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
    onAccess: (listener: (next: Access) => void) => {
      state.listens++
      accessListeners.add(listener)
      queueMicrotask(() => {
        if (accessListeners.has(listener)) listener(access)
      })
      return () => {
        accessListeners.delete(listener)
      }
    },
    access: async () => {
      state.reads++
      return access
    },
  }
  return Object.assign(state, {
    loadSocial: async () => {
      state.loads++
      return calls
    },
    tell: (next: Access) => {
      access = next
      for (const listener of accessListeners) listener(next)
    },
    listening: () => accessListeners.size,
  })
}

const fakeParty = (initial: PartyState = { status: 'idle' }) => {
  let current = initial
  const listeners = new Set<(state: PartyState) => void>()
  const record = {
    creates: 0,
    leaves: 0,
    subscribers: () => listeners.size,
  }
  const emit = (next: PartyState) => {
    current = next
    for (const listener of listeners) listener(next)
  }
  return {
    ...record,
    store: {
      getState: () => current,
      subscribe: (listener: (state: PartyState) => void) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
      create: async () => {
        record.creates++
        emit({ status: 'joining', invite: '' })
      },
      leave: async () => {
        record.leaves++
        emit({ status: 'ended', reason: 'left' })
      },
    },
    emit,
    get creates() { return record.creates },
    get leaves() { return record.leaves },
  }
}

const settingsStore = (initial: WatchLiveActivitySettings = {}) => {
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

const setup = (
  initial?: WatchLiveActivitySettings,
  config?: { access?: Access, partyState?: PartyState, partyBaseUrl?: string },
) => {
  let now = 1_700_000_000_000
  const social = fakeSocial(config?.access ?? ALLOWED)
  const settings = settingsStore(initial)
  const party = fakeParty(config?.partyState)
  const controller = createWatchLiveActivityController({
    loadSocial: social.loadSocial,
    getSettings: settings.get,
    subscribeSettings: settings.subscribe,
    party: party.store,
    partyBaseUrl: () => config?.partyBaseUrl ?? 'https://ftube.fkn.app',
    now: () => now,
  })
  return {
    social,
    settings,
    party,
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
  it('builds a video with its links on ftube.fkn.app, the channel and its picture, the thumbnail, and playback in seconds', () => {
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
      titleLink: 'https://ftube.fkn.app/watch?v=dQw4w9WgXcQ',
      detail: 'Channel One',
      detailLink: 'https://ftube.fkn.app/channel/UC1',
      image: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      imageText: 'Song Title',
      imageLink: 'https://ftube.fkn.app/watch?v=dQw4w9WgXcQ',
      icon: 'https://yt3.ggpht.com/avatar=s88',
      iconText: 'Channel One',
      iconLink: 'https://ftube.fkn.app/channel/UC1',
      link: 'https://ftube.fkn.app/watch?v=dQw4w9WgXcQ',
      buttons: [{ label: 'Watch on FTube', url: 'https://ftube.fkn.app/watch?v=dQw4w9WgXcQ' }],
      playback: { position: 30, duration: 212, rate: 1.5 },
      asks: true,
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
      titleLink: 'https://ftube.fkn.app/shorts/short999',
      imageText: 'FTube Short',
      link: 'https://ftube.fkn.app/shorts/short999',
      buttons: [{ label: 'Watch on FTube', url: 'https://ftube.fkn.app/shorts/short999' }],
    })

    expect(buildWatchLiveActivity({ videoId: 'abc', title: '   ' })).toBeUndefined()
    expect(buildWatchLiveActivity({ videoId: ' ', title: 'Title' })).toBeUndefined()
  })

  it('keeps a position within the video, and leaves out a duration or rate it cannot use', () => {
    expect(buildWatchLiveActivity({ ...META, currentTime: 500, duration: 180 })?.playback).toStrictEqual({ position: 180, duration: 180 })
    expect(buildWatchLiveActivity({ ...META, currentTime: -3, duration: NaN, playbackRate: 0 })?.playback).toStrictEqual({ position: 0 })
  })

  it('takes a poster that is not https as the thumbnail it falls back to', () => {
    expect(buildWatchLiveActivity({ ...META, poster: 'blob:https://ftube.fkn.app/1' })?.image).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg')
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
      asks: true,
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

  it('replaces media links with a valid https Watch together join link even when showButtons is off', () => {
    const withParty = buildWatchLiveActivity({ ...META, partyUrl: SAMPLE_PARTY_URL }, 0, options({ showButtons: false }))
    expect(withParty).toMatchObject({
      titleLink: SAMPLE_PARTY_URL,
      imageLink: SAMPLE_PARTY_URL,
      link: SAMPLE_PARTY_URL,
      buttons: [{ label: 'Join Watch together', url: SAMPLE_PARTY_URL }],
    })
    expect(withParty?.detailLink).toBeUndefined()
    expect(withParty?.iconLink).toBeUndefined()

    const withChannelAndParty = buildWatchLiveActivity({ ...META, partyUrl: SAMPLE_PARTY_URL }, 0, options({ showButtons: true }))
    expect(withChannelAndParty?.detailLink).toBe('https://ftube.fkn.app/channel/UC1')

    const withInvalidParty = buildWatchLiveActivity({ ...META, partyUrl: 'http://localhost:4173/party#bad' }, 0, options({ showButtons: false }))
    expect(withInvalidParty?.titleLink).toBeUndefined()
    expect(withInvalidParty?.link).toBeUndefined()
    expect(withInvalidParty?.buttons).toBeUndefined()
  })
})

describe('live activity settings', () => {
  it('defaults autoWatchTogether off, coerces invalid values, and compares it in equality checks', () => {
    expect(DEFAULT_LIVE_ACTIVITY_SETTINGS.autoWatchTogether).toBe(false)
    expect(coerceLiveActivitySettings(undefined).autoWatchTogether).toBe(false)
    expect(coerceLiveActivitySettings({ autoWatchTogether: 'yes' }).autoWatchTogether).toBe(false)
    expect(coerceLiveActivitySettings({ autoWatchTogether: true }).autoWatchTogether).toBe(true)
    expect(sameLiveActivitySettings(
      options({ autoWatchTogether: false }),
      options({ autoWatchTogether: true }),
    )).toBe(false)
  })
})

describe('watch live activity controller', () => {
  it('loads nothing of Social before the player first plays, or for a kind of video kept out', async () => {
    for (const [initial, player] of [
      [{}, playerOf({ paused: true })],
      [{ liveActivity: options({ showWhilePaused: true }) }, playerOf({ paused: true })],
      [{ liveActivity: options({ videos: false }) }, playerOf()],
    ] as const) {
      const { social, controller } = setup(initial)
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
    expect([social.loads, social.sessions]).toEqual([1, 1])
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
    expect([social.sessions, social.ended, settings.subscribers()]).toEqual([1, 1, 0])
    const count = social.sets.length
    handle.sync()
    expect(social.sets).toHaveLength(count)
  })

  it('tells Social nothing of what plays without its yes, shows it at the yes, and hides it when that is taken back', async () => {
    for (const no of [NOT_ALLOWED, ...AWAY]) {
      const { social, controller, advance } = setup(undefined, { access: no })
      const player = playerOf()
      const states: LiveActivityBroadcastState[] = []
      const handle = controller.bind(player, META, { onStateChange: state => states.push(state) })
      await flushMicrotasks()
      advance(5_000)
      player.currentTime = 15
      handle.sync()
      expect([social.sets, social.listens, social.reads, handle.getState()], JSON.stringify(no)).toEqual([[], 1, 0, INACTIVE_LIVE_ACTIVITY_STATE])

      social.tell(ALLOWED)
      expect(positions(social.sets)).toEqual([15])
      expect(states.at(-1)).toEqual({ active: true, paused: false, watchTogether: false })
      social.tell(NOT_ALLOWED)
      expect(positions(social.sets)).toEqual([15, null])
      expect(states.at(-1)).toEqual(INACTIVE_LIVE_ACTIVITY_STATE)
      handle.sync()
      expect(social.sets).toHaveLength(2)
      handle.unbind()
      expect(social.listening()).toBe(0)
    }
  })

  // the library reaches out again by itself only while the page shows, and music plays on in a hidden one
  it('goes on setting while Social is out of reach after its yes, without saying that it shares', async () => {
    const { social, controller } = setup()
    const player = playerOf()
    const handle = controller.bind(player, META)
    await flushMicrotasks()
    social.tell({ ready: false, reason: 'unavailable' })
    expect(handle.getState()).toEqual(INACTIVE_LIVE_ACTIVITY_STATE)
    player.currentTime = 90
    handle.sync()
    expect(positions(social.sets).at(-1)).toBe(90)
    social.tell(ALLOWED)
    expect(handle.getState().active).toBe(true)
    social.tell({ ready: false, reason: 'locked' })
    expect(social.sets.at(-1)).toBeNull()
    handle.unbind()
  })

  it('says that it shares only while somebody can see it, and sets the activity either way (APP-2288)', async () => {
    const { social, controller } = setup()
    const handle = controller.bind(playerOf(), META)
    await flushMicrotasks()
    for (const [places, seen] of [
      [{ shownToFriends: false, integrations: { discord: 'disconnected' } }, false],
      [{ shownToFriends: true, integrations: { discord: 'disconnected' } }, true],
      [{ shownToFriends: false, integrations: { discord: 'paused' } }, false],
      [{ shownToFriends: false, integrations: { discord: 'connected' } }, true],
      [{ shownToFriends: false }, false],
      // an older Social does not tell whether friends see it
      [{ integrations: { discord: 'expired' } }, true],
    ] as const) {
      social.tell({ ...ALLOWED, ...places } as Access)
      expect(handle.getState().active, JSON.stringify(places)).toBe(seen)
      expect(social.sets.at(-1)).not.toBeNull()
    }
    handle.unbind()
  })

  // Mutation: leave the end to Social, and a live stream shown with no time stays on Discord after it ended, as a pause
  // with Keep showing while paused on.
  it('sets nothing at the end of an activity with no playback, Keep showing while paused on or not', async () => {
    for (const showWhilePaused of [false, true]) {
      for (const [player, meta] of [
        [playerOf({ duration: Infinity }), { ...META, isLive: true }],
        [playerOf(), META],
      ] as const) {
        const label = JSON.stringify({ showWhilePaused, meta })
        const { social, controller } = setup({ liveActivity: options({ showTimestamps: false, showWhilePaused }) })
        const handle = controller.bind(player, meta)
        await flushMicrotasks()
        expect(social.sets[0]?.playback, label).toBeUndefined()
        Object.assign(player, { ended: true, paused: true })
        handle.sync()
        expect(social.sets, label).toEqual([social.sets[0], null])
        handle.unbind()
      }
    }
  })

  // Mutation: set again at each event while paused, or leave the pause to Social, and the library sets the last pause
  // again each time Social tells that live activity is allowed, for two more minutes each time.
  it('shows a pause once, with Keep showing while paused on, ends it after two minutes, and shows again at the next play', async () => {
    vi.useFakeTimers()
    const { social, controller } = setup({ liveActivity: options({ showWhilePaused: true }) })
    const player = playerOf()
    const handle = controller.bind(player, META)
    await flushMicrotasks()
    player.paused = true
    handle.sync()
    player.currentTime = 50
    handle.sync()
    expect(social.sets.map(activity => activity?.playback)).toEqual([
      { position: 10, duration: 180, rate: 1 },
      { position: 10, duration: 180, rate: 1, paused: 'Paused' },
    ])
    await vi.advanceTimersByTimeAsync(PAUSED_FOR_MS - 1)
    expect(social.sets).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(social.sets.at(-1)).toBeNull()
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

  it('follows the options as they change, and sets nothing for any other setting', async () => {
    const { social, controller, settings } = setup()
    const handle = controller.bind(playerOf(), META)
    await flushMicrotasks()
    expect(social.sets).toHaveLength(1)

    settings.set({ ...settings.get() })
    expect(social.sets).toHaveLength(1)
    settings.set({ liveActivity: options({ showChannel: false }) })
    expect(social.sets.at(-1)?.detail).toBeUndefined()
    settings.set({ liveActivity: options({ showChannel: false, statusDisplay: 'name' }) })
    expect(social.sets.at(-1)?.discord?.show).toBe('name')
    settings.set({ liveActivity: options({ shorts: false, videos: false }) })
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
    expect(social.sets.at(-1)).toMatchObject({ title: 'Next Video', titleLink: 'https://ftube.fkn.app/watch?v=next0000001' })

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
    expect([social.loads, social.sessions]).toEqual([1, 0])
  })

  it('gives two bound players a session each, and one unbinding leaves the other showing', async () => {
    const { social, controller } = setup()
    const first = controller.bind(playerOf(), META)
    const second = controller.bind(playerOf({ currentTime: 3 }), { ...META, videoId: 'short000001', isShort: true })
    await flushMicrotasks()
    expect([social.sessions, social.sets.length]).toEqual([2, 2])
    first.unbind()
    expect(social.ended).toBe(1)
    second.sync()
    expect(social.sets.at(-1)?.titleLink).toBe('https://ftube.fkn.app/shorts/short000001')
    second.unbind()
  })

  it('binds a video element: its events set, a loop back to the start sets, and timeupdate otherwise sets nothing', async () => {
    const { social, controller } = setup()
    const video = Object.assign(new EventTarget(), playerOf({ currentTime: 100 }))
    const handle = controller.bindVideo(video as unknown as HTMLVideoElement, META)
    await flushMicrotasks()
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

    handle.unbind()
    video.paused = false
    video.dispatchEvent(new Event('playing'))
    expect([social.ended, social.sets.length]).toEqual([1, 4])
  })

  it('auto-starts Watch together when enabled and Social allows live activity, shares the join link, and reuses active rooms', async () => {
    const { social, party, controller } = setup({
      liveActivity: options({ autoWatchTogether: true }),
    })
    const player = playerOf()
    const states: LiveActivityBroadcastState[] = []
    const handle = controller.bind(player, META, { onStateChange: state => states.push(state) })
    await flushMicrotasks()

    // While joining, Rich Presence waits so Discord does not flash the media link first.
    expect(party.creates).toBe(1)
    expect(social.sets).toEqual([])
    expect(handle.getState()).toEqual(INACTIVE_LIVE_ACTIVITY_STATE)

    party.emit(partyOf('host', ['host'], SAMPLE_INVITE))
    expect(social.sets.at(-1)).toMatchObject({
      titleLink: SAMPLE_PARTY_URL,
      imageLink: SAMPLE_PARTY_URL,
      link: SAMPLE_PARTY_URL,
      buttons: [{ label: 'Join Watch together', url: SAMPLE_PARTY_URL }],
    })
    expect(handle.getState()).toEqual({ active: true, paused: false, watchTogether: true })
    expect(liveActivityBroadcastLabel(handle.getState())).toBe('Sharing live activity and Watch together')

    // Changing video reuses the active Watch together room without creating a second one.
    handle.update({ ...META, videoId: 'next0000001', title: 'Next Video' })
    expect(party.creates).toBe(1)
    expect(social.sets.at(-1)?.buttons).toEqual([{ label: 'Join Watch together', url: SAMPLE_PARTY_URL }])
    handle.unbind()
    expect(party.subscribers()).toBe(0)
    expect(states.at(-1)).toEqual(INACTIVE_LIVE_ACTIVITY_STATE)
  })

  it('does not auto-start Watch together when off or when Social has not allowed live activity, and starts once allowed', async () => {
    const off = setup(
      { liveActivity: options({ autoWatchTogether: false }) },
      { partyState: partyOf('host', ['host'], SAMPLE_INVITE) },
    )
    const offHandle = off.controller.bind(playerOf(), META)
    await flushMicrotasks()
    expect(off.party.creates).toBe(0)
    expect(off.party.subscribers()).toBe(0)
    expect(off.social.sets.at(-1)?.link).toBe(`https://ftube.fkn.app/watch?v=${META.videoId}`)
    offHandle.unbind()

    for (const blocked of [NOT_ALLOWED, ...AWAY]) {
      const blockedSetup = setup({ liveActivity: options({ autoWatchTogether: true }) }, { access: blocked })
      const handle = blockedSetup.controller.bind(playerOf(), META)
      await flushMicrotasks()
      expect(blockedSetup.party.creates, JSON.stringify(blocked)).toBe(0)
      expect(blockedSetup.social.sets, JSON.stringify(blocked)).toEqual([])
      expect(handle.getState(), JSON.stringify(blocked)).toEqual(INACTIVE_LIVE_ACTIVITY_STATE)
      if (blocked === NOT_ALLOWED) {
        blockedSetup.social.tell(ALLOWED)
        expect(blockedSetup.party.creates).toBe(1)
        blockedSetup.party.emit(partyOf('host', ['host'], SAMPLE_INVITE))
        expect(blockedSetup.social.sets.at(-1)?.link).toBe(SAMPLE_PARTY_URL)
      }
      handle.unbind()
    }
  })

  it('invites into the party of a friend too, only with Auto-start Watch together on (APP-2099)', async () => {
    for (const autoWatchTogether of [true, false]) {
      const { social, party, controller } = setup(
        { liveActivity: options({ autoWatchTogether }) },
        { partyState: partyOf('guest', ['friend', 'guest'], SAMPLE_INVITE) },
      )
      const handle = controller.bind(playerOf(), META)
      await flushMicrotasks()
      expect(social.sets.at(-1)?.link).toBe(autoWatchTogether ? SAMPLE_PARTY_URL : `https://ftube.fkn.app/watch?v=${META.videoId}`)
      expect(party.creates).toBe(0)
      handle.unbind()
    }
  })

  it('falls back to media link on create failure or manual leave without retrying, and re-arms on new video or toggle', async () => {
    vi.useFakeTimers()
    const { social, party, controller, settings, advance } = setup({
      liveActivity: options({ autoWatchTogether: true, showWhilePaused: true }),
    })
    const player = playerOf()
    const handle = controller.bind(player, META)
    await flushMicrotasks()
    expect(party.creates).toBe(1)

    party.emit({ status: 'failed', code: 'unknown' })
    expect(social.sets.at(-1)?.link).toBe(`https://ftube.fkn.app/watch?v=${META.videoId}`)
    handle.sync()
    expect(party.creates).toBe(1)

    // Toggling autoWatchTogether off and back on re-arms creation.
    settings.set({ liveActivity: options({ autoWatchTogether: false, showWhilePaused: true }) })
    settings.set({ liveActivity: options({ autoWatchTogether: true, showWhilePaused: true }) })
    expect(party.creates).toBe(2)
    party.emit(partyOf('host', ['host'], SAMPLE_INVITE))
    expect(social.sets.at(-1)?.link).toBe(SAMPLE_PARTY_URL)

    // Pausing never leaves the room; ending the room while paused reverts to media link without resetting pause deadline.
    player.paused = true
    handle.sync()
    expect(party.leaves).toBe(0)
    expect(handle.getState()).toEqual({ active: true, paused: true, watchTogether: true })
    expect(liveActivityBroadcastLabel(handle.getState())).toBe('Sharing live activity and Watch together (Paused)')

    advance(PAUSED_FOR_MS / 2)
    await vi.advanceTimersByTimeAsync(PAUSED_FOR_MS / 2)
    party.emit({ status: 'ended', reason: 'left' })
    expect(social.sets.at(-1)?.link).toBe(`https://ftube.fkn.app/watch?v=${META.videoId}`)
    expect(handle.getState()).toEqual({ active: true, paused: true, watchTogether: false })
    handle.sync()
    expect(party.creates).toBe(2)

    advance(PAUSED_FOR_MS / 2 - 1)
    await vi.advanceTimersByTimeAsync(PAUSED_FOR_MS / 2 - 1)
    expect(handle.getState().active).toBe(true)
    advance(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(social.sets.at(-1)).toBeNull()
    expect(handle.getState()).toEqual(INACTIVE_LIVE_ACTIVITY_STATE)
    handle.sync()
    expect(handle.getState()).toEqual(INACTIVE_LIVE_ACTIVITY_STATE)

    // Disabling autoWatchTogether does not leave an active room; switching video re-arms creation.
    player.paused = false
    handle.sync()
    handle.update({ ...META, videoId: 'video000002', title: 'Second Video' })
    expect(party.creates).toBe(3)
    party.emit(partyOf('host', ['host'], SAMPLE_INVITE))
    settings.set({ liveActivity: options({ autoWatchTogether: false, showWhilePaused: true }) })
    expect(party.leaves).toBe(0)
    expect(social.sets.at(-1)?.link).toBe('https://ftube.fkn.app/watch?v=video000002')
    handle.unbind()
  })

  it('tracks live activity broadcast labels for active, paused, and Watch together states', () => {
    expect(liveActivityBroadcastLabel(INACTIVE_LIVE_ACTIVITY_STATE)).toBe('')
    expect(liveActivityBroadcastLabel({ active: true, paused: false, watchTogether: false })).toBe('Sharing live activity')
    expect(liveActivityBroadcastLabel({ active: true, paused: true, watchTogether: false })).toBe('Sharing live activity (Paused)')
    expect(liveActivityBroadcastLabel({ active: true, paused: false, watchTogether: true })).toBe('Sharing live activity and Watch together')
    expect(liveActivityBroadcastLabel({ active: true, paused: true, watchTogether: true })).toBe('Sharing live activity and Watch together (Paused)')
  })
})
