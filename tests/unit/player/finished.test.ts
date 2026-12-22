import { describe, expect, it, vi } from 'vite-plus/test'

import { watchToEnd } from '../../../src/player/finished'

/** A player that keeps what it played as a list of stretches, as a browser does. */
const createVideo = (duration = 600) => {
  const stretches: [from: number, to: number][] = []
  const played = {
    get length () { return stretches.length },
    start: (i: number) => stretches[i]![0],
    end: (i: number) => stretches[i]![1],
  }
  const video = Object.assign(new EventTarget(), { currentTime: 0, duration, played })
  return {
    element: video as unknown as HTMLVideoElement,
    play: (from: number, to: number) => {
      const stretch: [number, number] = [from, from]
      stretches.push(stretch)
      for (let at = from; at <= to; at++) {
        video.currentTime = stretch[1] = at
        video.dispatchEvent(new Event('timeupdate'))
      }
    },
  }
}

describe('watchToEnd', () => {
  it('tells once that a video was watched to its end, before the credits are over', () => {
    const video = createVideo()
    const finished = vi.fn()
    watchToEnd(video.element, 0, finished)
    video.play(0, 569)
    expect(finished).not.toHaveBeenCalled()
    video.play(569, 571)
    expect(finished).toHaveBeenCalledTimes(1)
    video.play(0, 600)
    expect(finished).toHaveBeenCalledTimes(1)
  })

  it('takes a jump to the end for no finish, until half of the video was seen', () => {
    const video = createVideo()
    const finished = vi.fn()
    watchToEnd(video.element, 0, finished)
    video.play(0, 100)
    video.play(560, 600)
    expect(finished).not.toHaveBeenCalled()
    video.play(200, 370)
    video.play(580, 581)
    expect(finished).toHaveBeenCalledTimes(1)
  })

  it('counts what was seen before', () => {
    const [left, linked] = [vi.fn(), vi.fn()]
    for (const [before, finished] of [[400, left], [0, linked]] as const) {
      const video = createVideo()
      watchToEnd(video.element, before, finished)
      video.play(400, 600)
    }
    expect(left).toHaveBeenCalledTimes(1)
    expect(linked).not.toHaveBeenCalled()
  })

  it('answers what was seen when it is stopped, and tells nothing any more', () => {
    const video = createVideo()
    const finished = vi.fn()
    const stop = watchToEnd(video.element, 30, finished)
    video.play(30, 330)
    expect(stop()).toBe(330)
    video.play(330, 600)
    expect(finished).not.toHaveBeenCalled()
  })

  it('never ends a video that has no end', () => {
    const video = createVideo(Infinity)
    const finished = vi.fn()
    watchToEnd(video.element, 0, finished)
    video.play(0, 900)
    expect(finished).not.toHaveBeenCalled()
  })
})
