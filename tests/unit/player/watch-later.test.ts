import { describe, expect, it, vi } from 'vite-plus/test'

import { observeWatchCompletion, readWatchLater, registerWatchLater, watchLaterMembership } from '../../../src/player/watch-later'

const row = (id: string, index: number, setVideoId?: string) => ({ video: { id }, index, setVideoId })
const playlist = { id: 'WL', isEditable: true, canReorder: true, videoCountText: '3 videos' }

describe('Watch later slots', () => {
  it('uses the intended one-based slot across overlapping pages and refuses ambiguous automatic removal', async () => {
    const result = await readWatchLater(async cursor => cursor
      ? { playlist, items: [row('other', 2, 'middle'), row('same', 3, 'second')] }
      : { playlist, items: [row('same', 1, 'first'), row('other', 2, 'middle')], cursor: 'next' })
    expect(result.entries).toHaveLength(3)
    expect(watchLaterMembership(result, 'same')).toMatchObject({ saved: true, slot: 'first', automatic: false })
    expect(watchLaterMembership(result, 'same', 3)).toMatchObject({ slot: 'second', automatic: true, previous: 'middle' })
    expect(watchLaterMembership(result, 'same', 2)).toMatchObject({ slot: undefined, automatic: false })
    expect(watchLaterMembership(result, 'missing').saved).toBe(false)
    expect(watchLaterMembership(result, 'other')).toMatchObject({ slot: 'middle', automatic: true, previous: 'first', reorder: true })
    // one that went before it moved it from where it was opened
    expect(watchLaterMembership(result, 'other', 3)).toMatchObject({ slot: 'middle', automatic: true, previous: 'first' })
  })

  it('does not invent a slot for a member, an uneditable list or an unrelated playlist', async () => {
    const missing = await readWatchLater(async () => ({
      playlist: { ...playlist, videoCountText: '1 video' }, items: [row('match', 1)],
    }))
    expect(watchLaterMembership(missing, 'match')).toMatchObject({ saved: true, slot: undefined, automatic: false })
    const locked = { ...missing, editable: false, entries: [{ videoId: 'match', slot: 'one' }] }
    expect(watchLaterMembership(locked, 'match')).toMatchObject({ saved: true, slot: undefined, automatic: false })
    await expect(readWatchLater(async () => ({ playlist: { id: 'other' }, items: [] }))).rejects.toThrow('Unexpected')
  })

  it('distinguishes a confirmed empty list or hidden unavailable rows from a failed, unrecognized or looping read', async () => {
    for (const info of [{ id: 'WL', videoCountText: '0 videos' }, { id: 'WL', videoCountText: 'No videos' }, { id: 'WL', isEditable: true }]) {
      expect((await readWatchLater(async () => ({ playlist: info, items: [] }))).entries).toEqual([])
    }
    // Hidden unavailable/deleted videos leave fewer visible rows than videoCountText; stale counts can leave more.
    expect((await readWatchLater(async () => ({ playlist, items: [row('one', 1)] }))).entries.map(entry => entry.videoId)).toEqual(['one'])
    expect((await readWatchLater(async () => ({
      playlist: { ...playlist, videoCountText: '1 video' }, items: [row('one', 1), row('two', 2)],
    }))).entries.map(entry => entry.videoId)).toEqual(['one', 'two'])
    await expect(readWatchLater(async () => ({ playlist: { id: 'WL' }, items: [] }))).rejects.toThrow('Incomplete')
    await expect(readWatchLater(async () => ({ playlist: { id: 'WL', videoCountText: '3 videos' }, items: [] }))).rejects.toThrow('Incomplete')
    await expect(readWatchLater(async () => ({ playlist, items: [], cursor: 'again' }))).rejects.toThrow('Incomplete')
    await expect(readWatchLater(async cursor => {
      if (cursor) throw new Error('Offline')
      return { playlist, items: [], cursor: 'later' }
    })).rejects.toThrow('Offline')
  })
})

const watch = (startBeforeRegistration = false) => {
  const completed = vi.fn()
  const video = Object.assign(new EventTarget(), {
    currentTime: 0, duration: 60, seeking: false, error: false, loop: false, ended: false,
    played: { length: 1, start: (): number => 0, end: (): number => 60 },
  })
  const tracker = observeWatchCompletion(video as unknown as HTMLVideoElement, 'example')
  const event = (name: string) => video.dispatchEvent(new Event(name))
  if (startBeforeRegistration) event('playing')
  const release = registerWatchLater('example', completed)
  const finish = () => {
    video.currentTime = 60
    video.ended = true
    event('ended')
  }
  return { completed, release, video, tracker, event, finish }
}

describe('natural Watch completion', () => {
  it('accepts the first reminder when playback starts before Watch metadata arrives', () => {
    const { completed, tracker, finish, release } = watch(true)
    finish()
    expect(completed).toHaveBeenCalledTimes(1)
    tracker.dispose()
    release()
  })

  it('signals one complete play, permitting ordinary pauses and rejecting further ends and replays', () => {
    const { completed, video, tracker, event, finish, release } = watch()
    event('playing')
    video.currentTime = 35
    event('pause')
    event('playing')
    finish()
    video.currentTime = 0
    event('playing')
    finish()
    expect(completed).toHaveBeenCalledTimes(1)
    tracker.dispose()
    release()
  })

  it.each(['seeked', 'seeking', 'error', 'interrupted', 'loop', 'late', 'gap', 'short', 'partial', 'unmounted'])(
    'ignores an apparent end after %s',
    reason => {
      const { completed, video, tracker, event, finish, release } = watch()
      if (reason === 'late') video.currentTime = 2
      event('playing')
      if (reason === 'interrupted') tracker.cancel()
      if (reason === 'unmounted') tracker.dispose()
      if (reason === 'loop') video.loop = true
      if (reason === 'gap') video.played.length = 2
      if (reason === 'short') video.played.end = () => 52
      if (reason === 'partial') video.played.start = () => 7
      event(reason)
      finish()
      expect(completed).not.toHaveBeenCalled()
      tracker.dispose()
      release()
    },
  )

  it.each([false, true])('does not transfer a play to another viewer (started before metadata: %s)', startedEarly => {
    const { completed, event, tracker, finish, release } = watch(startedEarly)
    if (!startedEarly) event('playing')
    const newViewer = vi.fn()
    const end = registerWatchLater('example', newViewer)
    release()
    finish()
    expect(completed).not.toHaveBeenCalled()
    expect(newViewer).not.toHaveBeenCalled()
    tracker.dispose()
    end()
  })
})
