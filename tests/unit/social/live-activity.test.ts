import type { LiveActivity, LiveActivityAnswer, LiveActivityState } from '@banou/social'
import type { LiveActivitySocialClient } from '../../../src/social/live-activity-bridge'
import type { LiveActivitySettings } from '../../../src/social/live-activity-settings'

import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  buildWatchLiveActivity,
  canAttachCanonicalLink,
  createWatchLiveActivityController,
  FTUBE_DISCORD_APPLICATION_ID,
  LIVE_ACTIVITY_HEARTBEAT_MS,
  LIVE_ACTIVITY_TTL_MS,
  liveActivityLinkOrigin,
  PAUSED_ACTIVITY_TTL_MS,
  safeHttpsUrl,
  sanitizeLiveLine,
  shouldShareLiveActivity,
} from '../../../src/social/live-activity'
import { cloneDefaultLiveActivitySettings } from '../../../src/social/live-activity-settings'

const flushMicrotasks = async (turns = 6) => {
  for (let i = 0; i < turns; i += 1) await Promise.resolve()
}

type MockSocialHarness = {
  client: LiveActivitySocialClient
  calls: { method: string, payload?: LiveActivity }[]
  loadSocial: () => Promise<LiveActivitySocialClient>
  getLoadCount: () => number
  setGrantState: (next: LiveActivityState) => void
  setActivityAnswer: (next: LiveActivityAnswer | (() => Promise<LiveActivityAnswer>)) => void
}

const createMockSocial = (initialGrant: LiveActivityState = { state: 'allowed' }): MockSocialHarness => {
  let grantState = initialGrant
  let loadCount = 0
  let activityAnswer: LiveActivityAnswer | (() => Promise<LiveActivityAnswer>) = { ok: true }
  const calls: MockSocialHarness['calls'] = []

  const client: LiveActivitySocialClient = {
    liveActivity: async () => {
      calls.push({ method: 'liveActivity' })
      return grantState
    },
    allowLiveActivity: async () => {
      calls.push({ method: 'allowLiveActivity' })
      return grantState
    },
    setActivity: async (payload) => {
      calls.push({ method: 'setActivity', payload })
      return typeof activityAnswer === 'function' ? activityAnswer() : activityAnswer
    },
    clearActivity: async () => {
      calls.push({ method: 'clearActivity' })
      return { ok: true }
    },
    stopLiveActivity: async () => {
      calls.push({ method: 'stopLiveActivity' })
      grantState = { state: 'off' }
      return grantState
    },
  }

  return {
    client,
    calls,
    loadSocial: async () => {
      loadCount += 1
      return client
    },
    getLoadCount: () => loadCount,
    setGrantState: (next) => {
      grantState = next
    },
    setActivityAnswer: (next) => {
      activityAnswer = next
    },
  }
}

describe('live activity sanitization and payload building', () => {
  it('strips lone surrogates, controls, and bidi overrides, normalizes NFC, and clamps code points', () => {
    const combining = 'Cafe\u0301'
    const dirty = `${combining}\u0007\n\tWorld\u202e!\u2066\ud800`
    expect(sanitizeLiveLine(dirty)).toBe('Caf\u00e9 World!')
    expect(sanitizeLiveLine('   \u0000\u001f\u007f  ')).toBeUndefined()

    const longEmoji = '\u{1F3B5}'.repeat(150)
    const clamped = sanitizeLiveLine(longEmoji, 128)
    expect(Array.from(clamped ?? '')).toHaveLength(128)
    expect(clamped?.isWellFormed()).toBe(true)
  })

  it('canonicalizes only valid https URLs within length bounds', () => {
    expect(safeHttpsUrl('//yt3.ggpht.com/avatar.jpg')).toBe('https://yt3.ggpht.com/avatar.jpg')
    expect(safeHttpsUrl('http://youtube.fkn.app/watch?v=abc')).toBeUndefined()
    expect(safeHttpsUrl('javascript:alert(1)')).toBeUndefined()
    expect(safeHttpsUrl(`https://youtube.fkn.app/${'a'.repeat(500)}`, 256)).toBeUndefined()
  })

  it('enforces linkFits expectations for ftube.fkn.app, youtube.fkn.app, sandbox, localhost, and preview HTTPS origins', () => {
    expect(canAttachCanonicalLink(undefined)).toBe(true)
    expect(canAttachCanonicalLink('https://ftube.fkn.app')).toBe(true)
    expect(canAttachCanonicalLink('https://youtube.fkn.app')).toBe(true)
    expect(canAttachCanonicalLink('https://app.sdbx.app')).toBe(true)
    expect(canAttachCanonicalLink('https://staging.fkn.app')).toBe(false)
    expect(canAttachCanonicalLink('https://fkn.app')).toBe(false)
    expect(canAttachCanonicalLink('http://localhost:4561')).toBe(true)
    expect(canAttachCanonicalLink('http://ftube.sdbx.localhost:4561')).toBe(true)
    expect(canAttachCanonicalLink('https://preview-123.pages.dev')).toBe(false)

    expect(liveActivityLinkOrigin(undefined)).toBe('https://youtube.fkn.app')
    expect(liveActivityLinkOrigin('https://ftube.fkn.app')).toBe('https://ftube.fkn.app')
    expect(liveActivityLinkOrigin('https://youtube.fkn.app')).toBe('https://youtube.fkn.app')
    expect(liveActivityLinkOrigin('https://app.sdbx.app')).toBe('https://youtube.fkn.app')
    expect(liveActivityLinkOrigin('http://ftube.sdbx.localhost:4561')).toBe('https://youtube.fkn.app')
    expect(liveActivityLinkOrigin('http://localhost:4561')).toBe('https://youtube.fkn.app')
    expect(liveActivityLinkOrigin('https://preview-123.pages.dev')).toBeUndefined()
  })

  it('keeps Discord clickable URLs on youtube.fkn.app while aligning Social link on ftube.fkn.app', () => {
    const now = 1_700_000_050_000
    const payload = buildWatchLiveActivity({
      videoId: 'dQw4w9WgXcQ',
      title: 'Primary Origin Watch',
      channelName: 'Rick Astley',
      channelId: 'UCuAXFkgsw1L7xaCfnd5JJOw',
      channelAvatar: 'https://yt3.ggpht.com/avatar=s88',
      currentTime: 10,
      duration: 212,
    }, now, 'https://ftube.fkn.app')

    expect(payload).toMatchObject({
      detailsUrl: 'https://youtube.fkn.app/watch?v=dQw4w9WgXcQ',
      stateUrl: 'https://youtube.fkn.app/channel/UCuAXFkgsw1L7xaCfnd5JJOw',
      imageUrl: 'https://youtube.fkn.app/watch?v=dQw4w9WgXcQ',
      smallImageUrl: 'https://youtube.fkn.app/channel/UCuAXFkgsw1L7xaCfnd5JJOw',
      link: 'https://ftube.fkn.app/watch?v=dQw4w9WgXcQ',
      buttons: [{ label: 'Watch on FTube', url: 'https://youtube.fkn.app/watch?v=dQw4w9WgXcQ' }],
    })
  })

  it('builds a full Discord Rich Presence VOD payload with channel URL, avatar, thumbnail fallback, and progress timestamps', () => {
    const now = 1_700_000_000_000
    const payload = buildWatchLiveActivity({
      videoId: 'dQw4w9WgXcQ',
      title: '  Song\u202e\nTitle  ',
      channelName: 'Rick Astley',
      channelId: 'UCuAXFkgsw1L7xaCfnd5JJOw',
      channelAvatar: '//yt3.ggpht.com/avatar=s88',
      currentTime: 30,
      duration: 212,
    }, now, 'https://youtube.fkn.app')

    expect(payload).toEqual({
      kind: 'watching',
      name: 'FTube',
      statusDisplay: 'details',
      title: 'Song Title',
      detail: 'Rick Astley',
      detailsUrl: 'https://youtube.fkn.app/watch?v=dQw4w9WgXcQ',
      stateUrl: 'https://youtube.fkn.app/channel/UCuAXFkgsw1L7xaCfnd5JJOw',
      image: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      imageText: 'Song Title',
      imageUrl: 'https://youtube.fkn.app/watch?v=dQw4w9WgXcQ',
      smallImage: 'https://yt3.ggpht.com/avatar=s88',
      smallImageText: 'Rick Astley',
      smallImageUrl: 'https://youtube.fkn.app/channel/UCuAXFkgsw1L7xaCfnd5JJOw',
      timestamps: {
        start: now - 30_000,
        end: now + 182_000,
      },
      link: 'https://youtube.fkn.app/watch?v=dQw4w9WgXcQ',
      buttons: [{ label: 'Watch on FTube', url: 'https://youtube.fkn.app/watch?v=dQw4w9WgXcQ' }],
      ttlMs: LIVE_ACTIVITY_TTL_MS,
      discord: { applicationId: FTUBE_DISCORD_APPLICATION_ID },
    })
  })

  it('builds livestream, Shorts, preview-origin, and missing-title payloads accurately', () => {
    const now = 1_700_000_100_000
    const live = buildWatchLiveActivity({
      videoId: 'live123',
      title: '24/7 Stream',
      channelName: 'Station',
      isLive: true,
      liveStartedAt: now - 60_000,
      poster: 'https://i.ytimg.com/vi/live123/maxresdefault.jpg',
    }, now, 'https://branch.ftube.pages.dev')

    expect(live).toMatchObject({
      image: 'https://i.ytimg.com/vi/live123/maxresdefault.jpg',
      imageText: 'Live on FTube',
      timestamps: { start: now - 60_000 },
    })
    expect(live?.timestamps?.end).toBeUndefined()
    expect(live?.link).toBeUndefined()

    const short = buildWatchLiveActivity({
      videoId: 'short999',
      title: 'Quick Tip',
      isShort: true,
      currentTime: 5,
      duration: 45,
    }, now, 'https://youtube.fkn.app')
    expect(short?.detailsUrl).toBe('https://youtube.fkn.app/shorts/short999')
    expect(short?.imageText).toBe('FTube Short')
    expect(short?.buttons).toEqual([{ label: 'Watch on FTube', url: 'https://youtube.fkn.app/shorts/short999' }])

    expect(buildWatchLiveActivity({ videoId: 'abc', title: '   ' }, now)).toBeUndefined()
  })

  it('filters content types independently with shouldShareLiveActivity and buildWatchLiveActivity', () => {
    const base = { videoId: 'v1', title: 'Video Title', duration: 60 }
    const noVideos = { ...cloneDefaultLiveActivitySettings(), videos: false }
    const noShorts = { ...cloneDefaultLiveActivitySettings(), shorts: false }
    const noLive = { ...cloneDefaultLiveActivitySettings(), livestreams: false }

    expect(shouldShareLiveActivity({ isShort: false, isLive: false }, noVideos)).toBe(false)
    expect(shouldShareLiveActivity({ isShort: true, isLive: false }, noVideos)).toBe(true)
    expect(shouldShareLiveActivity({ isShort: false, isLive: true }, noVideos)).toBe(true)
    expect(buildWatchLiveActivity(base, 1_700_000_000_000, 'https://youtube.fkn.app', noVideos)).toBeUndefined()

    expect(shouldShareLiveActivity({ isShort: true, isLive: false }, noShorts)).toBe(false)
    expect(buildWatchLiveActivity({ ...base, isShort: true }, 1_700_000_000_000, 'https://youtube.fkn.app', noShorts)).toBeUndefined()
    expect(buildWatchLiveActivity(base, 1_700_000_000_000, 'https://youtube.fkn.app', noShorts)).toBeDefined()

    expect(shouldShareLiveActivity({ isShort: false, isLive: true }, noLive)).toBe(false)
    expect(buildWatchLiveActivity({ ...base, isLive: true }, 1_700_000_000_000, 'https://youtube.fkn.app', noLive)).toBeUndefined()
    expect(buildWatchLiveActivity(base, 1_700_000_000_000, 'https://youtube.fkn.app', noLive)).toBeDefined()
  })

  it('honors field visibility, paused display with Unicode clamping, and statusDisplay fallbacks', () => {
    const now = 1_700_000_200_000
    const base = {
      videoId: 'v1',
      title: 'Test Video',
      channelName: 'Channel Name',
      channelId: 'UC123',
      channelAvatar: 'https://yt3.ggpht.com/avatar.jpg',
      poster: 'https://i.ytimg.com/vi/v1/maxresdefault.jpg',
      currentTime: 25,
      duration: 180,
    }

    const stripped = buildWatchLiveActivity(base, now, 'https://youtube.fkn.app', {
      ...cloneDefaultLiveActivitySettings(),
      showChannel: false,
      showThumbnail: false,
      showTimestamps: false,
      showButtons: false,
      statusDisplay: 'state',
    })
    expect(stripped).toEqual({
      kind: 'watching',
      name: 'FTube',
      statusDisplay: 'details',
      title: 'Test Video',
      ttlMs: LIVE_ACTIVITY_TTL_MS,
      discord: { applicationId: FTUBE_DISCORD_APPLICATION_ID },
    })

    const noTimestampsLive = buildWatchLiveActivity({ ...base, isLive: true }, now, 'https://youtube.fkn.app', {
      ...cloneDefaultLiveActivitySettings(),
      showTimestamps: false,
      statusDisplay: 'name',
    })
    expect(noTimestampsLive?.timestamps).toBeUndefined()
    expect(noTimestampsLive?.statusDisplay).toBe('name')

    expect(buildWatchLiveActivity({ ...base, paused: true }, now, 'https://youtube.fkn.app')).toBeUndefined()

    const longChannel = '\u{1F3B5}'.repeat(130)
    const pausedWithLongChannel = buildWatchLiveActivity({ ...base, channelName: longChannel, paused: true }, now, 'https://youtube.fkn.app', {
      ...cloneDefaultLiveActivitySettings(),
      showWhilePaused: true,
      statusDisplay: 'state',
    })
    expect(pausedWithLongChannel?.timestamps).toBeUndefined()
    expect(pausedWithLongChannel?.ttlMs).toBe(PAUSED_ACTIVITY_TTL_MS)
    expect(pausedWithLongChannel?.statusDisplay).toBe('state')
    expect(pausedWithLongChannel?.detail?.endsWith(' (Paused)')).toBe(true)
    expect(Array.from(pausedWithLongChannel?.detail ?? '')).toHaveLength(128)
    expect(pausedWithLongChannel?.detail?.isWellFormed()).toBe(true)

    const pausedNoChannel = buildWatchLiveActivity({ ...base, paused: true }, now, 'https://youtube.fkn.app', {
      ...cloneDefaultLiveActivitySettings(),
      showChannel: false,
      showWhilePaused: true,
      statusDisplay: 'state',
    })
    expect(pausedNoChannel?.detail).toBe('Paused')
    expect(pausedNoChannel?.stateUrl).toBeUndefined()
    expect(pausedNoChannel?.statusDisplay).toBe('details')
  })
})

describe('watch live activity controller', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const createControllerHarness = (
    initialEnabled = false,
    initialGrant: LiveActivityState = { state: 'allowed' },
    initialOptions: Partial<LiveActivitySettings> = {},
  ) => {
    let shareLiveActivity = initialEnabled
    let liveActivity: LiveActivitySettings = { ...cloneDefaultLiveActivitySettings(), ...initialOptions }
    const settingsListeners = new Set<(settings: { shareLiveActivity: boolean, liveActivity: LiveActivitySettings }) => void>()
    let resumeHandler: (() => void) | undefined
    const social = createMockSocial(initialGrant)
    let nowMs = 1_700_000_000_000

    const controller = createWatchLiveActivityController({
      loadSocial: social.loadSocial,
      getSettings: () => ({ shareLiveActivity, liveActivity }),
      subscribeSettings: (listener) => {
        settingsListeners.add(listener)
        return () => settingsListeners.delete(listener)
      },
      now: () => nowMs,
      getRuntimeOrigin: () => 'https://youtube.fkn.app',
      addFocusListeners: (onResume) => {
        resumeHandler = onResume
        return () => {
          resumeHandler = undefined
        }
      },
    })

    const notify = () => {
      for (const listener of settingsListeners) listener({ shareLiveActivity, liveActivity })
    }

    return {
      controller,
      social,
      advanceNow: (ms: number) => {
        nowMs += ms
      },
      setEnabled: (next: boolean) => {
        shareLiveActivity = next
        notify()
      },
      setOptions: (patch: Partial<LiveActivitySettings>) => {
        liveActivity = { ...liveActivity, ...patch }
        notify()
      },
      triggerFocus: () => resumeHandler?.(),
    }
  }

  it('never loads Social while opt-in setting is disabled', async () => {
    const { controller, social } = createControllerHarness(false)
    const target = { paused: false, ended: false, currentTime: 10, duration: 120 }
    const handle = controller.bind(target, { videoId: 'v1', title: 'Disabled Check' })
    await flushMicrotasks()

    expect(social.getLoadCount()).toBe(0)
    expect(social.calls).toEqual([])
    handle.unbind()
    controller.destroy()
  })

  it('publishes on play, deduplicates tiny drift, updates on seek/metadata, heartbeats every 45s, and clears on pause/end/disable', async () => {
    vi.useFakeTimers()
    const { controller, social, advanceNow, setEnabled } = createControllerHarness(true)
    const target = { paused: false, ended: false, currentTime: 10, duration: 120 }

    const handle = controller.bind(target, {
      videoId: 'v1',
      title: 'Original Title',
      channelName: 'Channel One',
    })
    await flushMicrotasks()
    expect(social.calls.map(c => c.method)).toEqual(['setActivity'])
    expect(social.calls[0]?.payload?.title).toBe('Original Title')

    // Small drift inside 2s tolerance does not trigger redundant RPC.
    advanceNow(500)
    target.currentTime = 10.6
    handle.sync()
    await flushMicrotasks()
    expect(social.calls.map(c => c.method)).toEqual(['setActivity'])

    // Seeking > 2s sends updated timestamps immediately.
    target.currentTime = 45
    handle.sync()
    await flushMicrotasks()
    expect(social.calls.map(c => c.method)).toEqual(['setActivity', 'setActivity'])
    expect(social.calls[1]?.payload?.timestamps?.start).toBe(1_700_000_000_500 - 45_000)

    // Metadata updates (e.g. DeArrow title) push immediately.
    handle.update({ videoId: 'v1', title: 'DeArrow Title', channelName: 'Channel One' })
    await flushMicrotasks()
    expect(social.calls[2]?.payload?.title).toBe('DeArrow Title')

    // Advancing 45s fires heartbeat even with zero seek/title change so TTL never expires.
    advanceNow(LIVE_ACTIVITY_HEARTBEAT_MS)
    target.currentTime = 90
    vi.advanceTimersByTime(LIVE_ACTIVITY_HEARTBEAT_MS)
    await flushMicrotasks()
    expect(social.calls.filter(c => c.method === 'setActivity')).toHaveLength(4)

    // Pausing immediately clears active status and stops heartbeat.
    target.paused = true
    handle.sync()
    await flushMicrotasks()
    expect(social.calls.at(-1)?.method).toBe('clearActivity')

    // Advancing another 45s while paused sends nothing.
    const countWhilePaused = social.calls.length
    advanceNow(LIVE_ACTIVITY_HEARTBEAT_MS)
    vi.advanceTimersByTime(LIVE_ACTIVITY_HEARTBEAT_MS)
    await flushMicrotasks()
    expect(social.calls).toHaveLength(countWhilePaused)

    // Resuming and toggling setting off clears immediately.
    target.paused = false
    handle.sync()
    await flushMicrotasks()
    expect(social.calls.at(-1)?.method).toBe('setActivity')
    setEnabled(false)
    await flushMicrotasks()
    expect(social.calls.at(-1)?.method).toBe('clearActivity')

    handle.unbind()
    controller.destroy()
  })

  it('clears cleanly if playback pauses or unloads while setActivity is in flight', async () => {
    const { controller, social } = createControllerHarness(true)
    let resolveSet!: (answer: LiveActivityAnswer) => void
    social.setActivityAnswer(() => new Promise((resolve) => {
      resolveSet = resolve
    }))
    const target = { paused: false, ended: false, currentTime: 5, duration: 100 }
    const handle = controller.bind(target, { videoId: 'race1', title: 'Fast Pause' })
    await flushMicrotasks()

    expect(social.calls.map(c => c.method)).toEqual(['setActivity'])
    // User pauses while setActivity is still awaiting response.
    target.paused = true
    handle.sync()
    resolveSet({ ok: true })
    await flushMicrotasks()

    expect(social.calls.map(c => c.method)).toEqual(['setActivity', 'clearActivity'])

    // clearOnPageHide while setActivity is in flight leaves no leaked published state so a later bfcache restore re-publishes.
    social.calls.length = 0
    target.paused = false
    let resolveSecond!: (answer: LiveActivityAnswer) => void
    social.setActivityAnswer(() => new Promise((resolve) => {
      resolveSecond = resolve
    }))
    handle.sync(true)
    await flushMicrotasks()
    controller.clearOnPageHide()
    await flushMicrotasks()
    resolveSecond({ ok: true })
    await flushMicrotasks()
    expect(social.calls.map(c => c.method)).toEqual(['setActivity', 'clearActivity'])

    social.setActivityAnswer({ ok: true })
    handle.sync()
    await flushMicrotasks()
    expect(social.calls.map(c => c.method)).toEqual(['setActivity', 'clearActivity', 'setActivity'])

    // disconnect while setActivity is in flight stays disconnected and never flips back to allowed/published.
    social.calls.length = 0
    let resolveThird!: (answer: LiveActivityAnswer) => void
    social.setActivityAnswer(() => new Promise((resolve) => {
      resolveThird = resolve
    }))
    handle.sync(true)
    await flushMicrotasks()
    const disconnectPromise = controller.disconnect()
    resolveThird({ ok: true })
    const disconnectedState = await disconnectPromise
    await flushMicrotasks()
    expect(disconnectedState).toEqual({ state: 'off' })
    expect(social.calls.map(c => c.method)).toEqual(['setActivity', 'stopLiveActivity'])

    handle.unbind()
    controller.destroy()
  })

  it('prevents an unbinding previous player from clearing a newly mounted player', async () => {
    const { controller, social } = createControllerHarness(true)
    const first = controller.bind(
      { paused: false, ended: false, currentTime: 0, duration: 60 },
      { videoId: 'old', title: 'Old Video' },
    )
    await flushMicrotasks()
    const second = controller.bind(
      { paused: false, ended: false, currentTime: 0, duration: 120 },
      { videoId: 'new', title: 'New Video' },
    )
    await flushMicrotasks()

    // Late unbind from old player must not call clearActivity or overwrite new video.
    first.unbind()
    await flushMicrotasks()
    expect(social.calls.map(c => c.method)).toEqual(['setActivity', 'setActivity'])
    expect(social.calls[1]?.payload?.title).toBe('New Video')

    // Unbinding the current owner DOES clear.
    second.unbind()
    await flushMicrotasks()
    expect(social.calls.map(c => c.method)).toEqual(['setActivity', 'setActivity', 'clearActivity'])
    controller.destroy()
  })

  it('backs off on refusal states and automatically resumes after window focus once allowed', async () => {
    vi.useFakeTimers()
    const { controller, social, triggerFocus } = createControllerHarness(true, { state: 'asked' })
    social.setActivityAnswer({ ok: false, reason: 'not-allowed' })

    const target = { paused: false, ended: false, currentTime: 12, duration: 200 }
    const handle = controller.bind(target, { videoId: 'auth1', title: 'Needs Approval' })
    await flushMicrotasks()

    expect(social.calls.map(c => c.method)).toEqual(['setActivity', 'liveActivity'])
    expect(controller.getStatus().status).toEqual({ state: 'asked' })

    // Further seeks or timer ticks stay silent while blockedUntilRetry is active.
    target.currentTime = 30
    handle.sync()
    vi.advanceTimersByTime(LIVE_ACTIVITY_HEARTBEAT_MS)
    await flushMicrotasks()
    expect(social.calls).toHaveLength(2)

    // User approves in Social Inbox and refocuses FTube.
    social.setGrantState({ state: 'allowed' })
    social.setActivityAnswer({ ok: true })
    triggerFocus()
    await flushMicrotasks()

    expect(controller.getStatus().status).toEqual({ state: 'allowed' })
    expect(social.calls.map(c => c.method)).toEqual(['setActivity', 'liveActivity', 'liveActivity', 'setActivity'])

    // requestAccess and disconnect manage status transitions cleanly.
    const next = await controller.disconnect()
    expect(next).toEqual({ state: 'off' })
    expect(social.calls.at(-1)?.method).toBe('stopLiveActivity')

    social.setGrantState({ state: 'asked' })
    const asked = await controller.requestAccess()
    expect(asked).toEqual({ state: 'asked' })
    expect(social.calls.at(-1)?.method).toBe('allowLiveActivity')

    handle.unbind()
    controller.destroy()
  })

  it('stops heartbeat on invalid answers so rejected payloads do not loop', async () => {
    vi.useFakeTimers()
    const { controller, social } = createControllerHarness(true)
    social.setActivityAnswer({ ok: false, reason: 'invalid' })

    const handle = controller.bind(
      { paused: false, ended: false, currentTime: 0, duration: 100 },
      { videoId: 'bad1', title: 'Rejected Payload' },
    )
    await flushMicrotasks()
    expect(social.calls.map(c => c.method)).toEqual(['setActivity'])

    vi.advanceTimersByTime(LIVE_ACTIVITY_HEARTBEAT_MS * 2)
    await flushMicrotasks()
    expect(social.calls).toHaveLength(1)

    handle.unbind()
    controller.destroy()
  })

  it('reacts immediately when content filters or display sub-settings change mid-playback', async () => {
    const { controller, social, setOptions } = createControllerHarness(true)
    const target = { paused: false, ended: false, currentTime: 12, duration: 120 }
    const handle = controller.bind(target, {
      videoId: 'v1',
      title: 'Live Option Toggle',
      channelName: 'Channel One',
      channelId: 'UC1',
    })
    await flushMicrotasks()
    expect(social.calls.at(-1)?.payload?.image).toBeDefined()

    // Turning off showThumbnail and switching statusDisplay updates immediately.
    setOptions({ showThumbnail: false, showButtons: false, statusDisplay: 'name' })
    await flushMicrotasks()
    expect(social.calls.at(-1)?.method).toBe('setActivity')
    expect(social.calls.at(-1)?.payload?.image).toBeUndefined()
    expect(social.calls.at(-1)?.payload?.buttons).toBeUndefined()
    expect(social.calls.at(-1)?.payload?.statusDisplay).toBe('name')

    // Turning off videos clears immediately; turning it back on republishes.
    setOptions({ videos: false })
    await flushMicrotasks()
    expect(social.calls.at(-1)?.method).toBe('clearActivity')

    setOptions({ videos: true })
    await flushMicrotasks()
    expect(social.calls.at(-1)?.method).toBe('setActivity')

    handle.unbind()
    controller.destroy()
  })

  it('publishes paused presence without heartbeat when showWhilePaused is enabled and clears on end or disable', async () => {
    vi.useFakeTimers()
    const { controller, social, advanceNow, setOptions } = createControllerHarness(
      true,
      { state: 'allowed' },
      { showWhilePaused: true },
    )
    const target = { paused: false, ended: false, currentTime: 20, duration: 120 }
    const handle = controller.bind(target, {
      videoId: 'v2',
      title: 'Pause Test',
      channelName: 'Channel Two',
    })
    await flushMicrotasks()
    expect(social.calls.map(c => c.method)).toEqual(['setActivity'])

    // Pausing replaces active payload with paused payload + PAUSED_ACTIVITY_TTL_MS and stops heartbeat.
    advanceNow(5_000)
    target.paused = true
    handle.sync()
    await flushMicrotasks()
    expect(social.calls.map(c => c.method)).toEqual(['setActivity', 'setActivity'])
    expect(social.calls[1]?.payload?.detail).toBe('Channel Two (Paused)')
    expect(social.calls[1]?.payload?.timestamps).toBeUndefined()
    expect(social.calls[1]?.payload?.ttlMs).toBe(PAUSED_ACTIVITY_TTL_MS)

    // Seeking while paused and advancing past 45s produces zero redundant calls.
    target.currentTime = 50
    handle.sync()
    await flushMicrotasks()
    expect(social.calls).toHaveLength(2)

    advanceNow(LIVE_ACTIVITY_HEARTBEAT_MS)
    vi.advanceTimersByTime(LIVE_ACTIVITY_HEARTBEAT_MS)
    await flushMicrotasks()
    expect(social.calls).toHaveLength(2)

    // Turning showWhilePaused OFF while paused clears immediately.
    setOptions({ showWhilePaused: false })
    await flushMicrotasks()
    expect(social.calls.at(-1)?.method).toBe('clearActivity')

    // Re-enabling showWhilePaused republishes paused status, then ending clears it.
    setOptions({ showWhilePaused: true })
    await flushMicrotasks()
    expect(social.calls.at(-1)?.method).toBe('setActivity')
    expect(social.calls.at(-1)?.payload?.detail).toBe('Channel Two (Paused)')

    target.ended = true
    handle.sync()
    await flushMicrotasks()
    expect(social.calls.at(-1)?.method).toBe('clearActivity')

    // Resuming restarts heartbeat cleanly.
    target.ended = false
    target.paused = false
    handle.sync()
    await flushMicrotasks()
    const countAfterResume = social.calls.length
    advanceNow(LIVE_ACTIVITY_HEARTBEAT_MS)
    vi.advanceTimersByTime(LIVE_ACTIVITY_HEARTBEAT_MS)
    await flushMicrotasks()
    expect(social.calls).toHaveLength(countAfterResume + 1)

    handle.unbind()
    controller.destroy()
  })

  it('keeps quiet when sub-settings change while Social approval is blocked', async () => {
    const { controller, social, setOptions } = createControllerHarness(true, { state: 'asked' })
    social.setActivityAnswer({ ok: false, reason: 'not-allowed' })

    const handle = controller.bind(
      { paused: false, ended: false, currentTime: 0, duration: 100 },
      { videoId: 'blocked1', title: 'Blocked Options' },
    )
    await flushMicrotasks()
    expect(social.calls.map(c => c.method)).toEqual(['setActivity', 'liveActivity'])

    setOptions({ showThumbnail: false, showChannel: false })
    await flushMicrotasks()
    expect(social.calls).toHaveLength(2)

    handle.unbind()
    controller.destroy()
  })

  it('defaults to full sharing when a settings store omits liveActivity', async () => {
    const social = createMockSocial({ state: 'allowed' })
    const controller = createWatchLiveActivityController({
      loadSocial: social.loadSocial,
      getSettings: () => ({ shareLiveActivity: true }),
      subscribeSettings: () => () => {},
      now: () => 1_700_000_000_000,
      getRuntimeOrigin: () => 'https://youtube.fkn.app',
      addFocusListeners: () => () => {},
    })
    const handle = controller.bind(
      { paused: false, ended: false, currentTime: 5, duration: 90 },
      { videoId: 'legacy1', title: 'Legacy Store', channelName: 'Legacy Channel' },
    )
    await flushMicrotasks()
    expect(social.calls.map(c => c.method)).toEqual(['setActivity'])
    expect(social.calls[0]?.payload).toMatchObject({
      title: 'Legacy Store',
      detail: 'Legacy Channel',
      statusDisplay: 'details',
    })
    handle.unbind()
    controller.destroy()
  })
})
