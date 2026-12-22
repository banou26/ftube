import type { Playing } from '../../../src/history/record'

import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

import { noteAccount } from '../../../src/engine/signed-in'
import { recordWatched } from '../../../src/history/record'
import { watchedOf, watchedPercent, watchedStore } from '../../../src/history/watched'
import { updateSettings } from '../../../src/settings'

const JAWED = { id: 'UC4QobU6STFB0P71PMvOGN5A', name: 'jawed' }

/** A player of a video, and what the page knows of the video while it plays. */
const createPlayer = ({ at = 0, duration = 600, ...known }: Partial<Playing> & { at?: number, duration?: number } = {}) => {
  const stretch = [at, at] as [number, number]
  const played = { length: 1, start: () => stretch[0], end: () => stretch[1] }
  const video = Object.assign(new EventTarget(), { currentTime: at, duration, played })
  const playing: Playing = { id: 'one', title: 'One', channel: JAWED, isShort: false, isLive: false, wasLive: false, clip: false, ...known }
  return {
    video,
    playing,
    record: () => recordWatched(video as unknown as HTMLVideoElement, 'one', () => playing),
    play: (seconds: number) => {
      for (let step = 0; step < seconds * 4; step++) {
        stretch[1] = video.currentTime += 0.25
        video.dispatchEvent(new Event('timeupdate'))
      }
    },
    seek: (to: number) => {
      video.currentTime = to
      video.dispatchEvent(new Event('timeupdate'))
    },
    pause: () => video.dispatchEvent(new Event('pause')),
  }
}

const kept = () => watchedStore.videos().map(({ updatedAt: _, ...video }) => video)

beforeEach(() => {
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
  })
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
  vi.stubGlobal('window', new EventTarget())
  updateSettings({ historyPaused: false })
  watchedStore.clear()
  noteAccount()
})
afterEach(() => { vi.unstubAllGlobals() })

it('lists a video once five seconds of it played, a jump aside', () => {
  const player = createPlayer()
  player.record()
  player.play(4)
  player.seek(300)
  expect(kept()).toEqual([])
  player.seek(4)
  player.play(1)
  expect(kept()).toEqual([{ id: 'one', title: 'One', channel: JAWED, durationSeconds: 600, seconds: 5 }])
})

it.each([
  ['at a pause', (player: ReturnType<typeof createPlayer>) => { player.pause() }],
  ['when the page is hidden', () => {
    Object.assign(document, { visibilityState: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  }],
  ['when the page goes', () => { window.dispatchEvent(new Event('pagehide')) }],
  ['when the player goes, which empties its element first', (player: ReturnType<typeof createPlayer>, stop: () => void) => {
    Object.assign(player.video, { currentTime: 0, duration: NaN })
    player.video.dispatchEvent(new Event('timeupdate'))
    stop()
  }],
])('keeps where a video is left %s', (_name, leave) => {
  const player = createPlayer()
  const stop = player.record()
  player.play(6)
  player.seek(150)
  leave(player, stop)
  expect(watchedOf('one')?.seconds).toBe(150)
  expect(watchedPercent('one')).toBe(25)
})

it('keeps the place every three minutes while a video plays on, for whoever goes on with it elsewhere', () => {
  vi.useFakeTimers()
  const edited = vi.fn()
  watchedStore.onEdit(edited)
  const player = createPlayer({ duration: 3_600 })
  player.record()
  for (let second = 0; second < 20 * 60; second++) {
    vi.advanceTimersByTime(1_000)
    player.play(1)
  }
  expect(watchedOf('one')?.seconds).toBeGreaterThan(17 * 60)
  expect(edited.mock.calls.length).toBeLessThan(8)
  vi.useRealTimers()
})

it('takes a video with only its credits left for watched to the end', () => {
  const player = createPlayer()
  player.record()
  player.play(6)
  player.seek(580)
  player.pause()
  expect(watchedPercent('one')).toBe(100)
})

it('lists a video that is over before five seconds', () => {
  const player = createPlayer({ duration: 3, isShort: true })
  player.record()
  player.play(3)
  expect(kept()).toEqual([{ id: 'one', title: 'One', channel: JAWED, durationSeconds: 3, isShort: true }])
})

it('waits for the title', () => {
  const player = createPlayer({ title: undefined })
  player.record()
  player.play(20)
  expect(kept()).toEqual([])
  player.playing.title = 'One'
  player.play(1)
  expect(kept()).toHaveLength(1)
})

it('keeps no place in a Short, in a live stream and in a shared clip, and leaves the one it knows', () => {
  const live = createPlayer({ duration: Infinity, isLive: true })
  const stop = live.record()
  live.play(10)
  stop()
  expect(kept()).toEqual([{ id: 'one', title: 'One', channel: JAWED, wasLive: true }])

  const whole = createPlayer()
  whole.record()
  whole.play(6)
  whole.seek(300)
  whole.pause()
  const clip = createPlayer({ at: 40, clip: true })
  clip.record()
  clip.play(10)
  clip.pause()
  expect(watchedOf('one')?.seconds).toBe(300)
})

it('keeps the place before a clip is tried in the Share window', () => {
  const player = createPlayer()
  const stop = player.record()
  player.play(6)
  player.seek(120)
  player.playing.clip = true
  player.seek(580)
  player.play(10)
  stop()
  expect(watchedOf('one')?.seconds).toBe(120)
})

it('knows a Short and its channel when it is opened as a video', () => {
  const short = createPlayer({ duration: 40, isShort: true })
  short.record()
  short.play(10)
  const video = createPlayer({ duration: 40, channel: undefined })
  video.record()
  video.play(10)
  expect(kept()).toEqual([{ id: 'one', title: 'One', channel: JAWED, durationSeconds: 40, seconds: 5, isShort: true }])
})

it('does not list again what was removed while it plays', () => {
  const player = createPlayer()
  const stop = player.record()
  player.play(6)
  watchedStore.remove('one')
  player.play(6)
  player.pause()
  stop()
  expect(kept()).toEqual([])
})

it.each([
  ['signed in to YouTube', () => { localStorage.setItem('yt-client:signed-in', '1') }],
  ['with the history paused', () => { updateSettings({ historyPaused: true }) }],
])('keeps nothing while %s', (_name, begin) => {
  const player = createPlayer()
  player.record()
  player.play(6)
  begin()
  player.seek(300)
  player.pause()
  expect(watchedStore.find('one')?.seconds).toBe(5)

  watchedStore.clear()
  const next = createPlayer()
  next.record()
  next.play(20)
  expect(kept()).toEqual([])
})

it('keeps nothing of what played with a YouTube account once its viewer signs out', () => {
  localStorage.setItem('yt-client:signed-in', '1')
  const player = createPlayer()
  const stop = player.record()
  player.play(20)
  localStorage.removeItem('yt-client:signed-in')
  // it plays on until the page goes
  player.play(20)
  stop()
  expect(kept()).toEqual([])
})

it('keeps what plays once the YouTube session is over, whatever the mark of the sign-in says', () => {
  localStorage.setItem('yt-client:signed-in', '1')
  noteAccount(false)
  const player = createPlayer()
  player.record()
  player.play(10)
  player.pause()
  expect(watchedOf('one')?.seconds).toBe(10)
})

it('knows of no history of its own while signed in to YouTube', () => {
  const player = createPlayer()
  player.record()
  player.play(10)
  player.pause()
  expect(watchedOf('one')).toBeDefined()
  localStorage.setItem('yt-client:signed-in', '1')
  expect([watchedOf('one'), watchedPercent('one')]).toEqual([undefined, undefined])
})

it('never lists the next video by what is left of the one before', () => {
  const player = createPlayer()
  player.record()
  player.play(3)
  // the page knows the next video a moment before this element goes
  player.playing.id = 'two'
  player.play(10)
  expect(kept()).toEqual([])
})
