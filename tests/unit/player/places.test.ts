import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { forgetPlaces, keepPlace, markStarted, placeOf, PLACES_KEY, startIn } from '../../../src/player/places'
import { updateSettings } from '../../../src/settings'

const createStorage = () => {
  const store = new Map<string, string>()
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
    removeItem: (key: string) => { store.delete(key) },
  }
}

const createVideo = (at = 0, duration = 600) => {
  const video = Object.assign(new EventTarget(), { currentTime: at, duration })
  return {
    element: video as unknown as HTMLVideoElement,
    /** Plays from where it is, a quarter of a second at a time. */
    play: (seconds: number) => {
      for (let step = 0; step < seconds * 4; step++) {
        vi.advanceTimersByTime(250)
        video.currentTime += 0.25
        video.dispatchEvent(new Event('timeupdate'))
      }
    },
    seek: (to: number) => {
      video.currentTime = to
      video.dispatchEvent(new Event('seeked'))
    },
    tell: (type: string) => video.dispatchEvent(new Event(type)),
  }
}

const always = () => false
const page = () => document as unknown as EventTarget & { visibilityState: string }

describe('places', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('localStorage', createStorage())
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
    vi.stubGlobal('window', new EventTarget())
    updateSettings({ resumeVideos: true })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('goes on a few seconds before the place a video was left at', () => {
    const video = createVideo()
    const stop = keepPlace(video.element, 'one', always)
    video.play(100)
    stop()
    expect(placeOf('one')).toBe(97)
    expect(placeOf('two')).toBeUndefined()
  })

  it('keeps the place every few seconds, for a page that ends without a word', () => {
    const video = createVideo()
    keepPlace(video.element, 'one', always)
    video.play(100)
    expect(placeOf('one')).toBeGreaterThanOrEqual(92)
  })

  it.each([
    ['a pause', (video: ReturnType<typeof createVideo>) => video.tell('pause')],
    ['a hidden page', () => { page().visibilityState = 'hidden'; page().dispatchEvent(new Event('visibilitychange')) }],
    ['a page that goes', () => window.dispatchEvent(new Event('pagehide'))],
  ])('keeps the exact place at %s', (_name, happen) => {
    const video = createVideo()
    keepPlace(video.element, 'one', always)
    video.play(61.5)
    happen(video)
    expect(placeOf('one')).toBe(58)
  })

  it('starts a video left in its first half minute from the beginning', () => {
    const video = createVideo()
    const stop = keepPlace(video.element, 'one', always)
    video.play(29)
    stop()
    expect(placeOf('one')).toBeUndefined()
  })

  it.each([
    // [duration, left at, goes on]
    [600, 565, true],
    [600, 575, false],
    [7_200, 7_135, true],
    [7_200, 7_145, false],
    [60, 45, true],
    [60, 52, false],
  ])('of a video of %i s left at %i s, goes on: %s', (duration, left, goesOn) => {
    const video = createVideo(0, duration)
    const stop = keepPlace(video.element, 'one', always)
    video.play(35)
    expect(placeOf('one')).toBeDefined()
    video.seek(left)
    stop()
    expect(placeOf('one') !== undefined).toBe(goesOn)
  })

  it('forgets a video that was sent back to its beginning', () => {
    const video = createVideo(300)
    const stop = keepPlace(video.element, 'one', always)
    video.play(10)
    video.seek(0)
    video.play(5)
    stop()
    expect(placeOf('one')).toBeUndefined()
  })

  it('goes on at the same place however often a video is opened and closed again', () => {
    localStorage.setItem(PLACES_KEY, JSON.stringify([['one', 100]]))
    for (let visit = 0; visit < 5; visit++) {
      const video = createVideo(placeOf('one'))
      const stop = keepPlace(video.element, 'one', always)
      video.play(1)
      stop()
    }
    expect(placeOf('one')).toBe(97)
    const video = createVideo(97)
    const stop = keepPlace(video.element, 'one', always)
    video.seek(80)
    stop()
    expect(placeOf('one')).toBe(77)
  })

  it('keeps the place while the player loads the video again', () => {
    const video = createVideo(300)
    const stop = keepPlace(video.element, 'one', always)
    video.play(10)
    // a reload puts the element back to 0 without a seek
    video.element.currentTime = 0
    video.tell('timeupdate')
    stop()
    expect(placeOf('one')).toBe(307)
  })

  it('leaves the place alone in a tab where the video stood still', () => {
    const still = createVideo(100)
    const stopStill = keepPlace(still.element, 'one', always)
    const other = createVideo(100)
    const stopOther = keepPlace(other.element, 'one', always)
    other.play(200)
    stopOther()
    window.dispatchEvent(new Event('pagehide'))
    stopStill()
    expect(placeOf('one')).toBe(297)
  })

  it('keeps nothing of a shared clip', () => {
    const video = createVideo(100)
    const stop = keepPlace(video.element, 'one', () => true)
    video.play(60)
    stop()
    expect(placeOf('one')).toBeUndefined()
  })

  it('keeps the latest 500 videos', () => {
    for (let index = 0; index < 501; index++) {
      const video = createVideo(100)
      const stop = keepPlace(video.element, `video-${index}`, always)
      video.play(1)
      stop()
    }
    expect(placeOf('video-0')).toBeUndefined()
    expect(placeOf('video-1')).toBe(98)
    expect(placeOf('video-500')).toBe(98)
  })

  it('forgets one video or all of them', () => {
    localStorage.setItem(PLACES_KEY, JSON.stringify([['one', 100], ['two', 200]]))
    forgetPlaces('one')
    expect([placeOf('one'), placeOf('two')]).toEqual([undefined, 197])
    forgetPlaces()
    expect(localStorage.getItem(PLACES_KEY)).toBeNull()
  })

  it('forgets every video once it is turned off, and keeps none meanwhile', () => {
    localStorage.setItem(PLACES_KEY, JSON.stringify([['one', 100]]))
    updateSettings({ autoplay: false })
    expect(placeOf('one')).toBe(97)
    updateSettings({ resumeVideos: false })
    expect(localStorage.getItem(PLACES_KEY)).toBeNull()
    const video = createVideo(300)
    const stop = keepPlace(video.element, 'one', always)
    video.play(10)
    stop()
    expect(localStorage.getItem(PLACES_KEY)).toBeNull()
  })

  it.each([
    'no list', '{"one":100}', '[["one"],["one","100"],[1,100],["one",-5],null]',
  ])('takes %s for an empty list', (stored) => {
    localStorage.setItem(PLACES_KEY, stored)
    expect(placeOf('one')).toBeUndefined()
  })

  it('plays on without storage', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('full') },
      removeItem: () => { throw new Error('blocked') },
    })
    const video = createVideo(100)
    const stop = keepPlace(video.element, 'one', always)
    video.play(60)
    stop()
    expect(placeOf('one')).toBeUndefined()
  })
})

describe('the time in an address', () => {
  const visit = (address: string, state: unknown = null) => {
    const entry = { state, replaceState: (next: unknown) => { entry.state = next } }
    vi.stubGlobal('history', entry)
    return new URLSearchParams(address)
  }

  beforeEach(() => {
    vi.stubGlobal('localStorage', createStorage())
    updateSettings({ resumeVideos: true })
    localStorage.setItem(PLACES_KEY, JSON.stringify([['one', 400]]))
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('wins over the place a video was left at', () => {
    expect(startIn(visit('v=one&t=90s'))).toBe(90)
  })

  it('counts once: opened again, the video goes on where it was left', () => {
    const params = visit('v=one&t=90s', { playerParams: 'card' })
    expect(startIn(params)).toBe(90)
    markStarted()
    expect(history.state).toEqual({ playerParams: 'card', started: true })
    expect(startIn(params)).toBe(397)
    forgetPlaces()
    expect(startIn(params)).toBe(90)
  })

  it('leaves an address without a time to the player', () => {
    expect(startIn(visit('v=one', { started: true }))).toBeUndefined()
  })
})
